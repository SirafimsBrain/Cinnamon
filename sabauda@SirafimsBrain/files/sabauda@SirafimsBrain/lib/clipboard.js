// Copy a saved screenshot file to the system clipboard as image/png.
// Uses St.Clipboard, so no external tool is needed on X11 or Wayland.

const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const St = imports.gi.St;

let _ = function(str) {
    return str;
};

function setGettext(translate) {
    _ = translate;
}

var ClipboardError = class ClipboardError extends Error {
    constructor(message) {
        super(message);
        this.name = "ClipboardError";
    }
}

function copyFile(path) {
    return new Promise((resolve, reject) => {
        const file = Gio.File.new_for_path(path);
        file.load_contents_async(null, (source, result) => {
            try {
                const [ok, contents] = source.load_contents_finish(result);
                if (!ok) {
                    reject(new ClipboardError(_("Could not read the screenshot file %s.").format(path)));
                    return;
                }
                St.Clipboard.get_default().set_content(
                    St.ClipboardType.CLIPBOARD,
                    "image/png",
                    GLib.Bytes.new(contents)
                );
                resolve();
            } catch (e) {
                reject(new ClipboardError(_("Could not copy the screenshot to the clipboard: %s").format(e.message)));
            }
        });
    });
}
