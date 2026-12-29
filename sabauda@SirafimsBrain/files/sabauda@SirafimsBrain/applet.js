// Sabauda - screenshot applet for Cinnamon.
// Base implementation: capture fullscreen/monitor/area, save to disk,
// copy to clipboard, desktop notification and delay, plus a native
// annotation editor. See ../../__doc.md.

const Applet = imports.ui.applet;
const AppletManager = imports.ui.appletManager;
const PopupMenu = imports.ui.popupMenu;
const Settings = imports.ui.settings;
const Gettext = imports.gettext;
const GLib = imports.gi.GLib;
const GdkPixbuf = imports.gi.GdkPixbuf;
const St = imports.gi.St;
const Clutter = imports.gi.Clutter;
const Atk = imports.gi.Atk;
const Main = imports.ui.main;
const Flashspot = imports.ui.flashspot;
const Tooltips = imports.ui.tooltips;

let _ = function(str) {
    return str;
};

// Loaded in main() after the applet directory is added to imports.searchPath.
let Capture = null;
let Clipboard = null;
let AreaSelectorModule = null;
let AreaSelectorClass = null;
let MonitorSelectorModule = null;
let MonitorSelectorClass = null;
let AnnotationEditorModule = null;
let AnnotationEditorClass = null;
let AnnotationEditorLoadError = "";
let CapabilitiesModule = null;
let CapabilitiesClass = null;
let Colors = null;

// Pre-capture countdown digits on the applet icon. The color comes from
// the countdown-color setting; this constant is only its fallback.
const COUNTDOWN_COLOR = "#ff0000";
const COUNTDOWN_MIN_FONT_SIZE = 8;
const FALLBACK_ICON_SIZE = 24;

class SabaudaApplet extends Applet.IconApplet {
    constructor(metadata, orientation, panel_height, instance_id) {
        super(orientation, panel_height, instance_id);

        const appletPath = AppletManager.appletMeta[metadata.uuid].path;
        this._appletPath = appletPath;
        this.set_applet_icon_path(GLib.build_filenamev([appletPath, "icon.png"]));
        this.set_applet_tooltip(_("Sabauda"));
        this.setAllowedLayout(Applet.AllowedLayout.BOTH);
        this._createCountdownLabel();

        this._settings = new Settings.AppletSettings(this, metadata.uuid, instance_id);
        this._settings.bind("save-directory", "saveDirectory");
        this._settings.bind("filename-pattern", "filenamePattern");
        // file-format uses the custom FileFormat.py settings widget, and
        // AppletSettings.bind() does not accept the custom type. Read it
        // with getValue() and follow changed::file-format instead.
        this.fileFormat = this._settings.getValue("file-format");
        this._settings.connect("changed::file-format", (settings, key, oldValue, newValue) => {
            this.fileFormat = newValue;
        });
        this._settings.bind("delay-seconds", "delaySeconds");
        this._settings.bind("countdown-color", "countdownColor");
        this._settings.bind("include-pointer", "includePointer");
        this._settings.bind("save-to-file", "saveToFile");
        this._settings.bind("copy-clipboard", "copyClipboard");
        this._settings.bind("notify", "notifyOnSave");
        this._settings.bind("flash", "flashOnCapture");
        this._settings.bind("original-size", "originalSize");
        this._settings.bind("annotate-after-capture", "annotateAfterCapture");
        this._settings.bind("annotation-color", "annotationColor");
        this._settings.bind("recent-colors", "recentColors");
        this._settings.bind("text-font", "textFont");
        this._settings.bind("text-size", "textSize");
        this._settings.bind("line-width", "lineWidth");
        this._settings.bind("panel-font", "panelFont");
        this._settings.bind("panel-font-size", "panelFontSize");
        this._settings.bind("panel-shadow", "panelShadow");
        this._settings.bind("panel-shadow-color", "panelShadowColor");
        this._settings.bind("panel-shadow-opacity", "panelShadowOpacity");
        this._settings.bind("panel-shadow-blur", "panelShadowBlur");
        this._settings.bind("panel-shadow-offset-x", "panelShadowOffsetX");
        this._settings.bind("panel-shadow-offset-y", "panelShadowOffsetY");

        // Tool switches enable or disable each tool on the annotation
        // toolbar. The pointer tool is always available.
        this._settings.bind("tool-rect", "toolRect");
        this._settings.bind("tool-ellipse", "toolEllipse");
        this._settings.bind("tool-arrow", "toolArrow");
        this._settings.bind("tool-line", "toolLine");
        this._settings.bind("tool-pen", "toolPen");
        this._settings.bind("tool-highlight", "toolHighlight");
        this._settings.bind("tool-text", "toolText");
        this._settings.bind("tool-blur-rect", "toolBlurRect");
        this._settings.bind("tool-blur-ellipse", "toolBlurEllipse");
        this._settings.bind("tool-blur-finger", "toolBlurFinger");
        this._settings.bind("tool-crop", "toolCrop");

        // Keybindings for each tool. The defaults use Super+Alt plus a letter
        // for every tool, so they do not collide with the default Cinnamon
        // shortcuts.
        this._toolBindings = [
            ["select", "key-select", "keySelect"],
            ["rect", "key-rect", "keyRect"],
            ["ellipse", "key-ellipse", "keyEllipse"],
            ["arrow", "key-arrow", "keyArrow"],
            ["line", "key-line", "keyLine"],
            ["pen", "key-pen", "keyPen"],
            ["highlight", "key-highlight", "keyHighlight"],
            ["text", "key-text", "keyText"],
            ["blur-rect", "key-blur-rect", "keyBlurRect"],
            ["blur-ellipse", "key-blur-ellipse", "keyBlurEllipse"],
            ["blur-finger", "key-blur-finger", "keyBlurFinger"],
            ["crop", "key-crop", "keyCrop"],
        ];
        for (const [tool, key, prop] of this._toolBindings) {
            this._settings.bind(key, prop, () => this._rebindHotkeys());
        }
        // Older versions used Super+Z for the pointer. Move that old default
        // to the new Super+Alt+Z combination once, keeping custom bindings.
        if (this.keySelect === "<Super>z" || this.keySelect === "Super+z"
            || this.keySelect === "<Mod4>z") {
            this.keySelect = "<Super><Alt>z";
        }
        this._rebindHotkeys();

        this._capturing = false;
        this._menuCloseTimeoutId = 0;
        this._delaySourceId = 0;
        this._delayReject = null;
        this._editor = null;
        this._temporaryScreenshotPath = null;
        this._lastScreenshotPath = null;

        this._backendAvailable = Capture.CinnamonScreenshotBackend.detect();
        if (this._backendAvailable) {
            global.log("Sabauda: using Cinnamon.Screenshot capture backend");
        } else {
            global.logError("Sabauda: Cinnamon.Screenshot backend is not available in this session");
        }

        // Optional features are probed, never assumed. A feature whose
        // dependency is missing is disabled and the reason is shown to the
        // user instead of failing later with an error.
        this._capabilities = new CapabilitiesClass();
        global.log("Sabauda: optional features:\n" + this._capabilities.summary());
        this._annotationReason = this._capabilities.reason("annotation-editor");
        if (AnnotationEditorLoadError) {
            this._annotationReason = AnnotationEditorLoadError;
        }
        this._annotationAvailable = this._capabilities.isAvailable("annotation-editor")
            && !AnnotationEditorLoadError;

        this.menu = new Applet.AppletPopupMenu(this, orientation);
        this._menuManager.addMenu(this.menu);
        // Both menus share this applet actor as their source actor and the
        // same PopupMenuManager. While one of them holds the modal grab, the
        // manager's enter-event/key-focus-in handler on the source actor calls
        // _changeMenu() for the other menu. Any pointer motion over the icon
        // (for example the jitter right after a right-click over RDP) then
        // closes the context menu and opens the capture menu instead, and
        // both menus compete for the modal grab, which can block Cinnamon.
        // Disconnecting only these two handlers on this applet's own manager
        // removes the hover-switch path without overriding any core method.
        // This workaround can be removed once Cinnamon's PopupMenuManager
        // ignores enter events from a menu that shares the active menu's
        // source actor (upstream linuxmint/cinnamon#14306, PR #14307).
        const manager = this._menuManager;
        if (manager) {
            try {
                const managerSignals = manager._signals;
                if (managerSignals && typeof managerSignals.disconnect === "function") {
                    managerSignals.disconnect("enter-event", this.actor);
                    managerSignals.disconnect("key-focus-in", this.actor);
                } else {
                    global.logError("Sabauda: menu manager signal store is missing; hover-switching guard inactive");
                }
            } catch (e) {
                global.logError("Sabauda: could not disconnect menu hover-switching handlers: " + e.message);
            }
        }
        this.menu.connect("open-state-changed", (menu, open) => {
            if (open) {
                // Mutual exclusion with the applet context menu: opening one
                // menu directly does not close the other one in
                // PopupMenuManager, so both could stay open over one grab.
                // The manager's own open-state handler runs before this one
                // (it was connected by addMenu() above), so the opening menu
                // is already active and closing the other one keeps the grab.
                if (this._applet_context_menu && this._applet_context_menu.isOpen) {
                    this._applet_context_menu.close(true);
                }
            }
        });
        if (this._applet_context_menu) {
            this._applet_context_menu.connect("open-state-changed", (menu, open) => {
                if (open && this.menu && this.menu.isOpen) {
                    this.menu.close(true);
                }
            });
        }
        this._buildMenu();
    }

    _isToolEnabled(tool) {
        if (tool === "select") {
            return true;
        }
        const props = {
            "rect": "toolRect",
            "ellipse": "toolEllipse",
            "arrow": "toolArrow",
            "line": "toolLine",
            "pen": "toolPen",
            "highlight": "toolHighlight",
            "text": "toolText",
            "blur-rect": "toolBlurRect",
            "blur-ellipse": "toolBlurEllipse",
            "blur-finger": "toolBlurFinger",
            "crop": "toolCrop",
        };
        const prop = props[tool];
        return prop ? this[prop] !== false : false;
    }

    _enabledToolsMap() {
        const map = {};
        for (const tool of ["rect", "ellipse", "arrow", "line", "pen", "highlight",
            "text", "blur-rect", "blur-ellipse", "blur-finger", "crop"]) {
            map[tool] = this._isToolEnabled(tool);
        }
        return map;
    }

    _hotkeyName(tool) {
        return "sabauda-tool-" + tool;
    }

    // Registers one Cinnamon hotkey per enabled tool. The pointer tool is
    // always registered; disabled tools release their combination.
    _rebindHotkeys() {
        if (!Main.keybindingManager) {
            return;
        }
        for (const [tool, key, prop] of this._toolBindings) {
            const name = this._hotkeyName(tool);
            const binding = String(this[prop] || "").trim();
            try {
                if (binding && this._isToolEnabled(tool)) {
                    Main.keybindingManager.addXletHotKey(this, name, binding,
                        () => this._onToolHotkey(tool));
                } else {
                    Main.keybindingManager.removeXletHotKey(this, name);
                }
            } catch (e) {
                global.logError("Sabauda: could not register the hotkey for " + tool + ": " + e.message);
            }
        }
    }

    _onToolHotkey(tool) {
        if (!this._isToolEnabled(tool)) {
            return;
        }
        if (this._editor && typeof this._editor.activateTool === "function") {
            this._editor.activateTool(tool);
            return;
        }
        if (this._capturing) {
            return;
        }
        if (!this._lastScreenshotPath) {
            global.log("Sabauda: tool hotkey ignored, there is no screenshot to annotate");
            return;
        }
        if (!this._annotationAvailable) {
            global.log("Sabauda: tool hotkey ignored, the annotation editor is not available");
            return;
        }
        this._annotateFile(this._lastScreenshotPath, true, tool);
    }

    // Icon-only clock button for one capture row: clicking the row label
    // captures immediately, clicking this button captures after the
    // configured delay. The button handles its own press events, so
    // clicking it does not activate the row underneath (same pattern as
    // the Gemmifera action buttons). The icon is a bundled symbolic SVG
    // (see icons/), recoloured by St.Icon with the theme foreground
    // colour; the localized label lives in the tooltip/accessible name.
    _createClockButton(mode) {
        const icon = new St.Icon({
            icon_name: "sabauda-delay",
            icon_type: St.IconType.SYMBOLIC,
            icon_size: 16,
        });
        const button = new St.Button({
            style_class: "sabauda-action-button",
            child: icon,
            reactive: true,
            can_focus: true,
            track_hover: true,
            accessible_role: Atk.Role.BUTTON,
        });
        button.set_accessible_name(_("Capture with delay"));
        button._tooltip = null;
        button._tooltipText = _("Capture with delay");
        // Create the tooltip on first hover: each Tooltips.Tooltip
        // creates a Gio.Settings instance.
        button.connect("notify::hover", () => {
            if (!button._tooltip) {
                button._tooltip = new Tooltips.Tooltip(button, button._tooltipText);
            }
        });
        button.connect("clicked", () => this._onCaptureItem(mode, true));
        return button;
    }

    _buildMenu() {
        const items = [
            [ _("Full screen"), "fullscreen" ],
            [ _("Select monitor"), "monitor" ],
            [ _("Select area"), "area" ],
        ];
        this._captureMenuItems = {};
        for (const [label, mode] of items) {
            const item = new PopupMenu.PopupBaseMenuItem();
            // span: 1 (not -1): a child with span -1 takes all remaining
            // width, so the clock button must come after it as the last
            // child with span -1.
            const labelActor = new St.Label({
                text: label,
                x_expand: true,
                y_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            item.addActor(labelActor, { span: 1 });
            const actions = new St.BoxLayout({ style_class: "sabauda-actions" });
            const clockButton = this._createClockButton(mode);
            actions.add_actor(clockButton);
            const actionsBin = new St.Bin({ x_align: St.Align.END, child: actions });
            item.addActor(actionsBin, { span: -1, expand: true, align: St.Align.END });
            item.connect("activate", () => this._onCaptureItem(mode, false));
            this.menu.addMenuItem(item);
            this._captureMenuItems[mode] = { item, label: labelActor, clockButton };
        }

        this._annotateItem = new PopupMenu.PopupMenuItem(_("Annotate the last screenshot"));
        this._annotateItem.connect("activate", () => this._onAnnotateItem());
        this.menu.addMenuItem(this._annotateItem);
        this._updateAnnotateItem();
    }

    _updateAnnotateItem() {
        if (!this._annotateItem) {
            return;
        }
        if (!this._annotationAvailable) {
            // The dependency is missing: disable the entry and say why.
            this._annotateItem.setSensitive(false);
            this._annotateItem.setLabel(_("Annotation unavailable: %s").format(this._annotationReason));
            this._annotateItem.label.set_style("font-style: italic;");
            return;
        }
        this._annotateItem.setSensitive(true);
        this._annotateItem.setLabel(_("Annotate the last screenshot"));
        this._annotateItem.label.set_style("font-style: normal;");
    }

    _onCaptureItem(mode, withDelay = false) {
        if (this._capturing || this._menuCloseTimeoutId) {
            return;
        }
        // Let the menu close first so it does not show up in the screenshot.
        this.menu.close();
        this._menuCloseTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
            this._menuCloseTimeoutId = 0;
            this._capture(mode, withDelay);
            return GLib.SOURCE_REMOVE;
        });
    }

    _defaultSaveDirectory() {
        // Use the user's XDG Pictures folder, which is localized on non-English
        // desktops (for example Изображения on Russian Linux Mint).
        try {
            const pictures = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_PICTURES);
            if (pictures) {
                return GLib.build_filenamev([pictures, "Screenshots"]);
            }
        } catch (e) {
            global.logError("Sabauda: could not resolve the Pictures directory: " + e.message);
        }
        return "~/Pictures/Screenshots";
    }

    _resolveSaveDirectory() {
        const configured = (this.saveDirectory || "").trim();
        let dir = configured;
        if (!dir || dir === "~/Pictures/Screenshots") {
            dir = this._defaultSaveDirectory();
        }
        if (dir === "~") {
            dir = GLib.get_home_dir();
        } else if (dir.startsWith("~/")) {
            dir = GLib.get_home_dir() + dir.slice(1);
        }
        return dir;
    }

    _outputFormat() {
        const value = String(this.fileFormat || "png").toLowerCase();
        return ["png", "jpeg", "webp", "bmp", "tiff"].indexOf(value) !== -1 ? value : "png";
    }

    _formatExtension(format) {
        switch (format) {
        case "jpeg": return "jpg";
        case "webp": return "webp";
        case "bmp": return "bmp";
        case "tiff": return "tiff";
        default: return "png";
        }
    }

    _buildOutputFileName(format) {
        const pattern = (this.filenamePattern || "").trim() || "Sabauda_%Y-%m-%d_%H-%M-%S";
        let base = GLib.DateTime.new_now_local().format(pattern);
        base = base.replace(/\//g, "_").replace(/^\.+/, "");
        base = base.replace(/\.(png|jpe?g|webp|bmp|tiff?)$/i, "");
        if (!base) {
            base = "Sabauda";
        }
        return base + "." + this._formatExtension(format);
    }

    _buildOutputPath(format = this._outputFormat()) {
        const dir = this._resolveSaveDirectory();
        if (GLib.mkdir_with_parents(dir, 0o755) !== 0) {
            throw new Capture.CaptureError(_("Could not create the screenshot directory %s.").format(dir));
        }

        const base = this._buildOutputFileName(format);
        const extension = "." + this._formatExtension(format);
        const stem = base.slice(0, -extension.length);
        let path = GLib.build_filenamev([dir, base]);
        let counter = 1;
        while (GLib.file_test(path, GLib.FileTest.EXISTS)) {
            path = GLib.build_filenamev([dir, stem + "_" + counter + extension]);
            counter++;
        }
        return path;
    }

    // Converts a PNG capture to another format with GdkPixbuf, which is
    // already part of Cinnamon. The target file is written directly: it is
    // a new capture file, never an existing screenshot.
    _convertImage(sourcePath, targetPath, format) {
        const pixbuf = GdkPixbuf.Pixbuf.new_from_file(sourcePath);
        const keys = [];
        const values = [];
        if (format === "jpeg" || format === "webp") {
            keys.push("quality");
            values.push("95");
        }
        try {
            pixbuf.savev(targetPath, format, keys, values);
        } catch (e) {
            try {
                GLib.unlink(targetPath);
            } catch (ignored) {
                // Nothing to clean up.
            }
            throw new Capture.CaptureError(_("Failed to save the screenshot to %s.").format(targetPath) + " (" + e.message + ")");
        }
    }

    _iconSizeForCountdown() {
        const size = this._applet_icon && this._applet_icon.get_icon_size ?
            this._applet_icon.get_icon_size() : 0;
        return size > 0 ? size : FALLBACK_ICON_SIZE;
    }

    // Layered over the applet icon (same pattern as the Gemmifera badges):
    // a non-reactive label in a fixed-layout stack, so panel clicks still
    // toggle the menu. Hidden except during the pre-capture delay, where
    // it shows the remaining seconds as large red digits.
    _createCountdownLabel() {
        const iconSize = this._iconSizeForCountdown();
        this._countdownStack = new St.Widget({
            layout_manager: new Clutter.FixedLayout(),
        });
        this._countdownStack.set_size(iconSize, iconSize);
        this._countdownLabel = new St.Label({ text: "", reactive: false });
        const wrap = new St.Bin({
            x_align: St.Align.MIDDLE,
            y_align: St.Align.MIDDLE,
        });
        wrap.set_fill(false, false);
        this._applet_icon_box.set_child(wrap);
        wrap.set_child(this._countdownStack);
        this._applet_icon.set_position(0, 0);
        this._countdownStack.add_child(this._applet_icon);
        this._countdownStack.add_child(this._countdownLabel);
        this._countdownLabel.hide();
    }

    _showCountdown(seconds) {
        if (!this._countdownLabel || !this._countdownStack) {
            return;
        }
        const iconSize = this._iconSizeForCountdown();
        this._countdownStack.set_size(iconSize, iconSize);
        this._countdownLabel.set_text(String(seconds));
        this._countdownLabel.show();
        // The color chooser writes rgb()/rgba() (or hex here); anything
        // else falls back to the default red. Re-read on every tick, so a
        // settings change applies to a countdown already running.
        const configured = String(this.countdownColor || "").trim();
        const color = /^#[0-9a-fA-F]{6}$/.test(configured) ||
            /^rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+(\s*,\s*[\d.]+)?\s*\)$/.test(configured) ?
            configured : COUNTDOWN_COLOR;
        // Start near the icon height and shrink until the digits (two for
        // delays of 10 s and more) fit the icon box.
        let fontSize = Math.max(COUNTDOWN_MIN_FONT_SIZE, Math.round(iconSize * 0.9));
        let width = 0;
        let height = 0;
        for (;;) {
            this._countdownLabel.set_style(
                "color: " + color + ";" +
                " font-size: " + fontSize + "px;" +
                " font-weight: bold;" +
                " padding: 0px;" +
                " margin: 0px;");
            width = this._countdownLabel.get_preferred_width(-1)[1];
            height = this._countdownLabel.get_preferred_height(-1)[1];
            if (width <= iconSize || fontSize <= COUNTDOWN_MIN_FONT_SIZE) {
                break;
            }
            fontSize--;
        }
        this._countdownLabel.set_position(
            Math.max(0, Math.round((iconSize - width) / 2)),
            Math.max(0, Math.round((iconSize - height) / 2)));
    }

    _hideCountdown() {
        if (!this._countdownLabel) {
            return;
        }
        try {
            this._countdownLabel.hide();
        } catch (e) {
            global.logError("Sabauda: could not hide the countdown label: " + e.message);
        }
    }

    // Cancels a running delay: removes the timer, hides the digits and
    // settles the _waitForDelay promise as cancelled, so _capture unwinds
    // through its catch/finally instead of hanging on a removed source.
    _cancelDelay() {
        if (this._delaySourceId) {
            GLib.source_remove(this._delaySourceId);
            this._delaySourceId = 0;
        }
        this._hideCountdown();
        if (this._delayReject) {
            const reject = this._delayReject;
            this._delayReject = null;
            reject(new Capture.CaptureError("", true));
        }
    }

    _waitForDelay(seconds) {
        return new Promise((resolve, reject) => {
            if (seconds <= 0) {
                resolve();
                return;
            }
            let remaining = seconds;
            this._delayReject = reject;
            this._showCountdown(remaining);
            this._delaySourceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
                remaining--;
                if (remaining <= 0) {
                    this._delaySourceId = 0;
                    this._delayReject = null;
                    // Hide before resolving so the digits never land in a
                    // fullscreen capture that includes the panel.
                    this._hideCountdown();
                    resolve();
                    return GLib.SOURCE_REMOVE;
                }
                this._showCountdown(remaining);
                return GLib.SOURCE_CONTINUE;
            });
        });
    }

    // Annotation of the most recent capture. The capture itself never
    // depends on this feature: when the editor is unavailable the last
    // screenshot is simply left untouched.
    async _onAnnotateItem() {
        this.menu.close();
        if (!this._annotationAvailable) {
            const reason = this._annotationReason || this._capabilities.reason("annotation-editor");
            global.logError("Sabauda: annotation disabled: " + reason);
            if (this.notifyOnSave) {
                Main.notify(_("Annotation is not available"), reason);
            }
            return;
        }
        if (!this._lastScreenshotPath) {
            const message = _("There is no screenshot to annotate yet.");
            global.log("Sabauda: " + message);
            if (this.notifyOnSave) {
                Main.notify(_("Nothing to annotate"), message);
            }
            return;
        }
        await this._annotateFile(this._lastScreenshotPath);
    }

    // Opens the annotation editor on path. With persist=true the annotated
    // image replaces the file and the user is told that it was saved. With
    // persist=false the editor works on a temporary file: the result is only
    // copied to the clipboard and never written to the save directory.
    async _annotateFile(path, persist = true, initialTool = "select") {
        let editor = null;
        try {
            const recent = (this.recentColors || "").split(",")
                .map((value) => value.trim())
                .filter((value) => value.length > 0);
            editor = new AnnotationEditorClass({
                path: path,
                appletPath: this._appletPath,
                color: Colors.parseColor(this.annotationColor),
                recentColors: recent,
                onColorsChanged: (recentColors) => {
                    this.recentColors = recentColors.join(",");
                },
                enabledTools: this._enabledToolsMap(),
                initialTool: initialTool,
                actualSize: this.originalSize === true,
                defaultFormat: this._outputFormat(),
                saveDirectory: this._resolveSaveDirectory(),
                saveAsName: this._buildOutputFileName(this._outputFormat()),
                fontFamily: this.textFont || "",
                fontSize: parseInt(this.textSize, 10) || 32,
                onTextStyleChanged: (fontFamily, fontSize) => {
                    this.textFont = fontFamily;
                    this.textSize = fontSize;
                },
                lineWidth: parseInt(this.lineWidth, 10) || 4,
                onLineWidthChanged: (lineWidth) => {
                    global.log("Sabauda: saving line width " + lineWidth);
                    this.lineWidth = lineWidth;
                },
                panelFontFamily: this.panelFont || "",
                panelFontSize: parseInt(this.panelFontSize, 10) || 0,
                panelShadow: {
                    enabled: this.panelShadow !== false,
                    color: Colors.parseColor(this.panelShadowColor),
                    opacity: Math.max(0, Math.min(1,
                        (parseInt(this.panelShadowOpacity, 10) || 0) / 100)),
                    blur: Math.max(0, parseInt(this.panelShadowBlur, 10) || 0),
                    offsetX: parseInt(this.panelShadowOffsetX, 10) || 0,
                    offsetY: parseInt(this.panelShadowOffsetY, 10) || 0,
                },
            });
            this._editor = editor;
            const result = await editor.open();
            if (result && result.saved) {
                const resultPath = result.path || path;
                if (result.savedAs) {
                    this._lastScreenshotPath = resultPath;
                    global.log("Sabauda: annotated screenshot saved as " + resultPath);
                    if (this.notifyOnSave) {
                        Main.notify(_("Annotated screenshot saved"), resultPath);
                    }
                } else if (persist) {
                    global.log("Sabauda: annotated screenshot saved to " + path);
                    if (this.notifyOnSave) {
                        Main.notify(_("Annotated screenshot saved"), path);
                    }
                } else {
                    global.log("Sabauda: annotated screenshot is not saved to disk (save to file is disabled)");
                    if (this.notifyOnSave && !this.copyClipboard) {
                        Main.notify(_("Screenshot taken"), _("Save to file is disabled, so the image was not kept."));
                    }
                }
                if (this.copyClipboard) {
                    const clipboardError = await this._copyToClipboard(resultPath);
                    if (!clipboardError && !persist && !result.savedAs && this.notifyOnSave) {
                        Main.notify(_("Annotated screenshot copied to clipboard"));
                    }
                }
            } else {
                global.log("Sabauda: annotation cancelled, the original screenshot is kept");
            }
        } catch (e) {
            const message = this._errorMessage(e);
            global.logError("Sabauda: annotation failed: " + message);
            if (this.notifyOnSave) {
                Main.notify(_("Annotation failed"), message);
            }
        } finally {
            if (this._editor === editor) {
                this._editor = null;
            }
            editor = null;
        }
    }

    _errorMessage(e) {
        return e && e.message ? e.message : String(e);
    }

    // Copies path to the clipboard and returns an error message, or an empty
    // string on success. Logging stays here so callers only show the result.
    // The clipboard advertises image/png, so a capture saved in another
    // format is converted to a temporary PNG first.
    async _copyToClipboard(path) {
        let copyPath = path;
        let temporaryPath = null;
        if (!/\.png$/i.test(path)) {
            temporaryPath = GLib.build_filenamev([GLib.get_tmp_dir(),
                "sabauda-clipboard-" + GLib.DateTime.new_now_local().to_unix()
                + "-" + Math.floor(Math.random() * 1000000) + ".png"]);
            try {
                this._convertImage(path, temporaryPath, "png");
                copyPath = temporaryPath;
            } catch (e) {
                const message = this._errorMessage(e);
                global.logError("Sabauda: clipboard conversion failed: " + message);
                return message;
            }
        }
        try {
            await Clipboard.copyFile(copyPath);
            return "";
        } catch (e) {
            const message = this._errorMessage(e);
            global.logError("Sabauda: clipboard copy failed: " + message);
            return message;
        } finally {
            if (temporaryPath && GLib.file_test(temporaryPath, GLib.FileTest.EXISTS)) {
                try {
                    GLib.unlink(temporaryPath);
                } catch (e) {
                    global.logError("Sabauda: could not remove the temporary clipboard image: " + e.message);
                }
            }
        }
    }

    async _capture(mode, withDelay = false) {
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
            // Only the clock (delay) menu buttons wait here; clicking a
            // menu item itself always captures immediately.
            const delay = withDelay ? Math.max(0, parseInt(this.delaySeconds, 10) || 0) : 0;
            if (delay > 0) {
                global.log("Sabauda: waiting " + delay + " s before capture");
                await this._waitForDelay(delay);
            }

            // Select the area or monitor first: a cancelled selection must
            // not create the output directory or a temporary file.
            let rect = null;
            let captureMode = mode;
            if (mode === "area") {
                const selector = new AreaSelectorClass();
                rect = await selector.open();
                if (!rect) {
                    // Cancelled by the user: not an error.
                    global.log("Sabauda: area selection cancelled");
                    return;
                }
            } else if (mode === "monitor") {
                const selector = new MonitorSelectorClass();
                rect = await selector.open();
                if (!rect) {
                    // Cancelled by the user: not an error.
                    global.log("Sabauda: monitor selection cancelled");
                    return;
                }
                // A monitor is a stage rectangle: capture it with area mode.
                captureMode = "area";
            }

            // When saving is disabled the capture goes to a temporary file
            // and is removed after the clipboard copy and the annotation
            // editor have finished, so nothing lands in the save directory.
            const outputFormat = this._outputFormat();
            let targetPath = null;
            if (this.saveToFile === true) {
                targetPath = this._buildOutputPath(outputFormat);
            }
            // The Cinnamon screenshot service writes PNG. A non-PNG target
            // is captured to a temporary PNG first and converted afterwards.
            let temporaryPath = null;
            let captureFilename = targetPath;
            if (!captureFilename || (targetPath && outputFormat !== "png")) {
                temporaryPath = GLib.build_filenamev([GLib.get_tmp_dir(),
                    "sabauda-capture-" + GLib.DateTime.new_now_local().to_unix()
                    + "-" + Math.floor(Math.random() * 1000000) + ".png"]);
                captureFilename = temporaryPath;
            }
            // Remember the temporary file before the capture starts, so the
            // finally block removes it even when the capture fails.
            this._temporaryScreenshotPath = temporaryPath;
            const options = { filename: captureFilename };
            if (rect) {
                options.rect = rect;
            }

            const backend = new Capture.CinnamonScreenshotBackend({
                includeCursor: this.includePointer === true,
            });
            const result = await backend.capture(captureMode, options);
            if (targetPath) {
                if (outputFormat !== "png") {
                    try {
                        this._convertImage(result.path, targetPath, outputFormat);
                    } finally {
                        try {
                            GLib.unlink(temporaryPath);
                        } catch (e) {
                            global.logError("Sabauda: could not remove the temporary capture: " + e.message);
                        }
                        if (this._temporaryScreenshotPath === temporaryPath) {
                            this._temporaryScreenshotPath = null;
                        }
                    }
                    result.path = targetPath;
                }
                this._lastScreenshotPath = result.path;
                global.log("Sabauda: screenshot saved to " + result.path);
            } else {
                global.log("Sabauda: screenshot captured to temporary file " + result.path);
            }

            if (this.flashOnCapture && result.area) {
                const flashspot = new Flashspot.Flashspot(result.area);
                flashspot.fire();
            }

            if (this.copyClipboard) {
                const clipboardError = await this._copyToClipboard(result.path);
                if (!clipboardError) {
                    global.log("Sabauda: screenshot copied to clipboard");
                    if (!targetPath && this.notifyOnSave) {
                        Main.notify(_("Screenshot copied to clipboard"));
                    }
                } else if (this.notifyOnSave) {
                    Main.notify(_("Screenshot saved, but the clipboard copy failed"), clipboardError);
                }
            }

            if (this.notifyOnSave) {
                if (targetPath) {
                    Main.notify(_("Screenshot saved"), result.path);
                } else if (!this.copyClipboard) {
                    Main.notify(_("Screenshot taken"), _("Save to file is disabled, so the image was not kept."));
                }
            }

            // The annotation editor opens only after the screenshot is
            // safely on disk, so cancelling it never loses the capture.
            if (this.annotateAfterCapture === true) {
                if (this._annotationAvailable) {
                    await this._annotateFile(result.path, targetPath !== null);
                } else if (this.notifyOnSave) {
                    Main.notify(_("Annotation is not available"), this._annotationReason);
                }
            }
        } catch (e) {
            if (e && e.cancelled) {
                global.log("Sabauda: capture cancelled");
            } else {
                const message = this._errorMessage(e);
                global.logError("Sabauda: capture failed: " + message);
                if (this.notifyOnSave) {
                    Main.notify(_("Screenshot failed"), message);
                }
            }
        } finally {
            this._capturing = false;
            this._hideCountdown();
            if (this._temporaryScreenshotPath) {
                try {
                    GLib.unlink(this._temporaryScreenshotPath);
                } catch (e) {
                    global.logError("Sabauda: could not remove the temporary screenshot: " + e.message);
                }
                this._temporaryScreenshotPath = null;
            }
        }
    }

    on_applet_clicked() {
        this.menu.toggle();
    }

    on_applet_removed_from_panel() {
        if (this._menuCloseTimeoutId) {
            GLib.source_remove(this._menuCloseTimeoutId);
            this._menuCloseTimeoutId = 0;
        }
        this._cancelDelay();
        if (this._editor) {
            this._editor.close();
            this._editor = null;
        }
        if (Main.keybindingManager) {
            for (const [tool] of this._toolBindings) {
                try {
                    Main.keybindingManager.removeXletHotKey(this, this._hotkeyName(tool));
                } catch (e) {
                    global.logError("Sabauda: could not remove the hotkey for " + tool + ": " + e.message);
                }
            }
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
    Colors = imports.lib.colors;
    Capture = imports.lib.capture;
    Clipboard = imports.lib.clipboard;
    AreaSelectorModule = imports.lib.areaSelector;
    AreaSelectorClass = AreaSelectorModule.AreaSelector;
    MonitorSelectorModule = imports.lib.monitorSelector;
    MonitorSelectorClass = MonitorSelectorModule.MonitorSelector;
    CapabilitiesModule = imports.lib.capabilities;
    CapabilitiesClass = CapabilitiesModule.Capabilities;
    CapabilitiesModule.setGettext(_);

    // The editor uses optional Cairo/Pango typelibs. Keep its import guarded
    // so a missing typelib cannot prevent the core screenshot applet loading.
    try {
        AnnotationEditorModule = imports.lib.annotationEditor;
        AnnotationEditorClass = AnnotationEditorModule.AnnotationEditor;
        AnnotationEditorModule.setGettext(_);
    } catch (e) {
        AnnotationEditorModule = null;
        AnnotationEditorClass = null;
        AnnotationEditorLoadError = _("The annotation editor could not load its Cairo/Pango dependencies: %s")
            .format(e && e.message ? e.message : String(e));
        global.logError("Sabauda: " + AnnotationEditorLoadError);
    }

    Capture.setGettext(_);
    Clipboard.setGettext(_);
    AreaSelectorModule.setGettext(_);
    MonitorSelectorModule.setGettext(_);

    return new SabaudaApplet(metadata, orientation, panel_height, instance_id);
}
