// Persistent clipboard history and image storage for Gemmifera.
// The index (history.json) lives in ~/.local/share/gemmifera@SirafimsBrain/.
// Full-size image originals are stored in originals/ and their small 16:9
// preview sources in thumbnails/, so originals and thumbnails are kept apart.

const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const GdkPixbuf = imports.gi.GdkPixbuf;
const ByteArray = imports.byteArray;

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;
// Cached preview source used for both thumbnails and the hover preview. It
// is fitted into a 16:9 box high enough for the largest configured
// thumbnail (160 px) and the 100 px preview, so St.TextureCache can scale it
// down on demand.
const PREVIEW_SOURCE_HEIGHT = 160;
const PREVIEW_SOURCE_WIDTH = Math.round(PREVIEW_SOURCE_HEIGHT * 16 / 9);
const SAFE_NAME = /^[A-Za-z0-9._-]+$/;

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

function _fileExists(path) {
    return GLib.file_test(path, GLib.FileTest.EXISTS) &&
        GLib.file_test(path, GLib.FileTest.IS_REGULAR);
}

var History = class History {
    constructor(limit, onChanged) {
        this._limit = _clampLimit(limit);
        this._items = [];
        this._counter = 0;
        this._onChanged = onChanged || function() {};
        this._dir = GLib.build_filenamev([GLib.get_user_data_dir(), "gemmifera@SirafimsBrain"]);
        this._originalsDir = GLib.build_filenamev([this._dir, "originals"]);
        this._thumbnailsDir = GLib.build_filenamev([this._dir, "thumbnails"]);
        this._indexPath = GLib.build_filenamev([this._dir, "history.json"]);
        GLib.mkdir_with_parents(this._originalsDir, 0o700);
        GLib.mkdir_with_parents(this._thumbnailsDir, 0o700);
        this._removeLegacyCache();
        this._load();
    }

    entries() {
        return this._items;
    }

    addText(text) {
        const existing = this._items.find((entry) => entry.kind === "text" && entry.text === text);
        if (existing) {
            this.promote(existing);
            return existing;
        }
        const entry = { kind: "text", text: text };
        this._items.unshift(entry);
        this._trim();
        this._save();
        this._notifyChanged();
        return entry;
    }

    addImage(mime, bytes) {
        let checksum = "";
        try {
            checksum = GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA256, GLib.Bytes.new(bytes));
        } catch (e) {
            global.logError("Gemmifera: could not checksum clipboard image: " + e.message);
            return null;
        }
        const existing = this._items.find((entry) => entry.kind === "image" && entry.checksum === checksum);
        if (existing) {
            this.promote(existing);
            return existing;
        }

        let pixbuf = null;
        try {
            const stream = Gio.MemoryInputStream.new_from_bytes(GLib.Bytes.new(bytes));
            pixbuf = GdkPixbuf.Pixbuf.new_from_stream(stream, null);
        } catch (e) {
            global.logError("Gemmifera: cannot decode clipboard image: " + e.message);
            return null;
        }

        const id = Date.now() + "-" + (++this._counter);
        const fileName = "img-" + id + "." + _extensionForMime(mime);
        const previewName = "thumb-" + id + ".png";
        const path = GLib.build_filenamev([this._originalsDir, fileName]);
        const previewPath = GLib.build_filenamev([this._thumbnailsDir, previewName]);

        if (!GLib.file_set_contents(path, bytes)) {
            global.logError("Gemmifera: could not store the clipboard image");
            return null;
        }

        let thumb = pixbuf;
        const width = pixbuf.get_width();
        const height = pixbuf.get_height();
        const scale = Math.min(1, PREVIEW_SOURCE_WIDTH / width, PREVIEW_SOURCE_HEIGHT / height);
        if (scale < 1) {
            thumb = pixbuf.scale_simple(
                Math.max(1, Math.round(width * scale)),
                Math.max(1, Math.round(height * scale)),
                GdkPixbuf.InterpType.BILINEAR);
        }
        let ok = false;
        let thumbBytes = null;
        try {
            [ok, thumbBytes] = thumb.save_to_bufferv("png", [], []);
        } catch (e) {
            global.logError("Gemmifera: could not encode the image preview: " + e.message);
        }
        if (!ok || !thumbBytes || !GLib.file_set_contents(previewPath, thumbBytes)) {
            global.logError("Gemmifera: could not store the image preview");
            GLib.unlink(path);
            if (_fileExists(previewPath)) {
                GLib.unlink(previewPath);
            }
            return null;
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
        this._items.unshift(entry);
        this._trim();
        this._save();
        this._notifyChanged();
        return entry;
    }

    promote(entry) {
        const index = this._items.indexOf(entry);
        if (index <= 0) {
            return;
        }
        this._items.splice(index, 1);
        this._items.unshift(entry);
        this._save();
        this._notifyChanged();
    }

    setLimit(limit) {
        limit = _clampLimit(limit);
        if (limit === this._limit) {
            return false;
        }
        this._limit = limit;
        if (!this._trim()) {
            return false;
        }
        this._save();
        this._notifyChanged();
        return true;
    }

    clear() {
        for (const entry of this._items) {
            this._unlink(entry);
        }
        this._items = [];
        this._cleanDirectory(this._originalsDir, null);
        this._cleanDirectory(this._thumbnailsDir, null);
        this._save();
        this._notifyChanged();
    }

    _load() {
        if (_fileExists(this._indexPath)) {
            let raw = null;
            try {
                const [ok, contents] = Gio.File.new_for_path(this._indexPath).load_contents(null);
                if (ok) {
                    raw = ByteArray.toString(contents);
                }
            } catch (e) {
                global.logError("Gemmifera: could not read the history index: " + e.message);
            }
            if (raw !== null) {
                let data = null;
                try {
                    data = JSON.parse(raw);
                } catch (e) {
                    global.logError("Gemmifera: cannot parse the history index: " + e.message);
                }
                const records = data && Array.isArray(data.entries) ? data.entries : [];
                for (const record of records) {
                    if (!record || typeof record !== "object") {
                        continue;
                    }
                    if (record.kind === "text") {
                        if (typeof record.text !== "string" || record.text.length === 0) {
                            continue;
                        }
                        this._items.push({ kind: "text", text: record.text });
                    } else if (record.kind === "image") {
                        const entry = this._entryFromRecord(record);
                        if (entry) {
                            this._items.push(entry);
                        }
                    }
                    if (this._items.length >= this._limit) {
                        break;
                    }
                }
                if (records.length !== this._items.length) {
                    this._trim();
                    this._save();
                }
            }
        }
        this._removeOrphans();
    }

    _entryFromRecord(record) {
        const mime = typeof record.mime === "string" && record.mime.indexOf("image/") === 0 ? record.mime : null;
        const fileName = typeof record.fileName === "string" ? record.fileName : null;
        const previewName = typeof record.previewName === "string" ? record.previewName : null;
        const width = Number(record.width);
        const height = Number(record.height);
        if (!mime || !fileName || !previewName) {
            return null;
        }
        if (!SAFE_NAME.test(fileName) || !SAFE_NAME.test(previewName)) {
            return null;
        }
        if (!(width > 0) || !(height > 0)) {
            return null;
        }
        const path = GLib.build_filenamev([this._originalsDir, fileName]);
        const previewPath = GLib.build_filenamev([this._thumbnailsDir, previewName]);
        if (!_fileExists(path) || !_fileExists(previewPath)) {
            if (_fileExists(path)) {
                GLib.unlink(path);
            }
            if (_fileExists(previewPath)) {
                GLib.unlink(previewPath);
            }
            return null;
        }
        return {
            kind: "image",
            mime: mime,
            fileName: fileName,
            previewName: previewName,
            path: path,
            previewPath: previewPath,
            width: width,
            height: height,
            checksum: typeof record.checksum === "string" ? record.checksum : "",
        };
    }

    _save() {
        const entries = this._items.map((entry) => {
            if (entry.kind === "text") {
                return { kind: "text", text: entry.text };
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
        const json = JSON.stringify({ version: 1, entries: entries });
        const tmpPath = this._indexPath + ".tmp";
        if (!GLib.file_set_contents(tmpPath, json)) {
            global.logError("Gemmifera: could not write the history index");
            return;
        }
        try {
            Gio.File.new_for_path(tmpPath).move(
                Gio.File.new_for_path(this._indexPath),
                Gio.FileCopyFlags.OVERWRITE, null, null);
        } catch (e) {
            global.logError("Gemmifera: could not replace the history index: " + e.message);
            try {
                GLib.unlink(tmpPath);
            } catch (e2) {
                // Ignore cleanup failure of the temporary index file.
            }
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
        if (!entry || entry.kind !== "image") {
            return;
        }
        for (const path of [entry.path, entry.previewPath]) {
            if (path && _fileExists(path)) {
                try {
                    GLib.unlink(path);
                } catch (e) {
                    global.logError("Gemmifera: could not remove cached image " + path + ": " + e.message);
                }
            }
        }
    }

    _removeOrphans() {
        const keepOriginals = {};
        const keepThumbnails = {};
        for (const entry of this._items) {
            if (entry.kind === "image") {
                keepOriginals[entry.fileName] = true;
                keepThumbnails[entry.previewName] = true;
            }
        }
        this._cleanDirectory(this._originalsDir, keepOriginals);
        this._cleanDirectory(this._thumbnailsDir, keepThumbnails);
    }

    _cleanDirectory(dirPath, keep) {
        try {
            const enumerator = Gio.File.new_for_path(dirPath).enumerate_children(
                "standard::name", Gio.FileQueryInfoFlags.NONE, null);
            let info = null;
            while ((info = enumerator.next_file(null)) !== null) {
                const name = info.get_name();
                if (keep && keep[name]) {
                    continue;
                }
                GLib.unlink(GLib.build_filenamev([dirPath, name]));
            }
            enumerator.close(null);
        } catch (e) {
            global.logError("Gemmifera: could not clean the image storage " + dirPath + ": " + e.message);
        }
    }

    _removeLegacyCache() {
        // 0.1.0 used ~/.cache/gemmifera@SirafimsBrain for the session cache.
        const legacyDir = GLib.build_filenamev([GLib.get_user_cache_dir(), "gemmifera@SirafimsBrain"]);
        if (!GLib.file_test(legacyDir, GLib.FileTest.IS_DIR)) {
            return;
        }
        this._cleanDirectory(legacyDir, null);
        try {
            GLib.rmdir(legacyDir);
        } catch (e) {
            // The directory may still be in use; empty is enough.
        }
    }

    _notifyChanged() {
        this._onChanged();
    }
};
