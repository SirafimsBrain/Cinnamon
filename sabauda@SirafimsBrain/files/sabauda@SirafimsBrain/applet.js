// Sabauda - screenshot applet for Cinnamon.
// Base implementation: Cinnamon.Screenshot backend for fullscreen, window
// and area capture. See ../../__doc.md for the architecture and plan.

const Applet = imports.ui.applet;
const AppletManager = imports.ui.appletManager;
const PopupMenu = imports.ui.popupMenu;
const Settings = imports.ui.settings;
const Gettext = imports.gettext;
const GLib = imports.gi.GLib;

let _ = function(str) {
    return str;
};

// Loaded in main() after the applet directory is added to imports.searchPath.
let Capture = null;
let AreaSelectorClass = null;

class SabaudaApplet extends Applet.IconApplet {
    constructor(metadata, orientation, panel_height, instance_id) {
        super(orientation, panel_height, instance_id);

        this.set_applet_icon_name("camera-photo");
        this.set_applet_tooltip(_("Sabauda"));
        this.setAllowedLayout(Applet.AllowedLayout.BOTH);

        this._settings = new Settings.AppletSettings(this, metadata.uuid, instance_id);
        this._capturing = false;

        this._backend = new Capture.CinnamonScreenshotBackend({
            includeCursor: false,
            includeFrame: true,
        });
        this._backendAvailable = Capture.CinnamonScreenshotBackend.detect();
        if (this._backendAvailable) {
            global.log("Sabauda: using Cinnamon.Screenshot capture backend");
        } else {
            global.logError("Sabauda: Cinnamon.Screenshot backend is not available in this session");
        }

        this._menuManager = new PopupMenu.PopupMenuManager(this);
        this._menu = new PopupMenu.AppletMenu(this, orientation);
        this._menuManager.addMenu(this._menu);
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
            this._menu.addMenuItem(item);
        }
    }

    _onCaptureItem(mode) {
        // Let the menu close first so it does not show up in the screenshot.
        this._menu.close();
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
            this._capture(mode);
            return GLib.SOURCE_REMOVE;
        });
    }

    _buildOutputPath() {
        const configured = (this._settings.getValue("save-directory") || "").trim();
        let dir = configured || "~/Pictures/Screenshots";
        if (dir === "~") {
            dir = GLib.get_home_dir();
        } else if (dir.startsWith("~/")) {
            dir = GLib.get_home_dir() + dir.slice(1);
        }

        if (GLib.mkdir_with_parents(dir, 0o755) !== 0) {
            throw new Capture.CaptureError(_("Could not create the screenshot directory %s.").format(dir));
        }

        const stamp = GLib.DateTime.new_now_local().format("%Y-%m-%d_%H-%M-%S");
        const base = "Sabauda_" + stamp;
        let path = GLib.build_filenamev([dir, base + ".png"]);
        let counter = 1;
        while (GLib.file_test(path, GLib.FileTest.EXISTS)) {
            path = GLib.build_filenamev([dir, base + "_" + counter + ".png"]);
            counter++;
        }
        return path;
    }

    async _capture(mode) {
        if (this._capturing) {
            return;
        }
        if (!this._backendAvailable) {
            global.logError("Sabauda: cannot capture, Cinnamon.Screenshot backend is unavailable");
            return;
        }

        this._capturing = true;
        try {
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

            const result = await this._backend.capture(mode, options);
            global.log("Sabauda: screenshot saved to " + result.path);
        } catch (e) {
            if (e && e.cancelled) {
                global.log("Sabauda: capture cancelled");
            } else {
                global.logError("Sabauda: capture failed: " + (e && e.message ? e.message : e));
            }
        } finally {
            this._capturing = false;
        }
    }

    on_applet_clicked() {
        this._menu.toggle();
    }

    on_applet_removed() {
        this._menuManager.removeMenu(this._menu);
        this._menu.destroy();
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
    AreaSelectorClass = imports.lib.areaSelector.AreaSelector;
    Capture.setGettext(_);
    AreaSelectorClass.setGettext(_);

    return new SabaudaApplet(metadata, orientation, panel_height, instance_id);
}
