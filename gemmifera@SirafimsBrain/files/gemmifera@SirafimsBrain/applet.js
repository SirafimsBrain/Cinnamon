// Gemmifera - clipboard history applet for Cinnamon.
// Tracks clipboard changes through Meta.Selection, keeps a persistent
// text and image history, shows it in a left-click popup menu and restores
// a chosen entry. Counts of text and image entries are drawn over the
// panel icon. See ../../__doc.md for the technical description.

const Applet = imports.ui.applet;
const AppletManager = imports.ui.appletManager;
const PopupMenu = imports.ui.popupMenu;
const Settings = imports.ui.settings;
const Gettext = imports.gettext;
const GLib = imports.gi.GLib;
const St = imports.gi.St;
const Clutter = imports.gi.Clutter;
const Pango = imports.gi.Pango;
const Main = imports.ui.main;

let _ = function(str) {
    return str;
};

// Loaded in main() after the applet directory is added to imports.searchPath.
let HistoryStore = null;
let Clipboard = null;

const PREVIEW_HEIGHT = 100;
const PREVIEW_WIDTH = Math.round(PREVIEW_HEIGHT * 16 / 9);
const DEFAULT_THUMBNAIL_HEIGHT = 64;
const DEFAULT_HISTORY_SIZE = 10;
const MAX_HISTORY_SIZE = 100;
const DEFAULT_COUNT_COLOR = "#ffffff";
const DEFAULT_ICON_SIZE = 24;
const MIN_BADGE_FONT_SIZE = 8;

function _clampHistorySize(value) {
    const size = parseInt(value, 10);
    if (!(size > 0)) {
        return DEFAULT_HISTORY_SIZE;
    }
    return Math.min(MAX_HISTORY_SIZE, size);
}

function _cssColor(value, fallback) {
    const color = String(value || "").trim();
    if (/^#[0-9a-fA-F]{3,8}$/.test(color)) {
        return color;
    }
    if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(\s*,\s*(0|1|0?\.\d+))?\s*\)$/.test(color)) {
        return color;
    }
    return fallback;
}

class GemmiferaApplet extends Applet.IconApplet {
    constructor(metadata, orientation, panel_height, instance_id) {
        super(orientation, panel_height, instance_id);

        this._metadata = metadata;
        const appletPath = AppletManager.appletMeta[metadata.uuid].path;
        this.set_applet_icon_path(GLib.build_filenamev([appletPath, "icon.png"]));
        this.set_applet_tooltip(_("Clipboard history"));
        this.setAllowedLayout(Applet.AllowedLayout.BOTH);

        this._items = [];
        this._previewOwner = null;
        this._previewToken = 0;
        this._history = null;
        this._historyChangedBound = null;
        this._watcher = null;
        this._destroyed = false;
        this._menuDirty = false;
        this._toggleBusy = false;
        this._lastToggleAt = 0;

        this._createBadges();

        this.menu = new Applet.AppletPopupMenu(this, orientation);
        this._menuManager.addMenu(this.menu);
        this.menu.connect("open-state-changed", (menu, open) => {
            if (open) {
                if (this._menuDirty) {
                    this._rebuildMenu();
                }
            } else {
                this._hidePreview();
            }
        });
        this._buildMenuStructure();
        this._createPreview();

        this._settings = new Settings.AppletSettings(this, metadata.uuid, instance_id);
        this._settings.bind("thumbnail-height", "thumbnailHeight", () => this._onThumbnailHeightChanged());
        this._settings.bind("history-size", "historySize", () => this._onHistorySizeChanged());
        this._settings.bind("exclude-secrets", "excludeSecrets", () => this._onExcludeSecretsChanged());
        this._settings.bind("memory-only", "memoryOnly", () => this._onMemoryOnlyChanged());
        this._settings.bind("key-toggle", "keyToggle", () => this._bindHotkey());
        this._settings.bind("count-text-color", "countTextColor", () => this._updateBadges());
        this._settings.bind("count-image-color", "countImageColor", () => this._updateBadges());
        this._settings.connect("changed::clear-history", (settings, key, oldValue, newValue) => this._onClearHistoryRequested(newValue));
        this._bindHotkey();

        // The index is loaded asynchronously; _onHistoryChanged refreshes the
        // badges and marks an open menu dirty when loading finishes. The
        // History store is shared between applet objects in this process.
        this._historyChangedBound = () => this._onHistoryChanged();
        this._history = HistoryStore.acquireHistory(
            this._historySize(), this._historyChangedBound, this.memoryOnly === true);
        this._updateBadges();

        this._watcher = new Clipboard.ClipboardWatcher(
            (content) => this._onClipboardContent(content),
            { excludeSecrets: this.excludeSecrets !== false });
        if (!this._watcher.start()) {
            global.logError("Gemmifera: clipboard monitoring is not available in this session");
        } else {
            global.log("Gemmifera: clipboard monitoring started through Meta.Selection");
        }
    }

    _buildMenuStructure() {
        this._scrollBox = new St.ScrollView({
            x_fill: true,
            y_fill: false,
            y_align: St.Align.START,
            style_class: "vfade",
        });
        this._scrollBox.set_auto_scrolling(true);
        this._scrollBox.set_policy(St.PolicyType.NEVER, St.PolicyType.AUTOMATIC);
        this._itemsBox = new St.BoxLayout({ vertical: true });
        this._scrollBox.add_actor(this._itemsBox);
        this.menu.addActor(this._scrollBox);
    }

    _createBadges() {
        // The icon keeps its normal St.Icon size. Two labels are layered over
        // the square icon with a fixed layout: text count top-left, image
        // count top-right. The labels are not reactive, so clicks still open
        // the applet menu.
        const iconSize = this._iconSizeForBadges();
        this._iconStack = new St.Widget({
            layout_manager: new Clutter.FixedLayout(),
        });
        this._iconStack.set_size(iconSize, iconSize);
        this._textCountLabel = new St.Label({ text: "", reactive: false });
        this._imageCountLabel = new St.Label({ text: "", reactive: false });
        this._textCountLabel.set_position(0, 0);
        this._imageCountLabel.set_position(0, 0);
        this._iconWrap = new St.Bin({
            x_align: St.Align.MIDDLE,
            y_align: St.Align.MIDDLE,
        });
        this._iconWrap.set_fill(false, false);
        this._applet_icon_box.set_child(this._iconWrap);
        this._iconWrap.set_child(this._iconStack);
        this._applet_icon.set_position(0, 0);
        this._iconStack.add_child(this._applet_icon);
        this._iconStack.add_child(this._textCountLabel);
        this._iconStack.add_child(this._imageCountLabel);
        this._textCountLabel.hide();
        this._imageCountLabel.hide();
    }

    _iconSizeForBadges() {
        const size = this._applet_icon && this._applet_icon.get_icon_size ?
            this._applet_icon.get_icon_size() : 0;
        return size > 0 ? size : DEFAULT_ICON_SIZE;
    }

    _createPreview() {
        // Theme classes menu/popup-menu-content provide the active theme
        // background, text colour, border and shadow. Inline style keeps the
        // panel compact and independent of the theme's menu padding/min-width.
        this._preview = new St.Bin({
            style_class: "menu popup-menu-content gemmifera-preview",
            style: "padding: 4px; min-width: 0; border-radius: 8px;",
            reactive: false,
            visible: false,
        });
        this._previewImage = new St.Bin({
            width: PREVIEW_WIDTH,
            height: PREVIEW_HEIGHT,
            x_align: St.Align.MIDDLE,
            y_align: St.Align.MIDDLE,
        });
        this._preview.set_child(this._previewImage);
        Main.uiGroup.add_actor(this._preview);
        this._preview.hide();
    }

    _thumbnailHeight() {
        const height = parseInt(this.thumbnailHeight, 10);
        return height > 0 ? height : DEFAULT_THUMBNAIL_HEIGHT;
    }

    _historySize() {
        return _clampHistorySize(this.historySize);
    }

    _onThumbnailHeightChanged() {
        if (this.menu && this.menu.isOpen) {
            this._rebuildMenu();
        }
    }

    _onHistorySizeChanged() {
        if (this._history) {
            this._history.setLimit(this._historySize());
        }
    }

    _onExcludeSecretsChanged() {
        if (this._watcher) {
            this._watcher.setExcludeSecrets(this.excludeSecrets !== false);
        }
    }

    _onMemoryOnlyChanged() {
        if (this._history) {
            const memoryOnly = this.memoryOnly === true;
            if (this._history.setMemoryOnly(memoryOnly)) {
                global.log("Gemmifera: clipboard history is now " +
                    (memoryOnly ? "kept only in memory" : "stored on disk again"));
            }
        }
    }

    _onClearHistoryRequested(value) {
        // The custom settings button writes a positive timestamp. Zero is the
        // schema default and is ignored so "Reset to defaults" keeps history.
        if (!value || !this._history) {
            return;
        }
        this._history.clear();
        global.log("Gemmifera: clipboard history cleared from settings");
    }

    _onHistoryChanged() {
        if (this._destroyed) {
            return;
        }
        this._hidePreview();
        this._updateBadges();
        if (this.menu && this.menu.isOpen) {
            // Do not destroy menu items under the pointer or an active
            // keyboard grab; the open menu is rebuilt on its next open.
            this._menuDirty = true;
        }
    }

    _badgeStyle(colorValue, fontSize) {
        const color = _cssColor(colorValue, DEFAULT_COUNT_COLOR);
        return "color: " + color + ";" +
            " font-size: " + fontSize + "px;" +
            " font-weight: bold;" +
            " padding: 0px 1px;" +
            " margin: 0px;" +
            " border-radius: 3px;" +
            " background-color: rgba(0, 0, 0, 0.55);";
    }

    _updateBadges() {
        if (this._destroyed || !this._textCountLabel || !this._imageCountLabel) {
            return;
        }
        let textCount = 0;
        let imageCount = 0;
        if (this._history) {
            for (const entry of this._history.entries()) {
                if (entry.kind === "text") {
                    textCount++;
                } else {
                    imageCount++;
                }
            }
        }
        const showText = textCount > 0;
        const showImage = imageCount > 0;
        if (showText) {
            this._textCountLabel.set_text(String(textCount));
            this._textCountLabel.show();
        } else {
            this._textCountLabel.hide();
        }
        if (showImage) {
            this._imageCountLabel.set_text(String(imageCount));
            this._imageCountLabel.show();
        } else {
            this._imageCountLabel.hide();
        }
        if (!showText && !showImage) {
            return;
        }

        // Target half the icon height. When both counts side by side would
        // overlap on the current icon size, shrink until they fit.
        const iconSize = this._iconSizeForBadges();
        let fontSize = Math.max(MIN_BADGE_FONT_SIZE, Math.round(iconSize * 0.5));
        let textWidth = 0;
        let imageWidth = 0;
        for (;;) {
            this._textCountLabel.set_style(this._badgeStyle(this.countTextColor, fontSize));
            this._imageCountLabel.set_style(this._badgeStyle(this.countImageColor, fontSize));
            textWidth = showText ? this._textCountLabel.get_preferred_width(-1)[1] : 0;
            imageWidth = showImage ? this._imageCountLabel.get_preferred_width(-1)[1] : 0;
            if (textWidth + imageWidth <= iconSize || fontSize <= MIN_BADGE_FONT_SIZE) {
                break;
            }
            fontSize--;
        }
        this._textCountLabel.set_position(0, 0);
        this._imageCountLabel.set_position(Math.max(0, iconSize - imageWidth), 0);
    }

    _bindHotkey() {
        if (!Main.keybindingManager) {
            return;
        }
        try {
            Main.keybindingManager.removeXletHotKey(this, "gemmifera-toggle");
            const binding = String(this.keyToggle || "").trim();
            if (binding) {
                Main.keybindingManager.addXletHotKey(this, "gemmifera-toggle", binding, () => this._toggleMenu());
            }
        } catch (e) {
            global.logError("Gemmifera: could not register the hotkey: " + e.message);
        }
    }

    _toggleMenu() {
        // Serialize toggles. A left click and a right click landing within
        // a few hundred milliseconds toggle two different Cinnamon menus
        // (this history popup and the applet context menu) in the same
        // event dispatch; both menus compete for the pointer grab held by
        // PopupMenuManager, which can leave Cinnamon hung. The base class
        // closes the context menu before a left click reaches us, but the
        // hotkey path and a right click during our own open/close still
        // race. Ignore re-entrant and too-fast repeat toggles instead.
        const now = GLib.get_monotonic_time() / 1000;
        if (this._toggleBusy || now - this._lastToggleAt < 250) {
            return;
        }
        this._toggleBusy = true;
        this._lastToggleAt = now;
        try {
            if (this._applet_context_menu && this._applet_context_menu.isOpen) {
                this._applet_context_menu.close(true);
            }
            if (this.menu.isOpen) {
                this.menu.close(true);
            } else {
                this._menuDirty = false;
                this._rebuildMenu();
                this.menu.open(true);
            }
        } finally {
            this._toggleBusy = false;
        }
    }

    // Right-clicks arriving while our menu is still opening/closing are
    // swallowed for a short window instead of opening the applet context
    // menu on top of the history popup grab (see _toggleMenu). Every
    // other button event goes through the base class unchanged.
    _onButtonPressEvent(actor, event) {
        if (event.get_button() === 3 &&
            GLib.get_monotonic_time() / 1000 - this._lastToggleAt < 300) {
            return true;
        }
        return super._onButtonPressEvent(actor, event);
    }

    _onClipboardContent(content) {
        if (this._destroyed || !this._history) {
            return;
        }
        if (content.kind === "text") {
            this._history.addText(content.text, content.bytes);
        } else if (content.kind === "image") {
            this._history.addImage(content.mime, content.bytes);
        }
    }

    _rebuildMenu() {
        this._menuDirty = false;
        this._hidePreview();
        for (const item of this._items) {
            item.destroy();
        }
        this._items = [];

        const entries = this._history.entries();
        if (entries.length === 0) {
            const empty = new PopupMenu.PopupMenuItem(_("Clipboard history is empty"), { reactive: false });
            empty.actor.add_style_class_name("popup-inactive-menu-item");
            this._itemsBox.add_child(empty.actor);
            this._items.push(empty);
            if (this.excludeSecrets !== false) {
                const hint = new PopupMenu.PopupMenuItem(
                    _("Secrets marked by password managers are skipped"), { reactive: false });
                hint.actor.add_style_class_name("popup-inactive-menu-item");
                this._itemsBox.add_child(hint.actor);
                this._items.push(hint);
            }
            return;
        }

        // Keep the scrollable history within the monitor height.
        const monitor = Main.layoutManager.findMonitorForActor(this.actor);
        const maxHeight = Math.floor((monitor.height - 140) / global.ui_scale);
        this._scrollBox.style = "max-height: " + Math.max(120, maxHeight) + "px;";

        for (const entry of entries) {
            this._addEntryItem(entry);
        }
    }

    _addEntryItem(entry) {
        const item = new PopupMenu.PopupBaseMenuItem({ focusOnHover: true });
        item._destroyed = false;
        item.connect("destroy", () => {
            item._destroyed = true;
            if (this._previewOwner === item) {
                this._hidePreview();
            }
        });

        if (entry.kind === "text") {
            const label = new St.Label({
                text: entry.preview || "",
                style_class: "gemmifera-text",
                x_expand: true,
                y_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            label.set_style("max-width: 36em;");
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            item.addActor(label, { span: -1, expand: true });
            item.connect("active-changed", (menuItem, active) => {
                // Standard Cinnamon menu dot marks the active entry on the
                // left without becoming part of the stored clipboard text.
                menuItem.setShowDot(active);
                if (!active && this._previewOwner === menuItem) {
                    this._hidePreview();
                }
            });
        } else {
            const boxHeight = this._thumbnailHeight();
            const boxWidth = Math.round(boxHeight * 16 / 9);
            const thumbBin = new St.Bin({
                width: boxWidth,
                height: boxHeight,
                x_align: St.Align.MIDDLE,
                y_align: St.Align.MIDDLE,
            });
            item.addActor(thumbBin, { span: 0 });

            const label = new St.Label({
                text: _("Image %d x %d").format(entry.width, entry.height),
                y_align: Clutter.ActorAlign.CENTER,
            });
            item.addActor(label, { span: -1, expand: true });

            if (entry.previewPixbuf) {
                // Memory-only entry: no preview file exists, draw the
                // decoded preview pixbuf kept on the entry.
                const actor = this._actorFromPixbuf(entry.previewPixbuf, boxWidth, boxHeight);
                if (actor) {
                    thumbBin.set_child(actor);
                }
            } else if (entry.previewPath) {
                item._thumbHandle = St.TextureCache.get_default().load_image_from_file_async(
                    entry.previewPath, boxWidth, boxHeight,
                    (cache, handle, actor) => {
                        if (item._destroyed || handle !== item._thumbHandle) {
                            if (actor) {
                                actor.destroy();
                            }
                            return;
                        }
                        actor.x_align = Clutter.ActorAlign.CENTER;
                        actor.y_align = Clutter.ActorAlign.CENTER;
                        thumbBin.set_child(actor);
                    });
            }

            item.connect("active-changed", (menuItem, active) => {
                menuItem.setShowDot(active);
                if (active) {
                    this._showPreview(entry, menuItem);
                } else if (this._previewOwner === menuItem) {
                    this._hidePreview();
                }
            });
        }

        // Per-entry actions. The buttons handle their own press events, so
        // clicking one does not activate (restore) the item underneath.
        const pinButton = new St.Button({
            label: entry.pinned ? _("Unpin") : _("Pin"),
            style_class: "button",
        });
        pinButton.connect("clicked", () => {
            if (this._history && this._history.togglePinned(entry)) {
                this._rebuildMenu();
            }
        });
        item.addActor(pinButton, { span: 0 });

        const deleteButton = new St.Button({
            label: _("Delete"),
            style_class: "button",
        });
        deleteButton.connect("clicked", () => {
            if (this._history && this._history.removeEntry(entry)) {
                global.log("Gemmifera: clipboard entry deleted from the history menu");
            }
            this.menu.close(true);
        });
        item.addActor(deleteButton, { span: 0 });

        item.connect("activate", () => this._restoreEntry(entry));
        this._itemsBox.add_child(item.actor);
        this._items.push(item);
    }

    // Builds a fitted Clutter actor from a decoded preview pixbuf for
    // memory-only entries, which have no preview file for TextureCache.
    // The actor is sized to the fitted rectangle, so the image content
    // never stretches.
    _actorFromPixbuf(pixbuf, boxWidth, boxHeight) {
        if (!pixbuf) {
            return null;
        }
        const width = pixbuf.get_width();
        const height = pixbuf.get_height();
        if (!(width > 0) || !(height > 0)) {
            return null;
        }
        const scale = Math.min(boxWidth / width, boxHeight / height);
        const content = new Clutter.Image();
        content.set_bytes(pixbuf);
        return new Clutter.Actor({
            content: content,
            width: Math.max(1, Math.round(width * scale)),
            height: Math.max(1, Math.round(height * scale)),
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
    }

    _showPreview(entry, item) {
        if (!this.menu.isOpen) {
            return;
        }
        this._hidePreview();
        this._previewOwner = item;
        if (entry.previewPixbuf) {
            const actor = this._actorFromPixbuf(entry.previewPixbuf, PREVIEW_WIDTH, PREVIEW_HEIGHT);
            if (actor) {
                this._previewImage.set_child(actor);
                this._positionPreview(item);
                this._preview.show();
                this._preview.raise_top();
            }
            return;
        }
        if (!entry.previewPath) {
            return;
        }
        const token = ++this._previewToken;
        St.TextureCache.get_default().load_image_from_file_async(
            entry.previewPath, PREVIEW_WIDTH, PREVIEW_HEIGHT,
            (cache, handle, actor) => {
                if (token !== this._previewToken || item._destroyed || this._previewOwner !== item || !this.menu.isOpen) {
                    if (actor) {
                        actor.destroy();
                    }
                    return;
                }
                actor.x_align = Clutter.ActorAlign.CENTER;
                actor.y_align = Clutter.ActorAlign.CENTER;
                this._previewImage.set_child(actor);
                this._positionPreview(item);
                this._preview.show();
                this._preview.raise_top();
            });
    }

    _positionPreview(item) {
        const monitor = Main.layoutManager.findMonitorForActor(item.actor);
        const [itemX, itemY] = item.actor.get_transformed_position();
        const [itemWidth, itemHeight] = item.actor.get_transformed_size();
        const [, , previewWidth, previewHeight] = this._preview.get_preferred_size();

        let x = itemX + itemWidth + 8;
        let y = itemY + (itemHeight - previewHeight) / 2;
        if (x + previewWidth > monitor.x + monitor.width) {
            x = itemX - previewWidth - 8;
        }
        x = Math.max(monitor.x, Math.min(x, monitor.x + monitor.width - previewWidth));
        y = Math.max(monitor.y, Math.min(y, monitor.y + monitor.height - previewHeight));
        this._preview.set_position(Math.round(x), Math.round(y));
    }

    _hidePreview() {
        this._previewToken++;
        this._previewOwner = null;
        if (!this._preview || !this._previewImage) {
            return;
        }
        const child = this._previewImage.get_child();
        if (child) {
            this._previewImage.set_child(null);
            child.destroy();
        }
        this._preview.hide();
    }

    _restoreFailed(error) {
        if (error) {
            global.logError("Gemmifera: could not restore the clipboard entry: " + error.message);
        } else {
            global.logError("Gemmifera: clipboard entry is no longer available to restore");
        }
        Main.notify(_("Could not restore clipboard entry"));
    }

    _restoreEntry(entry) {
        this.menu.close(true);
        if (!this._history || !entry) {
            return;
        }
        // The entry may have been removed by rotation or a clear while
        // the menu was open (the menu is only marked dirty then). Check
        // again after every async read, before promoting or writing, so
        // a stale menu item cannot resurrect a deleted entry or write
        // bytes of a file that is already gone.
        if (!this._history.contains(entry)) {
            this._restoreFailed(null);
            return;
        }
        if (entry.kind === "text") {
            this._history.readText(entry, (text) => {
                if (this._destroyed || !this._history) {
                    return;
                }
                if (text === null || !this._history.contains(entry)) {
                    this._restoreFailed(null);
                    return;
                }
                this._history.promote(entry);
                Clipboard.writeText(text, this._watcher, (error) => {
                    if (error) {
                        this._restoreFailed(error);
                    } else {
                        Main.notify(_("Clipboard entry restored"));
                    }
                });
            });
            return;
        }
        this._history.readImageBytes(entry, (error, bytes) => {
            if (this._destroyed || !this._history) {
                return;
            }
            if (error || !bytes || !this._history.contains(entry)) {
                this._restoreFailed(error || null);
                return;
            }
            this._history.promote(entry);
            Clipboard.writeImageBytes(entry.mime, bytes, this._watcher, (writeError) => {
                if (writeError) {
                    this._restoreFailed(writeError);
                } else {
                    Main.notify(_("Clipboard entry restored"));
                }
            });
        });
    }

    _resizeIconStack(size) {
        if (!this._iconStack) {
            return;
        }
        const iconSize = size > 0 ? size : this._iconSizeForBadges();
        this._iconStack.set_size(iconSize, iconSize);
        if (this._applet_icon) {
            this._applet_icon.set_position(0, 0);
        }
        this._updateBadges();
    }

    on_panel_height_changed() {
        this._resizeIconStack(0);
    }

    on_panel_icon_size_changed(size) {
        this._resizeIconStack(size);
    }

    on_applet_clicked(event) {
        this._toggleMenu();
    }

    on_applet_removed_from_panel() {
        this._destroyed = true;
        if (this._watcher) {
            this._watcher.stop();
            this._watcher = null;
        }
        if (Main.keybindingManager) {
            try {
                Main.keybindingManager.removeXletHotKey(this, "gemmifera-toggle");
            } catch (e) {
                global.logError("Gemmifera: could not remove the hotkey: " + e.message);
            }
        }
        this._hidePreview();
        if (this._preview) {
            Main.uiGroup.remove_actor(this._preview);
            this._preview.destroy();
            this._preview = null;
            this._previewImage = null;
        }
        if (this._items) {
            for (const item of this._items) {
                if (!item._destroyed) {
                    item.destroy();
                }
            }
            this._items = [];
        }
        if (this.menu) {
            this.menu.destroy();
            this.menu = null;
        }
        // The history stays on disk between Cinnamon sessions. Releasing the
        // shared store flushes the pending index synchronously and cancels
        // queued work when the last applet object in the process is gone.
        if (this._history) {
            HistoryStore.releaseHistory(this._history, this._historyChangedBound);
            this._history = null;
            this._historyChangedBound = null;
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
    const libPath = GLib.build_filenamev([appletPath, "lib"]);
    if (imports.searchPath.indexOf(libPath) === -1) {
        imports.searchPath.unshift(libPath);
    }
    Clipboard = imports.gemmiferaClipboard;
    HistoryStore = imports.gemmiferaHistory;

    return new GemmiferaApplet(metadata, orientation, panel_height, instance_id);
}
