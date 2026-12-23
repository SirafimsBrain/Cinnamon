// Persistent clipboard history and file storage for Gemmifera.
// The index (history.json) lives in ~/.local/share/gemmifera@SirafimsBrain/.
// Full-size image originals are stored verbatim in originals/, small 16:9
// preview sources in thumbnails/, and full text entries in texts/. The index
// keeps only short text previews, so menu rebuilds and index saves never
// touch large clipboard payloads. All file content reads, writes and deletes
// are asynchronous through the GLib main loop, large payload checksums are
// computed in small idle chunks, and clipboard items are processed one at a
// time from a queue. The Cinnamon main thread is not blocked on storage I/O,
// image decoding or multi-megabyte hashing.

const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const GdkPixbuf = imports.gi.GdkPixbuf;
const ByteArray = imports.byteArray;

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;
const INDEX_VERSION = 2;
// Preview source shared by the menu thumbnail and the hover preview. The
// image is decoded at this size directly (never at full resolution), enough
// for the largest configured thumbnail (160 px) and the 100 px preview.
const PREVIEW_SOURCE_HEIGHT = 160;
const PREVIEW_SOURCE_WIDTH = Math.round(PREVIEW_SOURCE_HEIGHT * 16 / 9);
const TEXT_PREVIEW_SCAN = 1024;
const TEXT_PREVIEW_LENGTH = 160;
const CHECKSUM_CHUNK_BYTES = 256 * 1024;
const SAVE_DELAY_MS = 400;
const SAFE_NAME = /^[A-Za-z0-9._-]+$/;
const MAX_PENDING_JOBS = 20;
const MAX_INDEX_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 40 * 1000000;

function _isSafeName(name) {
    return typeof name === "string" && name !== "." && name !== ".." && SAFE_NAME.test(name);
}

function _extensionForMime(mime) {
    switch (mime) {
    case "image/jpeg": return "jpg";
    case "image/webp": return "webp";
    case "image/bmp": return "bmp";
    case "image/tiff": return "tiff";
    case "image/gif": return "gif";
    default: return "png";
    }
}

function _clampLimit(value) {
    const limit = parseInt(value, 10);
    if (!(limit > 0)) {
        return DEFAULT_LIMIT;
    }
    return Math.min(MAX_LIMIT, limit);
}

function _isNotFound(error) {
    return error instanceof GLib.Error && typeof error.matches === "function" &&
        error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND);
}

function _formatTextPreview(text) {
    // Only the beginning of the text is inspected. Replacing whitespace in a
    // multi-megabyte string for every menu rebuild blocked the main thread.
    const sample = text.length > TEXT_PREVIEW_SCAN ? text.slice(0, TEXT_PREVIEW_SCAN) : text;
    let preview = sample.replace(/\s+/g, " ").trim();
    if (!preview) {
        preview = sample.replace(/[\r\n\t]+/g, " ").trim();
    }
    if (preview.length > TEXT_PREVIEW_LENGTH) {
        preview = preview.slice(0, TEXT_PREVIEW_LENGTH - 3) + "...";
    }
    return preview;
}

// Computes a SHA-256 checksum. Small payloads are hashed at once; large ones
// in CHECKSUM_CHUNK_BYTES slices scheduled from idle callbacks so the main
// loop stays responsive (hashing 14 MB at once took about 105 ms). The
// optional cancelled callback stops a chunked run early (for example when
// the history is destroyed while hashing). A cancelled run calls back with
// (null, null).
function _checksumBytesAsync(bytes, callback, cancelled) {
    const isCancelled = cancelled || function() {
        return false;
    };
    const total = bytes.length;
    if (total <= CHECKSUM_CHUNK_BYTES) {
        if (isCancelled()) {
            callback(null, null);
            return;
        }
        try {
            callback(null, GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA256, GLib.Bytes.new(bytes)));
        } catch (e) {
            callback(e);
        }
        return;
    }
    let checksum = null;
    try {
        checksum = new GLib.Checksum(GLib.ChecksumType.SHA256);
    } catch (e) {
        callback(e);
        return;
    }
    const freeChecksum = () => {
        if (checksum) {
            try {
                checksum.free();
            } catch (e) {
                // Ignore a second free.
            }
            checksum = null;
        }
    };
    let offset = 0;
    const step = () => {
        if (isCancelled()) {
            freeChecksum();
            callback(null, null);
            return;
        }
        try {
            const end = Math.min(total, offset + CHECKSUM_CHUNK_BYTES);
            checksum.update(bytes.subarray(offset, end));
            offset = end;
        } catch (e) {
            freeChecksum();
            callback(e);
            return;
        }
        if (offset < total) {
            GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                step();
                return GLib.SOURCE_REMOVE;
            });
            return;
        }
        try {
            const value = checksum.get_string();
            freeChecksum();
            callback(null, value);
        } catch (e) {
            freeChecksum();
            callback(e);
        }
    };
    GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
        step();
        return GLib.SOURCE_REMOVE;
    });
}

// Files are created readable only by the current user (mode 0600).
function _writeBytesAsync(path, bytes, callback, cancellable) {
    const done = callback || function() {};
    try {
        Gio.File.new_for_path(path).replace_contents_bytes_async(
            bytes, null, false,
            Gio.FileCreateFlags.REPLACE_DESTINATION | Gio.FileCreateFlags.PRIVATE,
            cancellable || null,
            (file, result) => {
                try {
                    file.replace_contents_finish(result);
                    done(null);
                } catch (e) {
                    done(e);
                }
            });
    } catch (e) {
        done(e);
    }
}

function _deleteAsync(path, callback) {
    const done = callback || function() {};
    try {
        Gio.File.new_for_path(path).delete_async(GLib.PRIORITY_DEFAULT_IDLE, null, (file, result) => {
            try {
                file.delete_finish(result);
            } catch (e) {
                if (!_isNotFound(e)) {
                    global.logError("Gemmifera: could not delete " + path + ": " + e.message);
                }
            }
            done();
        });
    } catch (e) {
        done();
    }
}

// Reads the small index only after checking its size, so a corrupted or
// bloated history.json cannot force a huge read and JSON.parse on the main
// loop.
function _readIndexAsync(path, maxBytes, callback) {
    let file = null;
    try {
        file = Gio.File.new_for_path(path);
        file.query_info_async(
            "standard::size", Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT_IDLE, null,
            (source, result) => {
                let size = 0;
                try {
                    size = source.query_info_finish(result).get_size();
                } catch (e) {
                    callback(e);
                    return;
                }
                if (size > maxBytes) {
                    callback(new Error("history index is too large (" + size + " bytes)"));
                    return;
                }
                _readContentsAsync(path, callback);
            });
    } catch (e) {
        callback(e);
    }
}

function _readContentsAsync(path, callback) {
    try {
        Gio.File.new_for_path(path).load_contents_async(null, (file, result) => {
            try {
                const [ok, contents] = file.load_contents_finish(result);
                if (!ok) {
                    callback(new Error("read failed"));
                    return;
                }
                callback(null, contents);
            } catch (e) {
                callback(e);
            }
        });
    } catch (e) {
        callback(e);
    }
}

function _listNamesAsync(dirPath, callback) {
    try {
        Gio.File.new_for_path(dirPath).enumerate_children_async(
            "standard::name", Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT_IDLE, null,
            (file, result) => {
                let enumerator = null;
                try {
                    enumerator = file.enumerate_children_finish(result);
                } catch (e) {
                    callback(e, []);
                    return;
                }
                const names = [];
                const nextBatch = () => {
                    enumerator.next_files_async(64, GLib.PRIORITY_DEFAULT_IDLE, null, (source, res) => {
                        let infos = null;
                        let failure = null;
                        try {
                            infos = source.next_files_finish(res);
                        } catch (e) {
                            failure = e;
                        }
                        if (failure || !infos || infos.length === 0) {
                            enumerator.close_async(GLib.PRIORITY_DEFAULT_IDLE, null, (source2, res2) => {
                                try {
                                    source2.close_finish(res2);
                                } catch (e) {
                                    // Ignore close errors after a completed listing.
                                }
                                callback(failure, names);
                            });
                            return;
                        }
                        for (const info of infos) {
                            names.push(info.get_name());
                        }
                        nextBatch();
                    });
                };
                nextBatch();
            });
    } catch (e) {
        callback(e, []);
    }
}

var History = class History {
    constructor(limit, onChanged) {
        this._limit = _clampLimit(limit);
        this._items = [];
        this._counter = 0;
        this._order = 0;
        this._generation = 0;
        this._jobs = [];
        this._jobRunning = false;
        this._activeFiles = Object.create(null);
        this._loaded = false;
        this._dirty = false;
        this._saving = false;
        this._saveAgain = false;
        this._saveTimer = 0;
        this._saveCancellable = null;
        this._destroyed = false;
        this._listeners = [];
        if (onChanged) {
            this._listeners.push(onChanged);
        }
        this._dir = GLib.build_filenamev([GLib.get_user_data_dir(), "gemmifera@SirafimsBrain"]);
        this._originalsDir = GLib.build_filenamev([this._dir, "originals"]);
        this._thumbnailsDir = GLib.build_filenamev([this._dir, "thumbnails"]);
        this._textsDir = GLib.build_filenamev([this._dir, "texts"]);
        this._indexPath = GLib.build_filenamev([this._dir, "history.json"]);
        // Directory creation is one small metadata operation; all file
        // content I/O below is asynchronous.
        GLib.mkdir_with_parents(this._originalsDir, 0o700);
        GLib.mkdir_with_parents(this._thumbnailsDir, 0o700);
        GLib.mkdir_with_parents(this._textsDir, 0o700);
        this._loadAsync();
        this._removeLegacyCacheAsync();
    }

    entries() {
        return this._items;
    }

    subscribe(callback) {
        if (callback && this._listeners.indexOf(callback) === -1) {
            this._listeners.push(callback);
        }
    }

    unsubscribe(callback) {
        const index = this._listeners.indexOf(callback);
        if (index !== -1) {
            this._listeners.splice(index, 1);
        }
    }

    // Adds a text entry. rawBytes, when given, are the original clipboard
    // bytes stored verbatim in texts/; the index keeps only the preview.
    // The preview and length are computed here so the queue keeps only the
    // byte payload and not a second copy of a large string.
    addText(text, rawBytes) {
        if (this._destroyed || typeof text !== "string" || text.length === 0) {
            return null;
        }
        const preview = _formatTextPreview(text);
        const length = text.length;
        const dataBytes = rawBytes && rawBytes.length > 0 ? rawBytes : ByteArray.fromString(text);
        this._enqueue({
            kind: "text",
            preview: preview,
            length: length,
            dataBytes: dataBytes,
            generation: this._generation,
            order: ++this._order,
        });
        return null;
    }

    // Adds an image entry. The clipboard bytes are stored untouched in
    // originals/; the preview source is decoded asynchronously at thumbnail
    // size (never at full resolution) and the original dimensions are read
    // from the file header only.
    addImage(mime, bytes) {
        if (this._destroyed || !bytes || bytes.length === 0) {
            return null;
        }
        this._enqueue({
            kind: "image",
            mime: mime,
            bytes: bytes,
            generation: this._generation,
            order: ++this._order,
        });
        return null;
    }

    promote(entry) {
        if (this._destroyed) {
            return;
        }
        const index = this._items.indexOf(entry);
        if (index <= 0) {
            return;
        }
        this._items.splice(index, 1);
        this._items.unshift(entry);
        this._scheduleSave();
        this._notifyChanged();
    }

    setLimit(limit) {
        if (this._destroyed) {
            return false;
        }
        limit = _clampLimit(limit);
        if (limit === this._limit) {
            return false;
        }
        this._limit = limit;
        if (!this._trim()) {
            return false;
        }
        this._scheduleSave();
        this._notifyChanged();
        return true;
    }

    clear() {
        if (this._destroyed) {
            return;
        }
        this._generation++;
        this._jobs = [];
        for (const entry of this._items) {
            this._unlink(entry);
        }
        this._items = [];
        this._cleanDirectoryAsync(this._originalsDir, null);
        this._cleanDirectoryAsync(this._thumbnailsDir, null);
        this._cleanDirectoryAsync(this._textsDir, null);
        this._scheduleSave();
        this._notifyChanged();
    }

    // Reads the full stored text of an entry asynchronously for restoring it.
    readText(entry, callback) {
        if (this._destroyed || !entry || !_isSafeName(entry.textName)) {
            callback(null);
            return;
        }
        const path = GLib.build_filenamev([this._textsDir, entry.textName]);
        _readContentsAsync(path, (error, contents) => {
            if (this._destroyed) {
                callback(null);
                return;
            }
            if (error) {
                if (!_isNotFound(error)) {
                    global.logError("Gemmifera: could not read the stored text: " + error.message);
                }
                callback(null);
                return;
            }
            callback(ByteArray.toString(contents));
        });
    }

    // Writes a pending index now instead of waiting for the debounce timer.
    // The index is small (at most the configured number of previews), so
    // this one synchronous write is safe and guarantees the flush completes
    // before the applet object goes away.
    flush() {
        if (this._saveTimer) {
            GLib.source_remove(this._saveTimer);
            this._saveTimer = 0;
        }
        if (this._saveCancellable) {
            this._saveCancellable.cancel();
            this._saveCancellable = null;
        }
        this._saving = false;
        this._saveAgain = false;
        if (this._loaded && this._dirty) {
            this._saveSync();
        }
    }

    // Stops all pending work. Pending timers, queued jobs and in-flight
    // index writes are cancelled; the pending index is flushed first.
    destroy() {
        if (this._destroyed) {
            return;
        }
        this.flush();
        this._destroyed = true;
        this._generation++;
        this._jobs = [];
        this._listeners = [];
        if (this._saveTimer) {
            GLib.source_remove(this._saveTimer);
            this._saveTimer = 0;
        }
    }

    _enqueue(job) {
        if (this._destroyed) {
            return false;
        }
        if (this._jobs.length >= MAX_PENDING_JOBS) {
            global.logError("Gemmifera: clipboard history queue is full; item skipped");
            return false;
        }
        this._jobs.push(job);
        this._nextJob();
        return true;
    }

    _nextJob() {
        if (this._destroyed || this._jobRunning) {
            return;
        }
        while (this._jobs.length > 0) {
            const job = this._jobs.shift();
            if (job.generation !== this._generation) {
                continue;
            }
            this._jobRunning = true;
            let released = false;
            const release = () => {
                if (released) {
                    return;
                }
                released = true;
                this._jobRunning = false;
                this._nextJob();
            };
            const payload = job.kind === "text" ? job.dataBytes : job.bytes;
            _checksumBytesAsync(payload, (error, checksum) => {
                if (this._destroyed) {
                    release();
                    return;
                }
                if (error) {
                    global.logError("Gemmifera: could not checksum clipboard content: " + error.message);
                    release();
                    return;
                }
                if (!checksum) {
                    release();
                    return;
                }
                if (job.kind === "text") {
                    this._startAddText(job, checksum, release);
                } else {
                    this._startAddImage(job, checksum, release);
                }
            }, () => this._destroyed || job.generation !== this._generation);
            return;
        }
    }

    _startAddText(job, checksum, release) {
        if (this._destroyed || job.generation !== this._generation) {
            release();
            return;
        }
        const existing = this._items.find((entry) => entry.kind === "text" && entry.checksum === checksum);
        if (existing) {
            this.promote(existing);
            release();
            return;
        }
        const id = Date.now() + "-" + (++this._counter);
        const textName = "text-" + id + ".txt";
        const path = GLib.build_filenamev([this._textsDir, textName]);
        const preview = job.preview;
        const length = job.length;
        this._activeFiles[path] = true;
        _writeBytesAsync(path, GLib.Bytes.new(job.dataBytes), (error) => {
            delete this._activeFiles[path];
            if (this._destroyed) {
                _deleteAsync(path);
                release();
                return;
            }
            if (error) {
                global.logError("Gemmifera: could not store clipboard text: " + error.message);
                _deleteAsync(path);
                release();
                return;
            }
            if (job.generation !== this._generation) {
                // The history was cleared while the write was in flight.
                _deleteAsync(path);
                release();
                return;
            }
            const entry = {
                kind: "text",
                textName: textName,
                preview: preview,
                length: length,
                checksum: checksum,
            };
            this._insertEntry(entry, job.order);
            this._trim();
            this._scheduleSave();
            this._notifyChanged();
            release();
        });
    }

    _startAddImage(job, checksum, release) {
        if (this._destroyed || job.generation !== this._generation) {
            release();
            return;
        }
        const existing = this._items.find((entry) => entry.kind === "image" && entry.checksum === checksum);
        if (existing) {
            this.promote(existing);
            release();
            return;
        }

        const mime = job.mime;
        const id = Date.now() + "-" + (++this._counter);
        const fileName = "img-" + id + "." + _extensionForMime(mime);
        const previewName = "thumb-" + id + ".png";
        const path = GLib.build_filenamev([this._originalsDir, fileName]);
        const previewPath = GLib.build_filenamev([this._thumbnailsDir, previewName]);
        const gbytes = GLib.Bytes.new(job.bytes);
        job.bytes = null;

        let originalWritten = false;
        let previewWritten = false;
        let infoDone = false;
        let width = 0;
        let height = 0;
        let failed = false;

        this._activeFiles[path] = true;
        this._activeFiles[previewPath] = true;

        const cleanup = (message) => {
            if (failed) {
                return;
            }
            failed = true;
            delete this._activeFiles[path];
            delete this._activeFiles[previewPath];
            global.logError("Gemmifera: " + message);
            if (originalWritten) {
                _deleteAsync(path);
            }
            if (previewWritten) {
                _deleteAsync(previewPath);
            }
            release();
        };

        const finish = () => {
            if (failed || this._destroyed || !originalWritten || !previewWritten || !infoDone) {
                return;
            }
            delete this._activeFiles[path];
            delete this._activeFiles[previewPath];
            if (job.generation !== this._generation) {
                _deleteAsync(path);
                _deleteAsync(previewPath);
                release();
                return;
            }
            const entry = {
                kind: "image",
                mime: mime,
                fileName: fileName,
                previewName: previewName,
                path: path,
                previewPath: previewPath,
                width: width,
                height: height,
                checksum: checksum,
            };
            this._insertEntry(entry, job.order);
            this._trim();
            this._scheduleSave();
            this._notifyChanged();
            release();
        };

        // Decodes the preview only after the header checks pass. GdkPixbuf
        // streams the image in small steps from the main loop, so the decode
        // no longer blocks the compositor for the whole image.
        const startDecode = () => {
            if (failed || this._destroyed) {
                return;
            }
            let stream = null;
            try {
                stream = Gio.MemoryInputStream.new_from_bytes(gbytes);
                GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(
                    stream, PREVIEW_SOURCE_WIDTH, PREVIEW_SOURCE_HEIGHT, true, null,
                    (source, result) => {
                        if (this._destroyed) {
                            return;
                        }
                        let pixbuf = null;
                        try {
                            pixbuf = GdkPixbuf.Pixbuf.new_from_stream_finish(result);
                        } catch (e) {
                            cleanup("cannot decode clipboard image: " + e.message);
                            return;
                        }
                        let ok = false;
                        let thumbBytes = null;
                        try {
                            [ok, thumbBytes] = pixbuf.save_to_bufferv("png", [], []);
                        } catch (e) {
                            cleanup("could not encode the image preview: " + e.message);
                            return;
                        }
                        if (!ok || !thumbBytes || thumbBytes.length === 0) {
                            cleanup("could not encode the image preview");
                            return;
                        }
                        _writeBytesAsync(previewPath, GLib.Bytes.new(thumbBytes), (writeError) => {
                            if (this._destroyed) {
                                _deleteAsync(previewPath);
                                return;
                            }
                            if (writeError) {
                                if (failed) {
                                    _deleteAsync(previewPath);
                                } else {
                                    cleanup("could not store the image preview: " + writeError.message);
                                }
                                return;
                            }
                            previewWritten = true;
                            if (failed) {
                                delete this._activeFiles[previewPath];
                                _deleteAsync(previewPath);
                                return;
                            }
                            finish();
                        });
                    });
            } catch (e) {
                cleanup("could not start the clipboard image decode: " + e.message);
            }
        };

        // 1. Store the original bytes verbatim, then read only its header.
        // Dimensions, pixel count and image format are checked before any
        // pixel data is decoded, so a compressed image bomb or an SVG payload
        // never reaches the loader.
        _writeBytesAsync(path, gbytes, (error) => {
            if (this._destroyed) {
                _deleteAsync(path);
                return;
            }
            if (error) {
                if (failed) {
                    _deleteAsync(path);
                } else {
                    cleanup("could not store the clipboard image: " + error.message);
                }
                return;
            }
            originalWritten = true;
            if (failed) {
                _deleteAsync(path);
                return;
            }
            GdkPixbuf.Pixbuf.get_file_info_async(path, null, (source, result) => {
                if (this._destroyed) {
                    return;
                }
                let info = null;
                try {
                    info = GdkPixbuf.Pixbuf.get_file_info_finish(result);
                } catch (e) {
                    cleanup("could not read clipboard image dimensions: " + e.message);
                    return;
                }
                const format = info && info[0] ? info[0] : null;
                const formatName = format && typeof format.get_name === "function" ?
                    String(format.get_name()).toLowerCase() : "";
                if (formatName.indexOf("svg") !== -1) {
                    cleanup("unsupported clipboard image format: " + formatName);
                    return;
                }
                width = info && Number(info[1]) > 0 ? Number(info[1]) : 0;
                height = info && Number(info[2]) > 0 ? Number(info[2]) : 0;
                if (!width || !height) {
                    cleanup("invalid clipboard image dimensions");
                    return;
                }
                if (width * height > MAX_IMAGE_PIXELS) {
                    cleanup("clipboard image is too large: " + width + "x" + height);
                    return;
                }
                infoDone = true;
                startDecode();
            });
        });
    }

    // Inserts a finished async add at the position that matches the order in
    // which clipboard items arrived. Entries loaded from disk have no _order
    // and stay below new ones.
    _insertEntry(entry, order) {
        entry._order = order;
        let index = 0;
        while (index < this._items.length) {
            const other = this._items[index]._order;
            if (other !== undefined && other > order) {
                index++;
                continue;
            }
            break;
        }
        this._items.splice(index, 0, entry);
    }

    _loadAsync() {
        const loadGeneration = this._generation;
        let indexDone = false;
        let listingDone = 0;
        const records = [];
        let indexOutdated = false;
        const listings = { originals: [], thumbnails: [], texts: [] };

        const maybeApply = () => {
            if (!indexDone || listingDone < 3) {
                return;
            }
            this._applyLoad(records, indexOutdated, listings, loadGeneration);
        };

        _readIndexAsync(this._indexPath, MAX_INDEX_BYTES, (error, contents) => {
            if (error) {
                if (!_isNotFound(error)) {
                    global.logError("Gemmifera: could not read the history index: " + error.message);
                    // An unreadable or oversized index is rewritten from the
                    // entries that could be kept.
                    indexOutdated = true;
                }
            } else {
                let data = null;
                try {
                    data = JSON.parse(ByteArray.toString(contents));
                } catch (e) {
                    global.logError("Gemmifera: cannot parse the history index: " + e.message);
                }
                if (data && Array.isArray(data.entries)) {
                    for (const record of data.entries) {
                        records.push(record);
                    }
                    if (data.version !== INDEX_VERSION) {
                        indexOutdated = true;
                    }
                } else {
                    indexOutdated = true;
                }
            }
            indexDone = true;
            maybeApply();
        });

        const onListed = (key) => (error, names) => {
            if (error && !_isNotFound(error)) {
                global.logError("Gemmifera: could not read the history storage: " + error.message);
            }
            listings[key] = names || [];
            listingDone++;
            maybeApply();
        };
        _listNamesAsync(this._originalsDir, onListed("originals"));
        _listNamesAsync(this._thumbnailsDir, onListed("thumbnails"));
        _listNamesAsync(this._textsDir, onListed("texts"));
    }

    _applyLoad(records, outdated, listings, loadGeneration) {
        const originals = Object.create(null);
        for (const name of listings.originals) {
            originals[name] = true;
        }
        const thumbnails = Object.create(null);
        for (const name of listings.thumbnails) {
            thumbnails[name] = true;
        }
        const texts = Object.create(null);
        for (const name of listings.texts) {
            texts[name] = true;
        }

        const entries = [];
        const legacyJobs = [];
        let needsSave = outdated;

        for (const record of records) {
            // The history is limited by count (at most MAX_LIMIT entries), so
            // only the newest records up to the configured limit are kept.
            if (entries.length >= this._limit) {
                needsSave = true;
                break;
            }
            if (!record || typeof record !== "object") {
                needsSave = true;
                continue;
            }
            if (record.kind === "text") {
                if (typeof record.text === "string" && record.text.length > 0) {
                    // Version 1 stored full text in history.json; move it to
                    // texts/ and keep only the preview in the index. The
                    // placeholder is filled asynchronously below.
                    const placeholder = { kind: "text" };
                    entries.push(placeholder);
                    legacyJobs.push({ entry: placeholder, text: record.text });
                    needsSave = true;
                    continue;
                }
                if (!_isSafeName(record.textName) ||
                    typeof record.preview !== "string" || typeof record.checksum !== "string" ||
                    !texts[record.textName]) {
                    needsSave = true;
                    continue;
                }
                entries.push({
                    kind: "text",
                    textName: record.textName,
                    preview: record.preview,
                    length: Number(record.length) > 0 ? Number(record.length) : 0,
                    checksum: record.checksum,
                });
            } else if (record.kind === "image") {
                const entry = this._entryFromRecord(record, originals, thumbnails);
                if (entry) {
                    entries.push(entry);
                } else {
                    needsSave = true;
                }
            } else {
                needsSave = true;
            }
        }

        const complete = () => {
            if (this._destroyed) {
                return;
            }
            let loaded = entries;
            if (loadGeneration !== this._generation) {
                // The history was cleared while the index was loading.
                loaded = [];
                needsSave = true;
            }
            // Keep entries added while the index was loading at the top.
            this._items = this._items.slice();
            for (const entry of loaded) {
                const duplicate = this._items.some((item) =>
                    item.kind === entry.kind && item.checksum && item.checksum === entry.checksum);
                if (duplicate) {
                    needsSave = true;
                    continue;
                }
                this._items.push(entry);
            }
            if (this._items.length > this._limit) {
                needsSave = true;
            }
            this._loaded = true;
            this._trim();

            const keepOriginals = Object.create(null);
            const keepThumbnails = Object.create(null);
            const keepTexts = Object.create(null);
            for (const entry of this._items) {
                if (entry.kind === "text") {
                    keepTexts[entry.textName] = true;
                } else if (entry.kind === "image") {
                    keepOriginals[entry.fileName] = true;
                    keepThumbnails[entry.previewName] = true;
                }
            }
            this._cleanDirectoryAsync(this._originalsDir, keepOriginals);
            this._cleanDirectoryAsync(this._thumbnailsDir, keepThumbnails);
            this._cleanDirectoryAsync(this._textsDir, keepTexts);

            if (needsSave || this._dirty) {
                this._scheduleSave();
            }
            this._notifyChanged();
        };

        if (legacyJobs.length === 0) {
            complete();
            return;
        }

        const processLegacy = (index) => {
            if (this._destroyed) {
                return;
            }
            if (loadGeneration !== this._generation) {
                complete();
                return;
            }
            if (index >= legacyJobs.length) {
                complete();
                return;
            }
            const item = legacyJobs[index];
            const text = item.text;
            item.text = null;
            if (typeof text !== "string" || text.length === 0) {
                const at = entries.indexOf(item.entry);
                if (at !== -1) {
                    entries.splice(at, 1);
                }
                needsSave = true;
                processLegacy(index + 1);
                return;
            }
            const dataBytes = ByteArray.fromString(text);
            _checksumBytesAsync(dataBytes, (error, checksum) => {
                if (this._destroyed) {
                    return;
                }
                if (loadGeneration !== this._generation) {
                    complete();
                    return;
                }
                if (error || !checksum) {
                    if (error) {
                        global.logError("Gemmifera: could not migrate a text entry: " + error.message);
                    }
                    const at = entries.indexOf(item.entry);
                    if (at !== -1) {
                        entries.splice(at, 1);
                    }
                    needsSave = true;
                    processLegacy(index + 1);
                    return;
                }
                const id = Date.now() + "-" + (++this._counter);
                const textName = "text-" + id + ".txt";
                item.entry.textName = textName;
                item.entry.preview = _formatTextPreview(text);
                item.entry.length = text.length;
                item.entry.checksum = checksum;
                const path = GLib.build_filenamev([this._textsDir, textName]);
                this._activeFiles[path] = true;
                _writeBytesAsync(path, GLib.Bytes.new(dataBytes), (writeError) => {
                    delete this._activeFiles[path];
                    if (this._destroyed) {
                        _deleteAsync(path);
                        return;
                    }
                    if (writeError) {
                        global.logError("Gemmifera: could not migrate a text entry: " + writeError.message);
                        const at = entries.indexOf(item.entry);
                        if (at !== -1) {
                            entries.splice(at, 1);
                        }
                        needsSave = true;
                        _deleteAsync(path);
                    }
                    processLegacy(index + 1);
                });
            }, () => this._destroyed || loadGeneration !== this._generation);
        };
        processLegacy(0);
    }

    _entryFromRecord(record, originals, thumbnails) {
        const mime = typeof record.mime === "string" && record.mime.indexOf("image/") === 0 ? record.mime : null;
        const fileName = typeof record.fileName === "string" ? record.fileName : null;
        const previewName = typeof record.previewName === "string" ? record.previewName : null;
        const width = Number(record.width);
        const height = Number(record.height);
        if (!mime || !fileName || !previewName) {
            return null;
        }
        if (!_isSafeName(fileName) || !_isSafeName(previewName)) {
            return null;
        }
        if (!(width > 0) || !(height > 0)) {
            return null;
        }
        if (!originals[fileName] || !thumbnails[previewName]) {
            return null;
        }
        return {
            kind: "image",
            mime: mime,
            fileName: fileName,
            previewName: previewName,
            path: GLib.build_filenamev([this._originalsDir, fileName]),
            previewPath: GLib.build_filenamev([this._thumbnailsDir, previewName]),
            width: width,
            height: height,
            checksum: typeof record.checksum === "string" ? record.checksum : "",
        };
    }

    _serialize() {
        const entries = this._items.map((entry) => {
            if (entry.kind === "text") {
                return {
                    kind: "text",
                    textName: entry.textName,
                    preview: entry.preview,
                    length: entry.length,
                    checksum: entry.checksum,
                };
            }
            return {
                kind: "image",
                mime: entry.mime,
                fileName: entry.fileName,
                previewName: entry.previewName,
                width: entry.width,
                height: entry.height,
                checksum: entry.checksum,
            };
        });
        return JSON.stringify({ version: INDEX_VERSION, entries: entries });
    }

    _scheduleSave() {
        if (this._destroyed) {
            return;
        }
        this._dirty = true;
        if (!this._loaded || this._saveTimer) {
            return;
        }
        this._saveTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT_IDLE, SAVE_DELAY_MS, () => {
            this._saveTimer = 0;
            this._saveNow();
            return GLib.SOURCE_REMOVE;
        });
    }

    _saveNow() {
        if (this._destroyed || !this._loaded || !this._dirty) {
            return;
        }
        if (this._saving) {
            this._saveAgain = true;
            return;
        }
        this._dirty = false;
        this._saving = true;
        const bytes = GLib.Bytes.new(ByteArray.fromString(this._serialize()));
        const cancellable = new Gio.Cancellable();
        this._saveCancellable = cancellable;
        _writeBytesAsync(this._indexPath, bytes, (error) => {
            if (this._saveCancellable === cancellable) {
                this._saveCancellable = null;
            }
            this._saving = false;
            if (this._destroyed) {
                return;
            }
            if (error) {
                global.logError("Gemmifera: could not write the history index: " + error.message);
                this._dirty = true;
            }
            if (this._saveAgain) {
                this._saveAgain = false;
                this._saveNow();
            }
        }, cancellable);
    }

    // Synchronous index write used only by flush() on applet removal. The
    // index holds only short previews and metadata for at most MAX_LIMIT
    // entries, so it is small enough to write before the process state goes
    // away.
    _saveSync() {
        if (!this._loaded || !this._dirty) {
            return;
        }
        this._dirty = false;
        this._saving = false;
        this._saveAgain = false;
        try {
            Gio.File.new_for_path(this._indexPath).replace_contents(
                ByteArray.fromString(this._serialize()), null, false,
                Gio.FileCreateFlags.REPLACE_DESTINATION | Gio.FileCreateFlags.PRIVATE, null);
        } catch (e) {
            this._dirty = true;
            global.logError("Gemmifera: could not write the history index: " + e.message);
        }
    }

    _trim() {
        let changed = false;
        while (this._items.length > this._limit) {
            this._unlink(this._items.pop());
            changed = true;
        }
        return changed;
    }

    _unlink(entry) {
        if (!entry) {
            return;
        }
        if (entry.kind === "text") {
            if (_isSafeName(entry.textName)) {
                const path = GLib.build_filenamev([this._textsDir, entry.textName]);
                if (!this._activeFiles[path]) {
                    _deleteAsync(path);
                }
            }
            return;
        }
        if (entry.kind !== "image") {
            return;
        }
        for (const path of [entry.path, entry.previewPath]) {
            if (path && !this._activeFiles[path]) {
                _deleteAsync(path);
            }
        }
    }

    _cleanDirectoryAsync(dirPath, keep) {
        _listNamesAsync(dirPath, (error, names) => {
            if (error) {
                if (!_isNotFound(error)) {
                    global.logError("Gemmifera: could not clean the history storage " + dirPath + ": " + error.message);
                }
                return;
            }
            for (const name of names || []) {
                if (!_isSafeName(name) || (keep && keep[name])) {
                    continue;
                }
                const path = GLib.build_filenamev([dirPath, name]);
                if (this._activeFiles[path]) {
                    continue;
                }
                _deleteAsync(path);
            }
        });
    }

    _removeLegacyCacheAsync() {
        // 0.1.0 used ~/.cache/gemmifera@SirafimsBrain for the session cache.
        const legacyDir = GLib.build_filenamev([GLib.get_user_cache_dir(), "gemmifera@SirafimsBrain"]);
        _listNamesAsync(legacyDir, (error, names) => {
            if (error || !names) {
                return;
            }
            if (names.length === 0) {
                try {
                    GLib.rmdir(legacyDir);
                } catch (e) {
                    // The directory may still be in use; empty is enough.
                }
                return;
            }
            let remaining = names.length;
            for (const name of names) {
                _deleteAsync(GLib.build_filenamev([legacyDir, name]), () => {
                    remaining--;
                    if (remaining === 0) {
                        try {
                            GLib.rmdir(legacyDir);
                        } catch (e) {
                            // The directory may still be in use; empty is enough.
                        }
                    }
                });
            }
        });
    }

    _notifyChanged() {
        if (this._destroyed) {
            return;
        }
        for (const listener of this._listeners.slice()) {
            listener();
        }
    }
};

// One History instance is shared by all applet objects in the Cinnamon
// process. The applet module system caches this file, and an applet reload
// can briefly overlap two objects; a shared store with reference counting
// prevents two writers from replacing or cleaning each other's files.
let _sharedHistory = null;
let _sharedRefs = 0;

function acquireHistory(limit, onChanged) {
    if (!_sharedHistory) {
        _sharedHistory = new History(limit, null);
    } else {
        _sharedHistory.setLimit(limit);
    }
    _sharedRefs++;
    if (onChanged) {
        _sharedHistory.subscribe(onChanged);
    }
    return _sharedHistory;
}

function releaseHistory(history, onChanged) {
    if (!_sharedHistory || history !== _sharedHistory) {
        return;
    }
    if (onChanged) {
        _sharedHistory.unsubscribe(onChanged);
    }
    _sharedRefs = Math.max(0, _sharedRefs - 1);
    if (_sharedRefs === 0) {
        _sharedHistory.destroy();
        _sharedHistory = null;
    }
}
