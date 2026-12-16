// Sabauda - screenshot applet for Cinnamon.
// Base implementation: capture fullscreen/window/area, save to disk,
// copy to clipboard, desktop notification and delay. See ../../__doc.md.

const Applet = imports.ui.applet;
const AppletManager = imports.ui.appletManager;
const PopupMenu = imports.ui.popupMenu;
const Settings = imports.ui.settings;
const Gettext = imports.gettext;
const GLib = imports.gi.GLib;
const Main = imports.ui.main;
const Flashspot = imports.ui.flashspot;

let _ = function(str) {
    return str;
};

// Loaded in main() after the applet directory is added to imports.searchPath.
let Capture = null;
let Clipboard = null;
let AreaSelectorModule = null;
let AreaSelectorClass = null;

class SabaudaApplet extends Applet.IconApplet {
    constructor(metadata, orientation, panel_height, instance_id) {
        super(orientation, panel_height, instance_id);

        const appletPath = AppletManager.appletMeta[metadata.uuid].path;
        this.set_applet_icon_path(GLib.build_filenamev([appletPath, "icon.png"]));
        this.set_applet_tooltip(_("Sabauda"));
        this.setAllowedLayout(Applet.AllowedLayout.BOTH);

        this._settings = new Settings.AppletSettings(this, metadata.uuid, instance_id);
        this._settings.bind("save-directory", "saveDirectory");
        this._settings.bind("filename-pattern", "filenamePattern");
        this._settings.bind("delay-seconds", "delaySeconds");
        this._settings.bind("include-pointer", "includePointer");
        this._settings.bind("include-frame", "includeFrame");
        this._settings.bind("copy-clipboard", "copyClipboard");
        this._settings.bind("notify", "notifyOnSave");
        this._settings.bind("flash", "flashOnCapture");

        this._capturing = false;
        this._delaySourceId = 0;

        this._backendAvailable = Capture.CinnamonScreenshotBackend.detect();
        if (this._backendAvailable) {
            global.log("Sabauda: using Cinnamon.Screenshot capture backend");
        } else {
            global.logError("Sabauda: Cinnamon.Screenshot backend is not available in this session");
        }

        this.menu = new Applet.AppletPopupMenu(this, orientation);
        this._menuManager.addMenu(this.menu);
        this._buildMenu();
    }

    _buildMenu() {
        const items = [
            [ _("Full screen"), "fullscreen" ],
            [ _("Window"), "window" ],
            [ _("Select area"), "area" ],
        ];
        for (const [label, mode] of items) {
            const item = new PopupMenu.PopupMenuItem(label);
            item.connect("activate", () => this._onCaptureItem(mode));
            this.menu.addMenuItem(item);
        }
    }

    _onCaptureItem(mode) {
        // Let the menu close first so it does not show up in the screenshot.
        this.menu.close();
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
            this._capture(mode);
            return GLib.SOURCE_REMOVE;
        });
    }

    _buildOutputPath() {
        const configured = (this.saveDirectory || "").trim();
        let dir = configured || "~/Pictures/Screenshots";
        if (dir === "~") {
            dir = GLib.get_home_dir();
        } else if (dir.startsWith("~/")) {
            dir = GLib.get_home_dir() + dir.slice(1);
        }

        if (GLib.mkdir_with_parents(dir, 0o755) !== 0) {
            throw new Capture.CaptureError(_("Could not create the screenshot directory %s.").format(dir));
        }

        const pattern = (this.filenamePattern || "").trim() || "Sabauda_%Y-%m-%d_%H-%M-%S";
        let base = GLib.DateTime.new_now_local().format(pattern);
        base = base.replace(/\//g, "_").replace(/^\.+/, "");
        if (!base || base === ".png") {
            base = "Sabauda";
        }
        if (!base.toLowerCase().endsWith(".png")) {
            base += ".png";
        }
        let path = GLib.build_filenamev([dir, base]);
        let stem = base.slice(0, -4);
        let counter = 1;
        while (GLib.file_test(path, GLib.FileTest.EXISTS)) {
            path = GLib.build_filenamev([dir, stem + "_" + counter + ".png"]);
            counter++;
        }
        return path;
    }

    _waitForDelay(seconds) {
        return new Promise((resolve) => {
            this._delaySourceId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
                this._delaySourceId = 0;
                resolve();
                return GLib.SOURCE_REMOVE;
            });
        });
    }

    async _capture(mode) {
        if (this._capturing) {
            return;
        }
        if (!this._backendAvailable) {
            const message = _("The Cinnamon screenshot service is not available.");
            global.logError("Sabauda: cannot capture, " + message);
            if (this.notifyOnSave) {
                Main.notify(_("Screenshot failed"), message);
            }
            return;
        }

        this._capturing = true;
        try {
            const delay = Math.max(0, parseInt(this.delaySeconds, 10) || 0);
            if (delay > 0) {
                global.log("Sabauda: waiting " + delay + " s before capture");
                await this._waitForDelay(delay);
            }

            const options = { filename: this._buildOutputPath() };

            if (mode === "area") {
                const selector = new AreaSelectorClass();
                const rect = await selector.open();
                if (!rect) {
                    // Cancelled by the user: not an error.
                    global.log("Sabauda: area selection cancelled");
                    return;
                }
                options.rect = rect;
            }

            const backend = new Capture.CinnamonScreenshotBackend({
                includeCursor: this.includePointer === true,
                includeFrame: this.includeFrame !== false,
            });
            const result = await backend.capture(mode, options);
            global.log("Sabauda: screenshot saved to " + result.path);

            if (this.flashOnCapture && result.area) {
                const flashspot = new Flashspot.Flashspot(result.area);
                flashspot.fire();
            }

            if (this.copyClipboard) {
                try {
                    await Clipboard.copyFile(result.path);
                    global.log("Sabauda: screenshot copied to clipboard");
                } catch (clipboardError) {
                    global.logError("Sabauda: clipboard copy failed: " +
                        (clipboardError && clipboardError.message ? clipboardError.message : clipboardError));
                    if (this.notifyOnSave) {
                        Main.notify(_("Screenshot saved, but the clipboard copy failed"),
                            clipboardError && clipboardError.message ? clipboardError.message : "");
                    }
                }
            }

            if (this.notifyOnSave) {
                Main.notify(_("Screenshot saved"), result.path);
            }
        } catch (e) {
            if (e && e.cancelled) {
                global.log("Sabauda: capture cancelled");
            } else {
                const message = e && e.message ? e.message : String(e);
                global.logError("Sabauda: capture failed: " + message);
                if (this.notifyOnSave) {
                    Main.notify(_("Screenshot failed"), message);
                }
            }
        } finally {
            this._capturing = false;
        }
    }

    on_applet_clicked() {
        this.menu.toggle();
    }

    on_applet_removed_from_panel() {
        if (this._delaySourceId) {
            GLib.source_remove(this._delaySourceId);
            this._delaySourceId = 0;
        }
        this._settings.finalize();
    }
}

function main(metadata, orientation, panel_height, instance_id) {
    const uuid = metadata.uuid;
    Gettext.bindtextdomain(uuid, GLib.get_home_dir() + "/.local/share/locale");
    _ = function(str) {
        return Gettext.dgettext(uuid, str);
    };

    const appletPath = AppletManager.appletMeta[uuid].path;
    if (imports.searchPath.indexOf(appletPath) === -1) {
        imports.searchPath.unshift(appletPath);
    }
    Capture = imports.lib.capture;
    Clipboard = imports.lib.clipboard;
    AreaSelectorModule = imports.lib.areaSelector;
    AreaSelectorClass = AreaSelectorModule.AreaSelector;
    Capture.setGettext(_);
    Clipboard.setGettext(_);
    AreaSelectorModule.setGettext(_);

    return new SabaudaApplet(metadata, orientation, panel_height, instance_id);
}
