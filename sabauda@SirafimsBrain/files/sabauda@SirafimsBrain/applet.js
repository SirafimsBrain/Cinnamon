// Sabauda - screenshot applet for Cinnamon.
// Base implementation: capture fullscreen/window/area, save to disk,
// copy to clipboard, desktop notification and delay, plus a native
// annotation editor. See ../../__doc.md.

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
let AnnotationEditorModule = null;
let AnnotationEditorClass = null;
let AnnotationEditorLoadError = "";
let CapabilitiesModule = null;
let CapabilitiesClass = null;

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
        this._settings.bind("save-to-file", "saveToFile");
        this._settings.bind("copy-clipboard", "copyClipboard");
        this._settings.bind("notify", "notifyOnSave");
        this._settings.bind("flash", "flashOnCapture");
        this._settings.bind("annotate-after-capture", "annotateAfterCapture");
        this._settings.bind("annotation-color", "annotationColor");
        this._settings.bind("recent-colors", "recentColors");
        this._settings.bind("text-font", "textFont");
        this._settings.bind("text-size", "textSize");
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
        this._delaySourceId = 0;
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
        };
        const prop = props[tool];
        return prop ? this[prop] !== false : false;
    }

    _enabledToolsMap() {
        const map = {};
        for (const tool of ["rect", "ellipse", "arrow", "line", "pen", "highlight",
            "text", "blur-rect", "blur-ellipse", "blur-finger"]) {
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

    _onCaptureItem(mode) {
        // Let the menu close first so it does not show up in the screenshot.
        this.menu.close();
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
            this._capture(mode);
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

    _buildOutputPath() {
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
                color: this._parseColor(this.annotationColor),
                recentColors: recent,
                onColorsChanged: (recentColors) => {
                    this.recentColors = recentColors.join(",");
                },
                enabledTools: this._enabledToolsMap(),
                initialTool: initialTool,
                fontFamily: this.textFont || "",
                fontSize: parseInt(this.textSize, 10) || 32,
                onTextStyleChanged: (fontFamily, fontSize) => {
                    this.textFont = fontFamily;
                    this.textSize = fontSize;
                },
                panelFontFamily: this.panelFont || "",
                panelFontSize: parseInt(this.panelFontSize, 10) || 0,
                panelShadow: {
                    enabled: this.panelShadow !== false,
                    color: this._parseColor(this.panelShadowColor),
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
                if (persist) {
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
                    try {
                        await Clipboard.copyFile(path);
                        if (!persist && this.notifyOnSave) {
                            Main.notify(_("Annotated screenshot copied to clipboard"));
                        }
                    } catch (clipboardError) {
                        global.logError("Sabauda: clipboard copy failed: " +
                            (clipboardError && clipboardError.message ? clipboardError.message : clipboardError));
                    }
                }
            } else {
                global.log("Sabauda: annotation cancelled, the original screenshot is kept");
            }
        } catch (e) {
            const message = e && e.message ? e.message : String(e);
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

    // Parses a color value into the RGBA list the editor uses. The settings
    // color chooser writes rgb()/rgba() strings, older values are hexadecimal
    // RGB. An invalid value falls back to the default red.
    _parseColor(value) {
        const fallback = [0.87, 0.17, 0.17, 1.0];
        const raw = String(value || "").trim();
        const rgbMatch = raw.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([0-9.]+))?\s*\)$/i);
        if (rgbMatch) {
            const channel = (text) => Math.max(0, Math.min(255, parseInt(text, 10))) / 255;
            let alpha = rgbMatch[4] !== undefined ? parseFloat(rgbMatch[4]) : 1.0;
            if (!isFinite(alpha)) {
                alpha = 1.0;
            }
            return [channel(rgbMatch[1]), channel(rgbMatch[2]), channel(rgbMatch[3]),
                Math.max(0, Math.min(1, alpha))];
        }
        const text = raw.replace(/^#/, "");
        let hex = text;
        if (/^[0-9a-fA-F]{3}$/.test(text)) {
            hex = text[0] + text[0] + text[1] + text[1] + text[2] + text[2];
        }
        if (!/^[0-9a-fA-F]{6}$/.test(hex)) {
            return fallback;
        }
        return [
            parseInt(hex.slice(0, 2), 16) / 255,
            parseInt(hex.slice(2, 4), 16) / 255,
            parseInt(hex.slice(4, 6), 16) / 255,
            1.0,
        ];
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

            // When saving is disabled the capture goes to a temporary file
            // and is removed after the clipboard copy and the annotation
            // editor have finished, so nothing lands in the save directory.
            let targetPath = null;
            if (this.saveToFile === true) {
                targetPath = this._buildOutputPath();
            }
            let temporaryPath = null;
            let captureFilename = targetPath;
            if (!captureFilename) {
                temporaryPath = GLib.build_filenamev([GLib.get_tmp_dir(),
                    "sabauda-capture-" + GLib.DateTime.new_now_local().to_unix()
                    + "-" + Math.floor(Math.random() * 1000000) + ".png"]);
                captureFilename = temporaryPath;
            }
            const options = { filename: captureFilename };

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
            this._temporaryScreenshotPath = temporaryPath;
            if (targetPath) {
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
                try {
                    await Clipboard.copyFile(result.path);
                    global.log("Sabauda: screenshot copied to clipboard");
                    if (!targetPath && this.notifyOnSave) {
                        Main.notify(_("Screenshot copied to clipboard"));
                    }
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
                const message = e && e.message ? e.message : String(e);
                global.logError("Sabauda: capture failed: " + message);
                if (this.notifyOnSave) {
                    Main.notify(_("Screenshot failed"), message);
                }
            }
        } finally {
            this._capturing = false;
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
        if (this._delaySourceId) {
            GLib.source_remove(this._delaySourceId);
            this._delaySourceId = 0;
        }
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
    Capture = imports.lib.capture;
    Clipboard = imports.lib.clipboard;
    AreaSelectorModule = imports.lib.areaSelector;
    AreaSelectorClass = AreaSelectorModule.AreaSelector;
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

    return new SabaudaApplet(metadata, orientation, panel_height, instance_id);
}
