// Sabauda - screenshot applet for Cinnamon.
// SCAFFOLD: panel presence + placeholder menu only. Capture backends
// are not implemented yet; see ../../__doc.md (Capture backends section).
const Applet = imports.ui.applet;
const PopupMenu = imports.ui.popupMenu;

class SabaudaApplet extends Applet.IconApplet {
    constructor(metadata, orientation, panel_height, instance_id) {
        super(orientation, panel_height, instance_id);

        this.set_applet_icon_name("camera-photo");
        this.set_applet_tooltip("Sabauda");
        this.setAllowedLayout(Applet.AllowedLayout.BOTH);

        this._menuManager = new PopupMenu.PopupMenuManager(this);
        this._menu = new PopupMenu.AppletMenu(this, orientation);
        this._menuManager.addMenu(this._menu);

        this._buildMenu();
        this._backend = null; // TODO(__doc.md §5): probe and cache backend in _init
    }

    _buildMenu() {
        // TODO: wire each item to lib/capture.js once implemented.
        const items = [
            ["Full screen", false],
            ["Window", false],
            ["Select area", false],
            ["Full screen after delay...", false],
        ];
        for (const [label, sensitive] of items) {
            const item = new PopupMenu.PopupMenuItem(_(label));
            item.setSensitive(sensitive);
            this._menu.addMenuItem(item);
        }
        this._menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const settingsItem = new PopupMenu.PopupMenuItem(_("Settings..."));
        settingsItem.connect("activate", () => {
            // Cinnamon opens xlet settings from the applet context menu;
            // this entry is kept for parity with the planned UI.
            global.log("Sabauda: settings are managed by Cinnamon xlet settings");
        });
        this._menu.addMenuItem(settingsItem);
    }

    on_applet_clicked() {
        this._menu.toggle();
    }

    on_applet_removed() {
        this._menuManager.removeMenu(this._menu);
        this._menu.destroy();
    }
}

function _(str) {
    return str; // TODO: bind gettext domain "sabauda@SirafimsBrain" (__doc.md §8.2)
}

function main(metadata, orientation, panel_height, instance_id) {
    return new SabaudaApplet(metadata, orientation, panel_height, instance_id);
}
