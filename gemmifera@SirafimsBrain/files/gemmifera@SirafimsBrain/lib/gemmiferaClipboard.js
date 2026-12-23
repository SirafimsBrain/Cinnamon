// Native clipboard monitor and writer for Gemmifera.
// Uses Cinnamon/Muffin's Meta.Selection (works on X11 and Wayland) and
// St.Clipboard, so no external tools or libraries are needed.

const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const Meta = imports.gi.Meta;
const St = imports.gi.St;
const ByteArray = imports.byteArray;

const TEXT_MIMES = [
    "text/plain;charset=utf-8",
    "text/plain;charset=UTF-8",
    "UTF8_STRING",
    "text/plain",
];
const IMAGE_MIMES = [
    "image/png",
    "image/jpeg",
    "image/webp",
    "image/bmp",
    "image/tiff",
    "image/gif",
];
const MAX_TEXT_BYTES = 4 * 1024 * 1024;
const MAX_IMAGE_BYTES = 32 * 1024 * 1024;

function _pickMime(mimes, preferred) {
    for (let i = 0; i < preferred.length; i++) {
        if (mimes.indexOf(preferred[i]) !== -1) {
            return preferred[i];
        }
    }
    return null;
}

var ClipboardWatcher = class ClipboardWatcher {
    constructor(onContent) {
        this._onContent = onContent;
        this._selection = null;
        this._signalId = 0;
        this._generation = 0;
        this._ownChange = false;
    }

    // Starts listening to clipboard owner changes. Returns false when the
    // compositor selection object is not available.
    start() {
        if (!global.display || typeof global.display.get_selection !== "function") {
            global.logError("Gemmifera: global.display.get_selection is not available");
            return false;
        }
        try {
            // Muffin's MetaSelection manages all selection types itself;
            // the type is passed to get_mimetypes() and transfer_async().
            this._selection = global.display.get_selection();
        } catch (e) {
            global.logError("Gemmifera: could not get the clipboard selection: " + e.message);
            return false;
        }
        if (!this._selection) {
            global.logError("Gemmifera: the clipboard selection is null");
            return false;
        }
        this._signalId = this._selection.connect("owner-changed", (selection, selectionType, source) => {
            if (this._ownChange) {
                return;
            }
            if (selectionType !== Meta.SelectionType.SELECTION_CLIPBOARD || !source) {
                return;
            }
            this._capture();
        });
        this.captureCurrent();
        return true;
    }

    stop() {
        // Invalidate reads that are still in flight.
        this._generation++;
        this._ownChange = false;
        if (this._selection && this._signalId > 0) {
            this._selection.disconnect(this._signalId);
        }
        this._signalId = 0;
        this._selection = null;
    }

    // Runs a clipboard write made by the applet itself. St.Clipboard emits
    // owner-changed synchronously; the flag skips that self-generated event
    // so restoring an entry does not re-read and re-checksum the payload.
    runOwnChange(fn) {
        this._ownChange = true;
        try {
            fn();
        } finally {
            this._ownChange = false;
        }
    }

    captureCurrent() {
        if (this._selection) {
            this._capture();
        }
    }

    _capture() {
        const generation = ++this._generation;
        let mimes = [];
        try {
            mimes = this._selection.get_mimetypes(Meta.SelectionType.SELECTION_CLIPBOARD) || [];
        } catch (e) {
            global.logError("Gemmifera: could not read clipboard mimetypes: " + e.message);
            return;
        }
        if (mimes.length === 0) {
            return;
        }

        let imageMime = _pickMime(mimes, IMAGE_MIMES);
        if (!imageMime) {
            imageMime = mimes.find((mime) => mime.indexOf("image/") === 0) || null;
        }
        if (imageMime) {
            this._read(imageMime, MAX_IMAGE_BYTES, (bytes) => {
                if (generation !== this._generation || !bytes || bytes.length === 0) {
                    return;
                }
                this._onContent({ kind: "image", mime: imageMime, bytes: bytes });
            });
            return;
        }

        const textMime = _pickMime(mimes, TEXT_MIMES);
        if (!textMime) {
            return;
        }
        this._read(textMime, MAX_TEXT_BYTES, (bytes) => {
            if (generation !== this._generation || !bytes || bytes.length === 0) {
                return;
            }
            const text = ByteArray.toString(bytes);
            if (text.length === 0) {
                return;
            }
            // Keep the original bytes so the stored text matches the clipboard.
            this._onContent({ kind: "text", text: text, bytes: bytes });
        });
    }

    _read(mime, maxSize, callback) {
        const selection = this._selection;
        if (!selection) {
            callback(null);
            return;
        }
        const stream = Gio.MemoryOutputStream.new_resizable();
        try {
            selection.transfer_async(
                Meta.SelectionType.SELECTION_CLIPBOARD,
                mime,
                maxSize,
                stream,
                null,
                (source, result) => {
                    try {
                        if (!source.transfer_finish(result)) {
                            callback(null);
                            return;
                        }
                        // A size-limited transfer does not close the memory
                        // stream; steal_as_bytes() requires a closed stream.
                        stream.close(null);
                        const bytes = stream.steal_as_bytes();
                        callback(bytes ? bytes.get_data() : null);
                    } catch (e) {
                        global.logError("Gemmifera: clipboard read failed: " + e.message);
                        callback(null);
                    }
                });
        } catch (e) {
            global.logError("Gemmifera: could not start a clipboard transfer: " + e.message);
            callback(null);
        }
    }
};

function _writeClipboard(watcher, writer, callback) {
    const done = callback || function() {};
    try {
        if (watcher) {
            watcher.runOwnChange(writer);
        } else {
            writer();
        }
        done(null);
    } catch (e) {
        done(e);
    }
}

// Writes restored text back to the clipboard.
function writeText(text, watcher, callback) {
    _writeClipboard(watcher, () => {
        St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
    }, callback);
}

// Writes restored image bytes back to the clipboard.
function writeImageBytes(mime, bytes, watcher, callback) {
    _writeClipboard(watcher, () => {
        St.Clipboard.get_default().set_content(St.ClipboardType.CLIPBOARD, mime, bytes);
    }, callback);
}

// Reads a stored file asynchronously. The callback receives error or the
// file contents as GLib.Bytes.
function readFileAsync(path, callback) {
    try {
        Gio.File.new_for_path(path).load_bytes_async(null, (file, result) => {
            try {
                const [contents] = file.load_bytes_finish(result);
                callback(null, contents || null);
            } catch (e) {
                callback(e);
            }
        });
    } catch (e) {
        callback(e);
    }
}
