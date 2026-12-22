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
            if (selectionType !== Meta.SelectionType.SELECTION_CLIPBOARD || !source) {
                return;
            }
            this._capture();
        });
        this.captureCurrent();
        return true;
    }

    stop() {
        if (this._selection && this._signalId > 0) {
            this._selection.disconnect(this._signalId);
        }
        this._signalId = 0;
        this._selection = null;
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
            this._onContent({ kind: "text", text: text });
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

// Writes a restored history entry back to the clipboard.
function writeEntry(entry) {
    const clipboard = St.Clipboard.get_default();
    if (entry.kind === "text") {
        clipboard.set_text(St.ClipboardType.CLIPBOARD, entry.text);
        return;
    }
    const file = Gio.File.new_for_path(entry.path);
    const [ok, contents] = file.load_contents(null);
    if (!ok) {
        throw new Error("Could not read " + entry.path);
    }
    clipboard.set_content(St.ClipboardType.CLIPBOARD, entry.mime, GLib.Bytes.new(contents));
}
