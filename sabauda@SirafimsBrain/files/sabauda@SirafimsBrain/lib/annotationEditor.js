// Annotation editor for Sabauda.
//
// A modal, full-screen overlay that shows the captured image and lets the
// user draw on it: rectangle, ellipse, arrow, straight line, freehand line,
// highlighter and text. Everything is rendered with Cairo (GdkPixbuf for the
// background, Pango for text) and St for the overlay widgets, so the editor
// needs no external tool and no additional package: it runs inside the
// Cinnamon process with the typelibs that Cinnamon already ships.
//
// The toolbar is a compact floating bar with icon buttons and a drag handle.
// It appears together with the editor and can be moved anywhere on the
// monitor with the mouse without leaving the editor. The toolbar shows the
// last four chosen colors and a button that opens the color palette; another
// button opens the list of annotation objects.
//
// Annotations can be selected (with the select tool or from the list),
// dragged, deleted, recolored and text objects can be edited.
//
// The editor works on a PNG file on disk: the image is loaded into a
// GdkPixbuf, the annotations are kept as vector data in image
// coordinates, and "Save" renders the result at the original resolution
// and writes it back to the file (through a temporary file, so a failed
// render never destroys the original screenshot).
//
// See ../../__doc.md, sections "Annotation editor" and "Dependency policy".

const Clutter = imports.gi.Clutter;
const GLib = imports.gi.GLib;
const Gdk = imports.gi.Gdk;
const GdkPixbuf = imports.gi.GdkPixbuf;
const St = imports.gi.St;
const Main = imports.ui.main;

imports.gi.versions.cairo = "1.0";
const Cairo = imports.gi.cairo;

imports.gi.versions.Pango = "1.0";
const Pango = imports.gi.Pango;

imports.gi.versions.PangoCairo = "1.0";
const PangoCairo = imports.gi.PangoCairo;

const PANGO_SCALE = 1024;

let _ = function(str) {
    return str;
};

function setGettext(translate) {
    _ = translate;
}

const TOOL_SELECT = "select";
const TOOL_RECT = "rect";
const TOOL_ELLIPSE = "ellipse";
const TOOL_ARROW = "arrow";
const TOOL_LINE = "line";
const TOOL_PEN = "pen";
const TOOL_HIGHLIGHT = "highlight";
const TOOL_TEXT = "text";
const TOOL_BLUR_RECT = "blur-rect";
const TOOL_BLUR_ELLIPSE = "blur-ellipse";
const TOOL_BLUR_FINGER = "blur-finger";

const RECENT_LIMIT = 4;
const DEFAULT_RECENT = ["#df2b2b", "#1c70d9", "#30c279", "#edb336"];
const DEFAULT_CUSTOM = "#df2b2b";

// The sixteen classic web colors (HTML 4 / CSS 2), in the classic order.
const BASIC_COLORS = [
    "#000000", "#c0c0c0", "#808080", "#ffffff",
    "#800000", "#ff0000", "#800080", "#ff00ff",
    "#008000", "#00ff00", "#808000", "#ffff00",
    "#000080", "#0000ff", "#008080", "#00ffff",
];

const MIN_WIDTH = 1;
const MAX_WIDTH = 64;
const DEFAULT_WIDTH = 4;
const HIGHLIGHT_WIDTH_FACTOR = 6;
const BLUR_FINGER_WIDTH_FACTOR = 4;
const DEFAULT_FONT_SIZE = 32;
const ICON_BOX = 20;
const TOOLBAR_TOP_RESERVE = 104;
const SWATCH_STYLE = "padding: 0; width: 18px; height: 18px; border-radius: 4px; border: 1px solid rgba(255, 255, 255, 0.28);";

function normalizeHex(value) {
    let text = String(value || "").trim().replace(/^#/, "");
    if (/^[0-9a-fA-F]{3}$/.test(text)) {
        text = text[0] + text[0] + text[1] + text[1] + text[2] + text[2];
    }
    if (!/^[0-9a-fA-F]{6}$/.test(text)) {
        return null;
    }
    return "#" + text.toLowerCase();
}

function hexToRgba(hex) {
    const normalized = normalizeHex(hex) || DEFAULT_CUSTOM;
    return [
        parseInt(normalized.slice(1, 3), 16) / 255,
        parseInt(normalized.slice(3, 5), 16) / 255,
        parseInt(normalized.slice(5, 7), 16) / 255,
        1.0,
    ];
}

function rgbaToHex(rgba) {
    const channel = (value) => {
        const clamped = Math.max(0, Math.min(255, Math.round(value * 255)));
        return ("0" + clamped.toString(16)).slice(-2);
    };
    return ("#" + channel(rgba[0]) + channel(rgba[1]) + channel(rgba[2])).toLowerCase();
}

function rgbToHex(red, green, blue) {
    const channel = (value) => {
        const clamped = Math.max(0, Math.min(255, Math.round(value)));
        return ("0" + clamped.toString(16)).slice(-2);
    };
    return ("#" + channel(red) + channel(green) + channel(blue)).toLowerCase();
}

// Mixes a color toward white (target 255) or black (target 0).
function mixHex(hex, target, amount) {
    const normalized = normalizeHex(hex) || DEFAULT_CUSTOM;
    const channels = [1, 3, 5].map((offset) => {
        const value = parseInt(normalized.slice(offset, offset + 2), 16);
        return Math.round(value + (target - value) * amount);
    });
    return rgbToHex(channels[0], channels[1], channels[2]);
}

const GRAY_COLORS = [];
for (let i = 0; i < 16; i++) {
    const value = Math.round(255 * (1 - i / 15));
    GRAY_COLORS.push(rgbToHex(value, value, value));
}
const LIGHT_COLORS = BASIC_COLORS.map((hex) => mixHex(hex, 255, 0.5));
const DARK_COLORS = BASIC_COLORS.map((hex) => mixHex(hex, 0, 0.5));

var AnnotationEditor = class AnnotationEditor {
    constructor(options = {}) {
        this._path = options.path || "";
        this._annotations = [];
        this._undoStack = [];
        this._redoStack = [];
        this._selected = null;
        this._tool = TOOL_SELECT;
        this._syncingWidth = false;
        this._color = hexToRgba(options.color ? rgbaToHex([
            options.color[0], options.color[1], options.color[2], 1.0,
        ]) : DEFAULT_RECENT[0]);
        if (options.color && options.color.length >= 3) {
            this._color = [options.color[0], options.color[1], options.color[2], 1.0];
        }

        // Recent and custom colors come from the applet settings, so they
        // survive a Cinnamon restart. The editor calls onColorsChanged to
        // persist every change.
        this._recentColors = [];
        const initialRecent = Array.isArray(options.recentColors) ? options.recentColors : [];
        for (const value of initialRecent) {
            const normalized = normalizeHex(value);
            if (normalized && this._recentColors.indexOf(normalized) === -1) {
                this._recentColors.push(normalized);
            }
            if (this._recentColors.length >= RECENT_LIMIT) {
                break;
            }
        }
        if (this._recentColors.length === 0) {
            this._recentColors = DEFAULT_RECENT.slice();
        }
        this._customColor = normalizeHex(options.customColor)
            || normalizeHex(rgbaToHex(this._color)) || DEFAULT_CUSTOM;
        this._onColorsChanged = typeof options.onColorsChanged === "function"
            ? options.onColorsChanged : null;
        this._syncingCustom = false;

        this._width = DEFAULT_WIDTH;
        this._fontSize = DEFAULT_FONT_SIZE;
        this._draft = null;
        this._textAnchor = null;
        this._pixbuf = null;
        this._blurPixbuf = null;
        this._imageWidth = 0;
        this._imageHeight = 0;
        this._scale = 1;
        this._canvasX = 0;
        this._canvasY = 0;
        this._scratchContext = null;
        this._resolve = null;
        this._finished = false;

        this._monitor = null;
        this._toolbarX = 0;
        this._toolbarY = 0;
        this._toolbarWidth = 0;
        this._toolbarHeight = 0;
        this._draggingToolbar = false;
        this._toolbarMoved = false;
        this._dragOffsetX = 0;
        this._dragOffsetY = 0;
        this._tooltip = null;

        this._activePopup = null;
        this._activePopupAnchor = null;
        this._dragState = null;
    }

    // Public API ------------------------------------------------------------

    open() {
        return new Promise((resolve, reject) => {
            try {
                this._pixbuf = GdkPixbuf.Pixbuf.new_from_file(this._path);
            } catch (e) {
                reject(new Error(_("Could not open the screenshot %s: %s").format(this._path, e.message)));
                return;
            }
            if (!this._pixbuf) {
                reject(new Error(_("Could not open the screenshot %s.").format(this._path)));
                return;
            }

            this._imageWidth = this._pixbuf.get_width();
            this._imageHeight = this._pixbuf.get_height();

            try {
                this._build();
            } catch (e) {
                this._destroy();
                reject(e);
                return;
            }

            if (!Main.pushModal(this._group)) {
                this._destroy();
                reject(new Error(_("Could not start the annotation editor.")));
                return;
            }

            this._resolve = resolve;
            Main.uiGroup.set_child_above_sibling(this._group, null);
            this._group.show();
            this._group.grab_key_focus();
            GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                this._syncToolbarBounds();
                return GLib.SOURCE_REMOVE;
            });
        });
    }

    // Builds the overlay ----------------------------------------------------

    _build() {
        this._group = new St.Widget({
            visible: false,
            reactive: true,
            can_focus: true,
            layout_manager: new Clutter.FixedLayout(),
        });
        Main.uiGroup.add_actor(this._group);
        this._group.add_constraint(new Clutter.BindConstraint({
            source: global.stage,
            coordinate: Clutter.BindCoordinate.ALL,
        }));

        this._dim = new Clutter.Rectangle({
            color: new Clutter.Color({ red: 0, green: 0, blue: 0, alpha: 190 }),
            reactive: false,
        });
        this._group.add_actor(this._dim);

        // The drawing area is added before the toolbar, so the floating
        // toolbar stays above the canvas when the user drags it over it.
        this._drawingArea = new St.DrawingArea({
            reactive: true,
            can_focus: true,
        });
        this._group.add_actor(this._drawingArea);
        this._drawingArea.connect("repaint", () => this._onRepaint());
        this._drawingArea.connect("button-press-event", (actor, event) => this._onPress(event));
        this._drawingArea.connect("motion-event", (actor, event) => this._onMotion(event));
        this._drawingArea.connect("button-release-event", (actor, event) => this._onRelease(event));
        this._drawingArea.connect("key-press-event", (actor, event) => this._onKeyPress(event));
        this._drawingArea.connect("scroll-event", (actor, event) => this._onScroll(event));

        this._toolbar = new St.BoxLayout({
            vertical: false,
            reactive: true,
            style: "padding: 5px 6px; spacing: 3px; background-color: rgba(24, 24, 24, 0.94); border: 1px solid rgba(255, 255, 255, 0.18); border-radius: 10px;",
        });
        this._group.add_actor(this._toolbar);
        this._buildToolbar();

        this._buildPalettePanel();
        this._buildObjectPanel();

        this._tooltip = new St.Label({
            text: "",
            style: "background-color: rgba(15, 15, 15, 0.96); color: #ffffff; padding: 4px 8px; border-radius: 4px; border: 1px solid rgba(255, 255, 255, 0.18); font-size: 12px;",
        });
        this._tooltip.hide();
        this._group.add_actor(this._tooltip);

        this._group.connect("key-press-event", (actor, event) => this._onKeyPress(event));
        this._group.connect("button-press-event", (actor, event) => this._onGroupPress(event));
        this._group.connect("motion-event", (actor, event) => this._onGroupMotion(event));
        this._group.connect("button-release-event", (actor, event) => this._onGroupRelease(event));
        // The capture phase keeps the drag alive even when the pointer ends
        // over a toolbar button that would otherwise consume the release.
        this._group.connect("captured-event", (actor, event) => this._onCapturedEvent(event));

        this._layout();
    }

    _buildToolbar() {
        this._toolEntries = [];

        // Drag handle: the toolbar moves when the user drags this grip.
        const grip = new St.DrawingArea({ reactive: true });
        grip.set_size(14, ICON_BOX);
        grip.connect("repaint", (actor) => this._drawIcon(actor, "grip", [0.82, 0.82, 0.82, 1.0]));
        grip.connect("button-press-event", (actor, event) => this._startToolbarDrag(event));
        this._toolbar.add_child(grip);
        this._makeTooltip(grip, _("Drag to move"));

        // Thickness control: numeric input (1-64 px) and two large buttons
        // to change the width of the active tool or the selected object.
        this._buildWidthControl();
        this._toolbar.add_child(this._makeSeparator());

        const tools = [
            [TOOL_SELECT, _("Pointer"), "select"],
            [TOOL_RECT, _("Rectangle"), "rect"],
            [TOOL_ELLIPSE, _("Ellipse"), "ellipse"],
            [TOOL_ARROW, _("Arrow"), "arrow"],
            [TOOL_LINE, _("Line"), "line"],
            [TOOL_PEN, _("Freehand line"), "pen"],
            [TOOL_HIGHLIGHT, _("Highlight"), "highlight"],
            [TOOL_TEXT, _("Text"), "text"],
            [TOOL_BLUR_RECT, _("Blur rectangle"), "blur-rect"],
            [TOOL_BLUR_ELLIPSE, _("Blur ellipse"), "blur-ellipse"],
            [TOOL_BLUR_FINGER, _("Blur brush"), "blur-finger"],
        ];

        this._toolButtons = {};
        for (const [tool, label, iconName] of tools) {
            const entry = this._makeIconButton(iconName, label, () => {
                this._tool = tool;
                this._updateToolStates();
            });
            this._toolButtons[tool] = entry;
        }
        this._updateToolStates();

        this._toolbar.add_child(this._makeSeparator());

        // The last four colors chosen in the palette.
        this._recentBox = new St.BoxLayout({ vertical: false, style: "spacing: 3px;" });
        this._toolbar.add_child(this._recentBox);
        this._refreshRecentColors();

        // Button that opens the full color palette.
        this._paletteButton = this._makeIconButton("palette", _("Colors"), () => {
            this._togglePopup("palette", this._paletteButton.button);
        });

        // Button that opens the list of annotation objects.
        this._objectsButton = this._makeIconButton("list", _("Objects"), () => {
            this._togglePopup("objects", this._objectsButton.button);
        });

        this._toolbar.add_child(this._makeSeparator());

        this._makeIconButton("undo", _("Undo"), () => this._undo());
        this._makeIconButton("redo", _("Redo"), () => this._redo());
        this._makeIconButton("trash", _("Clear all"), () => this._clear());
        this._makeIconButton("remove", _("Delete selected object"), () => this._deleteSelected());

        this._toolbar.add_child(this._makeSeparator());

        this._entry = new St.Entry({
            style: "width: 110px;",
        });
        this._entry.connect("key-press-event", (actor, event) => this._onKeyPress(event));
        this._makeTooltip(this._entry, _("Text to add"));
        this._toolbar.add_child(this._entry);

        this._makeIconButton("save", _("Save"), () => this._save(), [0.42, 0.81, 0.56, 1.0]);
        this._makeIconButton("cancel", _("Cancel"), () => this._cancel(), [0.94, 0.45, 0.47, 1.0]);
    }

    _buildWidthControl() {
        this._widthEntry = new St.Entry({
            text: String(this._width),
            style: "width: 40px; font-size: 15px;",
        });
        this._makeTooltip(this._widthEntry, _("Thickness"));
        this._widthEntry.connect("key-press-event", (actor, event) => this._onKeyPress(event));
        this._widthEntry.clutter_text.connect("text-changed", () => this._onWidthEntryChanged());
        this._toolbar.add_child(this._widthEntry);

        this._makeBigButton("+", _("Increase thickness"), () => this._stepWidth(1));
        this._makeBigButton("−", _("Decrease thickness"), () => this._stepWidth(-1));
    }

    _makeBigButton(text, tooltip, onClick) {
        const button = new St.Button({
            reactive: true,
            can_focus: true,
            style: "padding: 8px 12px; border-radius: 6px; background-color: rgba(255, 255, 255, 0.12);",
        });
        const label = new St.Label({
            text: text,
            style: "font-size: 18px; color: #f0f0f0;",
        });
        button.set_child(label);
        button.connect("clicked", onClick);
        button.connect("enter-event", () => {
            button.set_style("padding: 8px 12px; border-radius: 6px; background-color: rgba(255, 255, 255, 0.24);");
            return Clutter.EVENT_PROPAGATE;
        });
        button.connect("leave-event", () => {
            button.set_style("padding: 8px 12px; border-radius: 6px; background-color: rgba(255, 255, 255, 0.12);");
            return Clutter.EVENT_PROPAGATE;
        });
        this._makeTooltip(button, tooltip);
        this._toolbar.add_child(button);
        return button;
    }

    _widthFactor(type) {
        if (type === TOOL_HIGHLIGHT) {
            return HIGHLIGHT_WIDTH_FACTOR;
        }
        if (type === TOOL_BLUR_FINGER) {
            return BLUR_FINGER_WIDTH_FACTOR;
        }
        return 1;
    }

    _syncWidthEntry() {
        if (!this._widthEntry) {
            return;
        }
        this._syncingWidth = true;
        try {
            this._widthEntry.set_text(String(this._width));
        } finally {
            this._syncingWidth = false;
        }
    }

    _onWidthEntryChanged() {
        if (this._syncingWidth || !this._widthEntry) {
            return;
        }
        const text = this._widthEntry.get_text();
        const digits = text.replace(/[^0-9]/g, "");
        if (digits !== text) {
            this._syncingWidth = true;
            try {
                this._widthEntry.set_text(digits);
            } finally {
                this._syncingWidth = false;
            }
        }
        if (!digits) {
            return;
        }
        const value = parseInt(digits, 10);
        if (!isFinite(value)) {
            return;
        }
        this._setWidth(value, false);
    }

    _setWidth(value, clampEntryText) {
        const clamped = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(value)));
        this._width = clamped;
        if (this._widthEntry) {
            const entryText = this._widthEntry.get_text();
            const current = parseInt(entryText, 10);
            const outOfRange = !/^\d+$/.test(entryText) || current < MIN_WIDTH || current > MAX_WIDTH;
            if (clampEntryText || outOfRange || entryText !== String(clamped)) {
                // Do not rewrite a valid in-range value while the user types.
                if (clampEntryText || outOfRange) {
                    this._syncWidthEntry();
                }
            }
        }
        if (this._selected && this._selected.type !== TOOL_TEXT) {
            const nextWidth = clamped * this._widthFactor(this._selected.type);
            if (Math.abs(this._selected.width - nextWidth) > 0.001) {
                this._pushUndo();
                this._selected.width = nextWidth;
                this._drawingArea.queue_repaint();
            }
        }
    }

    _stepWidth(delta) {
        this._setWidth(this._width + delta, true);
    }

    _onScroll(event) {
        if (!this._selected || this._selected.type === TOOL_TEXT) {
            return Clutter.EVENT_PROPAGATE;
        }
        const direction = event.get_scroll_direction();
        let delta = 0;
        if (direction === Clutter.ScrollDirection.UP) {
            delta = 1;
        } else if (direction === Clutter.ScrollDirection.DOWN) {
            delta = -1;
        } else if (direction === Clutter.ScrollDirection.SMOOTH) {
            const smooth = event.get_scroll_delta();
            const dy = smooth[1];
            if (dy < 0) {
                delta = 1;
            } else if (dy > 0) {
                delta = -1;
            }
        }
        if (delta === 0) {
            return Clutter.EVENT_PROPAGATE;
        }
        this._setWidth(this._width + delta, true);
        return Clutter.EVENT_STOP;
    }

    _makeIconButton(iconName, label, onClick, iconColor) {
        const area = new St.DrawingArea({ reactive: false });
        area.set_size(ICON_BOX, ICON_BOX);
        const button = new St.Button({
            style: "padding: 4px; border-radius: 6px; background-color: rgba(255, 255, 255, 0.0);",
        });
        button.set_child(area);
        const color = iconColor || [0.87, 0.87, 0.87, 1.0];
        area.connect("repaint", (actor) => this._drawIcon(actor, iconName, color));

        const entry = {
            button: button,
            area: area,
            selected: false,
            hovered: false,
            apply: () => {
                let background = "rgba(255, 255, 255, 0.0)";
                if (entry.selected) {
                    background = "rgba(52, 152, 219, 0.58)";
                } else if (entry.hovered) {
                    background = "rgba(255, 255, 255, 0.16)";
                }
                button.set_style("padding: 4px; border-radius: 6px; background-color: " + background + ";");
            },
        };

        button.connect("clicked", onClick);
        button.connect("enter-event", () => {
            entry.hovered = true;
            entry.apply();
            this._showTooltip(button, label);
            return Clutter.EVENT_PROPAGATE;
        });
        button.connect("leave-event", () => {
            entry.hovered = false;
            entry.apply();
            this._hideTooltip();
            return Clutter.EVENT_PROPAGATE;
        });

        this._toolEntries.push(entry);
        this._toolbar.add_child(button);
        return entry;
    }

    _makeSeparator() {
        const separator = new St.DrawingArea({ reactive: false });
        separator.set_size(5, ICON_BOX);
        separator.connect("repaint", (actor) => {
            let cr = null;
            try {
                cr = actor.get_context();
            } catch (e) {
                return;
            }
            if (!cr) {
                return;
            }
            cr.save();
            cr.setOperator(Cairo.Operator.CLEAR);
            cr.setSourceRGBA(0, 0, 0, 0);
            cr.paint();
            cr.restore();
            cr.save();
            cr.setSourceRGBA(1, 1, 1, 0.22);
            cr.setLineWidth(1);
            cr.moveTo(2.5, 2);
            cr.lineTo(2.5, ICON_BOX - 2);
            cr.stroke();
            cr.restore();
        });
        return separator;
    }

    _swatchStyle(hex, selected) {
        return SWATCH_STYLE + " background-color: " + hex + ";"
            + (selected ? " border: 2px solid rgb(255, 255, 255);" : "");
    }

    _makeSwatch(hex, tooltip) {
        const normalized = normalizeHex(hex) || DEFAULT_CUSTOM;
        const button = new St.Button({
            style: this._swatchStyle(normalized, this._isCurrentColor(normalized)),
        });
        button.connect("clicked", () => {
            this._applyColor(normalized);
        });
        if (tooltip) {
            this._makeTooltip(button, tooltip);
        }
        return button;
    }

    _isCurrentColor(hex) {
        return rgbaToHex(this._color) === normalizeHex(hex);
    }

    _refreshRecentColors() {
        if (!this._recentBox) {
            return;
        }
        for (const child of this._recentBox.get_children()) {
            child.destroy();
        }
        const colors = this._recentColors.slice(0, RECENT_LIMIT);
        while (colors.length < RECENT_LIMIT) {
            colors.push(DEFAULT_RECENT[colors.length] || DEFAULT_CUSTOM);
        }
        for (const hex of colors) {
            const swatch = this._makeSwatch(hex, hex.toUpperCase());
            this._recentBox.add_child(swatch);
        }
    }

    // Palette panel ----------------------------------------------------------

    _buildPalettePanel() {
        this._palettePanel = new St.BoxLayout({
            visible: false,
            vertical: true,
            reactive: true,
            style: "padding: 8px; spacing: 4px; background-color: rgba(24, 24, 24, 0.96); border: 1px solid rgba(255, 255, 255, 0.18); border-radius: 10px;",
        });
        this._group.add_actor(this._palettePanel);

        this._palettePanel.add_child(this._buildSwatchRow(GRAY_COLORS));
        this._palettePanel.add_child(this._buildSwatchRow(BASIC_COLORS));
        this._palettePanel.add_child(this._buildSwatchRow(LIGHT_COLORS));
        this._palettePanel.add_child(this._buildSwatchRow(DARK_COLORS));

        // Last row: HTML and RGB entries plus the custom color preview.
        const customRow = new St.BoxLayout({
            vertical: false,
            reactive: true,
            style: "spacing: 4px; padding-top: 4px;",
        });
        this._palettePanel.add_child(customRow);

        const htmlLabel = new St.Label({
            text: "HTML",
            style: "font-size: 11px; color: #dddddd;",
        });
        customRow.add_child(htmlLabel);

        this._htmlEntry = new St.Entry({
            text: "",
            style: "width: 76px; font-size: 11px;",
        });
        this._makeTooltip(this._htmlEntry, _("HTML color"));
        customRow.add_child(this._htmlEntry);

        const channels = [["R", "r"], ["G", "g"], ["B", "b"]];
        this._rgbEntries = {};
        for (const [label, key] of channels) {
            const channelEntry = new St.Entry({
                text: "",
                style: "width: 34px; font-size: 11px;",
            });
            const colorName = label === "R" ? _("Red") : (label === "G" ? _("Green") : _("Blue"));
            this._makeTooltip(channelEntry, colorName);
            customRow.add_child(channelEntry);
            this._rgbEntries[key] = channelEntry;
            channelEntry.clutter_text.connect("text-changed", () => {
                if (this._syncingCustom) {
                    return;
                }
                this._onRgbChanged();
            });
        }

        this._customSwatch = new St.Button({
            style: this._swatchStyle(this._customColor, false),
        });
        this._makeTooltip(this._customSwatch, _("Custom color"));
        this._customSwatch.connect("clicked", () => {
            this._applyColor(this._customColor);
        });
        customRow.add_child(this._customSwatch);

        this._htmlEntry.clutter_text.connect("text-changed", () => {
            if (this._syncingCustom) {
                return;
            }
            this._onHtmlChanged();
        });

        this._syncCustomEntries(this._customColor);
    }

    _buildSwatchRow(colors) {
        const row = new St.BoxLayout({
            vertical: false,
            style: "spacing: 2px;",
        });
        for (const hex of colors) {
            row.add_child(this._makeSwatch(hex, hex.toUpperCase()));
        }
        return row;
    }

    _syncCustomEntries(hex) {
        const normalized = normalizeHex(hex) || DEFAULT_CUSTOM;
        const red = parseInt(normalized.slice(1, 3), 16);
        const green = parseInt(normalized.slice(3, 5), 16);
        const blue = parseInt(normalized.slice(5, 7), 16);
        this._syncingCustom = true;
        try {
            this._htmlEntry.set_text(normalized.toUpperCase());
            this._rgbEntries.r.set_text(String(red));
            this._rgbEntries.g.set_text(String(green));
            this._rgbEntries.b.set_text(String(blue));
        } finally {
            this._syncingCustom = false;
        }
        this._updateCustomSwatch();
    }

    _updateCustomSwatch() {
        if (this._customSwatch) {
            this._customSwatch.set_style(this._swatchStyle(this._customColor, this._isCurrentColor(this._customColor)));
        }
    }

    _onHtmlChanged() {
        const text = this._htmlEntry.get_text();
        const normalized = normalizeHex(text);
        if (!normalized) {
            return;
        }
        this._customColor = normalized;
        const red = parseInt(normalized.slice(1, 3), 16);
        const green = parseInt(normalized.slice(3, 5), 16);
        const blue = parseInt(normalized.slice(5, 7), 16);
        this._syncingCustom = true;
        try {
            this._rgbEntries.r.set_text(String(red));
            this._rgbEntries.g.set_text(String(green));
            this._rgbEntries.b.set_text(String(blue));
        } finally {
            this._syncingCustom = false;
        }
        this._updateCustomSwatch();
        this._persistColors();
    }

    _onRgbChanged() {
        const values = [];
        for (const key of ["r", "g", "b"]) {
            const raw = this._rgbEntries[key].get_text().trim();
            if (!/^\d{1,3}$/.test(raw)) {
                return;
            }
            const value = parseInt(raw, 10);
            if (value < 0 || value > 255) {
                return;
            }
            values.push(value);
        }
        const hex = rgbToHex(values[0], values[1], values[2]);
        this._customColor = hex;
        this._syncingCustom = true;
        try {
            this._htmlEntry.set_text(hex.toUpperCase());
        } finally {
            this._syncingCustom = false;
        }
        this._updateCustomSwatch();
        this._persistColors();
    }

    _persistColors() {
        if (this._onColorsChanged) {
            try {
                this._onColorsChanged(this._recentColors.slice(), this._customColor);
            } catch (e) {
                global.logError("Sabauda: could not save the palette colors: " + e.message);
            }
        }
    }

    _applyColor(hex) {
        const normalized = normalizeHex(hex);
        if (!normalized) {
            return;
        }
        this._color = hexToRgba(normalized);
        this._recentColors = [normalized].concat(
            this._recentColors.filter((value) => value !== normalized)
        ).slice(0, RECENT_LIMIT);
        if (this._selected) {
            this._pushUndo();
            this._selected.color = this._color.slice();
            this._refreshObjectList();
            this._drawingArea.queue_repaint();
        }
        this._refreshRecentColors();
        this._updateCustomSwatch();
        this._persistColors();
    }

    // Object list panel ------------------------------------------------------

    _buildObjectPanel() {
        this._objectPanel = new St.BoxLayout({
            visible: false,
            vertical: true,
            reactive: true,
            style: "padding: 6px; background-color: rgba(24, 24, 24, 0.96); border: 1px solid rgba(255, 255, 255, 0.18); border-radius: 10px;",
        });
        this._group.add_actor(this._objectPanel);

        this._objectScroll = new St.ScrollView({
            style: "max-height: 300px;",
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
        });
        this._objectList = new St.BoxLayout({
            vertical: true,
            style: "spacing: 2px; width: 210px;",
        });
        this._objectScroll.add_actor(this._objectList);
        this._objectPanel.add_child(this._objectScroll);
    }

    _refreshObjectList() {
        if (!this._objectList) {
            return;
        }
        for (const child of this._objectList.get_children()) {
            child.destroy();
        }

        if (this._annotations.length === 0) {
            const empty = new St.Label({
                text: _("No annotations"),
                style: "color: #bbbbbb; font-size: 12px; padding: 6px 4px;",
            });
            this._objectList.add_child(empty);
            return;
        }

        // Topmost annotation first.
        for (let i = this._annotations.length - 1; i >= 0; i--) {
            const annotation = this._annotations[i];
            const selected = annotation === this._selected;
            const row = new St.BoxLayout({
                vertical: false,
                reactive: true,
                style: "spacing: 6px; padding: 3px 4px; border-radius: 5px; background-color: "
                    + (selected ? "rgba(52, 152, 219, 0.58);" : "rgba(255, 255, 255, 0.0);"),
            });

            const icon = new St.DrawingArea({ reactive: false });
            icon.set_size(ICON_BOX, ICON_BOX);
            icon.connect("repaint", (actor) => {
                this._drawIcon(actor, this._iconForType(annotation.type),
                    [0.87, 0.87, 0.87, 1.0]);
            });
            row.add_child(icon);

            let text = rgbaToHex(annotation.color).toUpperCase();
            if (annotation.type === TOOL_TEXT) {
                text = this._truncateText(annotation.text, 18);
            }
            const label = new St.Label({
                text: text,
                style: "font-size: 12px; color: #eeeeee;",
            });
            row.add_child(label);

            const deleteButton = new St.Button({
                style: "padding: 0px 5px; border-radius: 4px; background-color: rgba(255, 255, 255, 0.10);",
            });
            const deleteLabel = new St.Label({
                text: "×",
                style: "font-size: 14px; color: #ffaaaa; padding: 0 2px;",
            });
            deleteButton.set_child(deleteLabel);
            this._makeTooltip(deleteButton, _("Delete"));
            deleteButton.connect("clicked", () => {
                this._hideTooltip();
                this._deleteAnnotation(annotation);
            });
            row.add_child(deleteButton);

            row.connect("button-press-event", () => {
                this._selectAnnotation(annotation, true);
                this._closePopups();
                return Clutter.EVENT_STOP;
            });
            row.connect("enter-event", () => {
                if (annotation !== this._selected) {
                    row.set_style("spacing: 6px; padding: 3px 4px; border-radius: 5px; background-color: rgba(255, 255, 255, 0.16);");
                }
                return Clutter.EVENT_PROPAGATE;
            });
            row.connect("leave-event", () => {
                if (annotation !== this._selected) {
                    row.set_style("spacing: 6px; padding: 3px 4px; border-radius: 5px; background-color: rgba(255, 255, 255, 0.0);");
                }
                return Clutter.EVENT_PROPAGATE;
            });

            this._objectList.add_child(row);
        }
    }

    _iconForType(type) {
        if (type === TOOL_TEXT) {
            return "text";
        }
        if (type === TOOL_HIGHLIGHT) {
            return "highlight";
        }
        if (type === TOOL_PEN) {
            return "pen";
        }
        if (type === TOOL_LINE) {
            return "line";
        }
        if (type === TOOL_ARROW) {
            return "arrow";
        }
        if (type === TOOL_ELLIPSE) {
            return "ellipse";
        }
        if (type === TOOL_BLUR_RECT) {
            return "blur-rect";
        }
        if (type === TOOL_BLUR_ELLIPSE) {
            return "blur-ellipse";
        }
        if (type === TOOL_BLUR_FINGER) {
            return "blur-finger";
        }
        return "rect";
    }

    _truncateText(text, maxLength) {
        const value = String(text || "").replace(/\s+/g, " ").trim();
        if (value.length <= maxLength) {
            return "«" + value + "»";
        }
        return "«" + value.slice(0, maxLength - 1) + "…»";
    }

    // Popups -----------------------------------------------------------------

    _togglePopup(name, anchor) {
        const target = name === "palette" ? this._palettePanel : this._objectPanel;
        if (this._activePopup === target && this._activePopupAnchor === anchor) {
            this._closePopups();
            return;
        }
        this._closePopups();
        this._hideTooltip();

        if (name === "palette") {
            this._syncCustomEntries(this._customColor);
            this._refreshRecentColors();
        } else {
            this._refreshObjectList();
        }

        this._activePopup = target;
        this._activePopupAnchor = anchor;
        target.show();
        this._group.set_child_above_sibling(target, null);
        this._positionPopup(target, anchor);
    }

    _positionPopup(popup, anchor) {
        if (!this._monitor) {
            return;
        }
        const monitor = this._monitor;
        let position = [0, 0];
        let size = [0, 0];
        try {
            position = anchor.get_transformed_position();
            size = anchor.get_transformed_size();
        } catch (e) {
            position = [this._toolbarX, this._toolbarY];
            size = [this._toolbarWidth, this._toolbarHeight];
        }
        const preferred = popup.get_preferred_size();
        const width = preferred[2] || preferred[0] || 0;
        const height = preferred[3] || preferred[1] || 0;

        let x = Math.round(position[0] + (size[0] - width) / 2);
        let y = Math.round(position[1] + size[1] + 6);
        x = Math.max(monitor.x + 4, Math.min(monitor.x + monitor.width - width - 4, x));
        if (y + height > monitor.y + monitor.height - 4) {
            y = Math.round(position[1] - height - 6);
        }
        y = Math.max(monitor.y + 4, y);
        popup.set_position(x, y);
    }

    _closePopups() {
        if (this._palettePanel) {
            this._palettePanel.hide();
        }
        if (this._objectPanel) {
            this._objectPanel.hide();
        }
        this._activePopup = null;
        this._activePopupAnchor = null;
    }

    _isDescendant(actor, ancestor) {
        let current = actor;
        while (current) {
            if (current === ancestor) {
                return true;
            }
            current = current.get_parent();
        }
        return false;
    }

    _isInPopupOrToolbar(actor) {
        if (this._toolbar && this._isDescendant(actor, this._toolbar)) {
            return true;
        }
        if (this._palettePanel && this._isDescendant(actor, this._palettePanel)) {
            return true;
        }
        if (this._objectPanel && this._isDescendant(actor, this._objectPanel)) {
            return true;
        }
        return false;
    }

    _updateToolStates() {
        for (const tool of Object.keys(this._toolButtons)) {
            const entry = this._toolButtons[tool];
            entry.selected = tool === this._tool;
            entry.apply();
        }
    }

    // Tooltips ---------------------------------------------------------------

    _makeTooltip(actor, text) {
        actor.connect("enter-event", () => {
            this._showTooltip(actor, text);
            return Clutter.EVENT_PROPAGATE;
        });
        actor.connect("leave-event", () => {
            this._hideTooltip();
            return Clutter.EVENT_PROPAGATE;
        });
    }

    _showTooltip(actor, text) {
        if (!this._tooltip || !this._monitor) {
            return;
        }
        this._tooltip.set_text(text);
        this._tooltip.show();
        this._group.set_child_above_sibling(this._tooltip, null);

        let position = [0, 0];
        let size = [0, 0];
        try {
            position = actor.get_transformed_position();
            size = actor.get_transformed_size();
        } catch (e) {
            // Positioning is cosmetic; keep the tooltip visible near the
            // toolbar when transformed coordinates are unavailable.
            position = [this._toolbarX, this._toolbarY + this._toolbarHeight];
        }
        const preferred = this._tooltip.get_preferred_size();
        const tooltipWidth = preferred[2] || preferred[0];
        const tooltipHeight = preferred[3] || preferred[1];
        const monitor = this._monitor;
        let x = Math.round(position[0] + (size[0] - tooltipWidth) / 2);
        let y = Math.round(position[1] + size[1] + 6);
        x = Math.max(monitor.x + 4, Math.min(monitor.x + monitor.width - tooltipWidth - 4, x));
        if (y + tooltipHeight > monitor.y + monitor.height - 4) {
            y = Math.round(position[1] - tooltipHeight - 6);
        }
        this._tooltip.set_position(x, y);
    }

    _hideTooltip() {
        if (this._tooltip) {
            this._tooltip.hide();
        }
    }

    // Toolbar dragging -------------------------------------------------------

    _startToolbarDrag(event) {
        const [x, y] = event.get_coords();
        this._draggingToolbar = true;
        this._dragOffsetX = x - this._toolbarX;
        this._dragOffsetY = y - this._toolbarY;
        this._hideTooltip();
        this._closePopups();
        return Clutter.EVENT_STOP;
    }

    _moveToolbarDrag(event) {
        if (!this._draggingToolbar || !this._monitor) {
            return Clutter.EVENT_PROPAGATE;
        }
        const [x, y] = event.get_coords();
        const monitor = this._monitor;
        let nextX = Math.round(x - this._dragOffsetX);
        let nextY = Math.round(y - this._dragOffsetY);
        nextX = Math.max(monitor.x, Math.min(monitor.x + monitor.width - this._toolbarWidth, nextX));
        nextY = Math.max(monitor.y, Math.min(monitor.y + monitor.height - this._toolbarHeight, nextY));
        this._toolbarX = nextX;
        this._toolbarY = nextY;
        this._toolbarMoved = true;
        this._toolbar.set_position(nextX, nextY);
        return Clutter.EVENT_STOP;
    }

    _endToolbarDrag() {
        if (!this._draggingToolbar) {
            return Clutter.EVENT_PROPAGATE;
        }
        this._draggingToolbar = false;
        return Clutter.EVENT_STOP;
    }

    _onGroupPress(event) {
        // Pressing the empty part of the toolbar background also starts a
        // drag. Clicks on the icon buttons are handled by the buttons.
        if (event.get_source() === this._toolbar) {
            return this._startToolbarDrag(event);
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _onGroupMotion(event) {
        if (this._draggingToolbar) {
            return this._moveToolbarDrag(event);
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _onGroupRelease(event) {
        if (this._draggingToolbar) {
            return this._endToolbarDrag();
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _onCapturedEvent(event) {
        const type = event.type();
        if (this._draggingToolbar) {
            if (type === Clutter.EventType.MOTION) {
                return this._moveToolbarDrag(event);
            }
            if (type === Clutter.EventType.BUTTON_RELEASE) {
                return this._endToolbarDrag();
            }
            return Clutter.EVENT_PROPAGATE;
        }

        if (this._dragState) {
            if (type === Clutter.EventType.MOTION) {
                return this._moveAnnotationDrag(event);
            }
            if (type === Clutter.EventType.BUTTON_RELEASE) {
                return this._endAnnotationDrag();
            }
            return Clutter.EVENT_PROPAGATE;
        }

        // A draft must follow the pointer also when the pointer leaves the
        // drawing area (for example, when it crosses the toolbar or the
        // margin around the screenshot). Otherwise the drawing area gets no
        // motion or release there, the draft stays active, and the next
        // motion stretches the stroke to the new pointer position.
        if (this._draft) {
            if (type === Clutter.EventType.MOTION) {
                return this._updateDraft(event);
            }
            if (type === Clutter.EventType.BUTTON_RELEASE) {
                return this._finishDraft();
            }
        }

        if (this._activePopup && type === Clutter.EventType.BUTTON_PRESS) {
            const source = event.get_source();
            if (!this._isInPopupOrToolbar(source)) {
                this._closePopups();
                this._hideTooltip();
                return Clutter.EVENT_STOP;
            }
        }
        return Clutter.EVENT_PROPAGATE;
    }

    // Icon rendering ---------------------------------------------------------

    _drawIcon(area, name, color) {
        let cr = null;
        try {
            cr = area.get_context();
        } catch (e) {
            return;
        }
        if (!cr) {
            return;
        }
        let size = [ICON_BOX, ICON_BOX];
        try {
            size = area.get_surface_size();
        } catch (e) {
            // Fall back to the configured icon box.
        }
        const width = size[0] || ICON_BOX;
        const height = size[1] || ICON_BOX;

        cr.save();
        cr.setOperator(Cairo.Operator.CLEAR);
        cr.setSourceRGBA(0, 0, 0, 0);
        cr.paint();
        cr.restore();

        cr.save();
        cr.translate((width - ICON_BOX) / 2, (height - ICON_BOX) / 2);
        cr.setSourceRGBA(color[0], color[1], color[2], color[3]);
        cr.setLineWidth(1.8);
        cr.setLineCap(Cairo.LineCap.ROUND);
        cr.setLineJoin(Cairo.LineJoin.ROUND);

        switch (name) {
        case "select":
            cr.moveTo(5, 3);
            cr.lineTo(5, 15.5);
            cr.lineTo(8.6, 12.2);
            cr.lineTo(11, 16.5);
            cr.lineTo(13.2, 15.4);
            cr.lineTo(10.8, 11.4);
            cr.lineTo(15, 11);
            cr.closePath();
            cr.stroke();
            break;
        case "rect":
            cr.rectangle(4, 5, 12, 10);
            cr.stroke();
            break;
        case "ellipse":
            this._drawIconPolyline(cr, this._iconEllipse(10, 10, 6, 5));
            break;
        case "arrow":
            cr.moveTo(4, 16);
            cr.lineTo(16, 4);
            cr.stroke();
            this._drawIconArrowHead(cr, [4, 16], [16, 4], 5);
            break;
        case "line":
            cr.moveTo(4, 16);
            cr.lineTo(16, 4);
            cr.stroke();
            break;
        case "pen":
            cr.moveTo(4, 13.5);
            cr.curveTo(7, 5, 10, 16, 16, 7);
            cr.stroke();
            break;
        case "highlight":
            cr.save();
            cr.setSourceRGBA(color[0], color[1], color[2], 0.55);
            cr.setLineWidth(5.5);
            cr.moveTo(5, 15);
            cr.lineTo(14, 6);
            cr.stroke();
            cr.restore();
            cr.moveTo(13.5, 6.5);
            cr.lineTo(16, 4);
            cr.stroke();
            break;
        case "text":
            cr.moveTo(5, 5);
            cr.lineTo(15, 5);
            cr.moveTo(10, 5);
            cr.lineTo(10, 16);
            cr.stroke();
            break;
        case "blur-rect":
            cr.rectangle(4, 5, 12, 10);
            cr.stroke();
            for (const [x, y] of [[7, 8], [10, 7.5], [13, 8.5], [8.5, 11.5], [12, 11.5]]) {
                cr.arc(x, y, 1.0, 0, 2 * Math.PI);
                cr.fill();
            }
            break;
        case "blur-ellipse":
            this._drawIconPolyline(cr, this._iconEllipse(10, 10, 6, 5));
            for (const [x, y] of [[7.5, 9], [10, 8.2], [12.5, 9.5], [9.5, 11.8], [12, 11.2]]) {
                cr.arc(x, y, 1.0, 0, 2 * Math.PI);
                cr.fill();
            }
            break;
        case "blur-finger":
            cr.setLineWidth(2.6);
            cr.moveTo(5, 14);
            cr.curveTo(8, 8, 12, 12, 15, 6);
            cr.stroke();
            cr.setLineWidth(1.2);
            cr.moveTo(4, 17);
            cr.lineTo(16, 17);
            cr.stroke();
            break;
        case "palette":
            cr.arc(10, 10, 6.5, 0, 2 * Math.PI);
            cr.stroke();
            for (const [x, y] of [[7, 8.5], [10, 6.8], [13, 9]]) {
                cr.arc(x, y, 1.3, 0, 2 * Math.PI);
                cr.fill();
            }
            cr.arc(12.6, 12.8, 1.2, 0, 2 * Math.PI);
            cr.fill();
            break;
        case "list":
            for (const y of [6, 10, 14]) {
                cr.moveTo(9, y);
                cr.lineTo(16, y);
                cr.stroke();
                cr.arc(5, y, 1.25, 0, 2 * Math.PI);
                cr.fill();
            }
            break;
        case "remove":
            cr.arc(10, 10, 6.5, 0, 2 * Math.PI);
            cr.stroke();
            cr.moveTo(6.8, 10);
            cr.lineTo(13.2, 10);
            cr.stroke();
            break;
        case "undo":
            this._drawIconCurvedArrow(cr, false);
            break;
        case "redo":
            this._drawIconCurvedArrow(cr, true);
            break;
        case "trash":
            cr.moveTo(5, 6);
            cr.lineTo(15, 6);
            cr.moveTo(8, 4);
            cr.lineTo(12, 4);
            cr.moveTo(6, 6);
            cr.lineTo(7, 16);
            cr.lineTo(13, 16);
            cr.lineTo(14, 6);
            cr.moveTo(9, 9);
            cr.lineTo(9, 13);
            cr.moveTo(11, 9);
            cr.lineTo(11, 13);
            cr.stroke();
            break;
        case "save":
            cr.setLineWidth(2.2);
            cr.moveTo(4, 10.5);
            cr.lineTo(8.5, 15);
            cr.lineTo(16, 5.5);
            cr.stroke();
            break;
        case "cancel":
            cr.moveTo(5, 5);
            cr.lineTo(15, 15);
            cr.moveTo(15, 5);
            cr.lineTo(5, 15);
            cr.stroke();
            break;
        case "grip":
            for (const y of [6, 10, 14]) {
                for (const x of [7, 13]) {
                    cr.arc(x, y, 1.35, 0, 2 * Math.PI);
                    cr.fill();
                }
            }
            break;
        default:
            break;
        }
        cr.restore();
    }

    _drawIconPolyline(cr, points) {
        if (!points || points.length === 0) {
            return;
        }
        cr.moveTo(points[0][0], points[0][1]);
        for (let i = 1; i < points.length; i++) {
            cr.lineTo(points[i][0], points[i][1]);
        }
        cr.stroke();
    }

    _drawIconArrowHead(cr, start, end, size) {
        const dx = end[0] - start[0];
        const dy = end[1] - start[1];
        const length = Math.sqrt(dx * dx + dy * dy);
        if (length === 0) {
            return;
        }
        const ux = dx / length;
        const uy = dy / length;
        const px = -uy;
        const py = ux;
        cr.moveTo(end[0] - ux * size + px * size * 0.55,
            end[1] - uy * size + py * size * 0.55);
        cr.lineTo(end[0], end[1]);
        cr.lineTo(end[0] - ux * size - px * size * 0.55,
            end[1] - uy * size - py * size * 0.55);
        cr.stroke();
    }

    _drawIconCurvedArrow(cr, mirrored) {
        let points = this._arcPoints(10, 10, 5, -Math.PI * 0.05, -Math.PI * 0.95, 16);
        if (mirrored) {
            points = points.map((point) => [20 - point[0], point[1]]);
        }
        this._drawIconPolyline(cr, points);
        const end = points[points.length - 1];
        this._drawIconArrowHead(cr, points[points.length - 3], end, 4.5);
    }

    _arcPoints(cx, cy, radius, startAngle, endAngle, steps) {
        const points = [];
        for (let i = 0; i <= steps; i++) {
            const angle = startAngle + (endAngle - startAngle) * (i / steps);
            points.push([cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)]);
        }
        return points;
    }

    _iconEllipse(cx, cy, rx, ry) {
        const points = [];
        const steps = 28;
        for (let i = 0; i <= steps; i++) {
            const angle = (2 * Math.PI * i) / steps;
            points.push([cx + rx * Math.cos(angle), cy + ry * Math.sin(angle)]);
        }
        return points;
    }

    // Places the toolbar and the canvas -------------------------------------

    // On a multi monitor setup the editor stays on one monitor: the one the
    // pointer is on, or the primary one. Stretching the canvas over two
    // screens would cut the screenshot in half.
    _monitorRect() {
        const display = global.display;
        let index = display.get_primary_monitor();

        try {
            const pointer = global.get_pointer();
            const pointerX = pointer[0];
            const pointerY = pointer[1];
            if (!isNaN(pointerX) && !isNaN(pointerY)) {
                for (let i = 0; i < display.get_n_monitors(); i++) {
                    const geometry = display.get_monitor_geometry(i);
                    if (pointerX >= geometry.x && pointerX < geometry.x + geometry.width
                        && pointerY >= geometry.y && pointerY < geometry.y + geometry.height) {
                        index = i;
                        break;
                    }
                }
            }
        } catch (e) {
            global.logError("Sabauda: could not detect the pointer monitor: " + e.message);
        }

        const geometry = display.get_monitor_geometry(index);
        return {
            x: geometry.x,
            y: geometry.y,
            width: geometry.width,
            height: geometry.height,
        };
    }

    _layout() {
        const monitor = this._monitorRect();
        this._monitor = monitor;

        this._dim.set_position(monitor.x, monitor.y);
        this._dim.set_size(monitor.width, monitor.height);

        // The floating toolbar is sized by its content and starts centered
        // near the top of the monitor. The user can drag it afterwards.
        const preferred = this._toolbar.get_preferred_size();
        this._toolbarWidth = preferred[2] || preferred[0] || 0;
        this._toolbarHeight = preferred[3] || preferred[1] || 0;
        this._toolbarWidth = Math.min(this._toolbarWidth, monitor.width - 16);
        this._toolbarX = monitor.x + Math.round((monitor.width - this._toolbarWidth) / 2);
        this._toolbarY = monitor.y + 12;
        this._toolbar.set_position(this._toolbarX, this._toolbarY);

        const margin = 24;
        const availableWidth = monitor.width - margin * 2;
        const availableHeight = monitor.height - TOOLBAR_TOP_RESERVE - margin;

        this._scale = Math.min(
            availableWidth / this._imageWidth,
            availableHeight / this._imageHeight
        );
        if (!isFinite(this._scale) || this._scale <= 0) {
            this._scale = 1;
        }

        const displayWidth = Math.round(this._imageWidth * this._scale);
        const displayHeight = Math.round(this._imageHeight * this._scale);
        const x = monitor.x + Math.round((monitor.width - displayWidth) / 2);
        const y = monitor.y + TOOLBAR_TOP_RESERVE
            + Math.round((availableHeight - displayHeight) / 2);

        this._canvasX = x;
        this._canvasY = y;
        this._drawingArea.set_position(x, y);
        this._drawingArea.set_size(displayWidth, displayHeight);
        this._drawingArea.queue_repaint();
    }

    _syncToolbarBounds() {
        if (!this._toolbar || !this._monitor) {
            return;
        }
        const width = this._toolbar.get_width();
        const height = this._toolbar.get_height();
        if (width > 0) {
            this._toolbarWidth = Math.min(width, this._monitor.width);
        }
        if (height > 0) {
            this._toolbarHeight = height;
        }
        const monitor = this._monitor;
        if (!this._toolbarMoved) {
            this._toolbarX = monitor.x + Math.round((monitor.width - this._toolbarWidth) / 2);
            this._toolbarY = monitor.y + 12;
        }
        this._toolbarX = Math.max(monitor.x,
            Math.min(monitor.x + monitor.width - this._toolbarWidth, this._toolbarX));
        this._toolbarY = Math.max(monitor.y,
            Math.min(monitor.y + monitor.height - this._toolbarHeight, this._toolbarY));
        this._toolbar.set_position(this._toolbarX, this._toolbarY);
    }

    // Rendering --------------------------------------------------------------

    _onRepaint() {
        const area = this._drawingArea;
        let cr = null;
        try {
            cr = area.get_context();
        } catch (e) {
            return;
        }
        if (!cr) {
            return;
        }

        cr.save();
        cr.setOperator(Cairo.Operator.CLEAR);
        cr.setSourceRGBA(0, 0, 0, 0);
        cr.paint();
        cr.restore();

        // The image and the annotations share one coordinate system: pixels
        // of the original screenshot. The canvas scale is applied by the
        // context, so the same code renders the preview and the export.
        cr.save();
        cr.scale(this._scale, this._scale);
        this._drawImage(cr);
        for (const annotation of this._annotations) {
            this._drawAnnotation(cr, annotation);
        }
        if (this._draft) {
            this._drawAnnotation(cr, this._draft);
        }
        if (this._selected && this._annotations.indexOf(this._selected) !== -1) {
            this._drawSelection(cr, this._selected);
        }
        cr.restore();
    }

    _drawSelection(cr, annotation) {
        const bounds = this._annotationBounds(annotation);
        if (!bounds) {
            return;
        }
        const pad = 4;
        cr.save();
        cr.setSourceRGBA(0.35, 0.68, 1.0, 0.95);
        cr.setLineWidth(1.6 / this._scale);
        cr.setDash([6 / this._scale, 4 / this._scale], 0);
        cr.rectangle(bounds.x - pad, bounds.y - pad,
            bounds.width + pad * 2, bounds.height + pad * 2);
        cr.stroke();
        cr.restore();

        if (annotation.type !== TOOL_TEXT) {
            const size = 9 / this._scale;
            for (const handle of this._handlesFor(annotation)) {
                cr.save();
                cr.setSourceRGBA(1.0, 1.0, 1.0, 1.0);
                cr.rectangle(handle.x - size / 2, handle.y - size / 2, size, size);
                cr.fillPreserve();
                cr.setSourceRGBA(0.2, 0.55, 1.0, 1.0);
                cr.setLineWidth(1.5 / this._scale);
                cr.stroke();
                cr.restore();
            }
        }
    }

    // Returns the draggable handles of an annotation in image coordinates.
    // Arrow and line have two handles at their ends; rectangles, ellipses
    // and the rectangular/elliptical blur areas have eight resize handles.
    _handlesFor(annotation) {
        if (!annotation) {
            return [];
        }
        if (annotation.points) {
            if ((annotation.type === TOOL_ARROW || annotation.type === TOOL_LINE)
                && annotation.points.length >= 2) {
                const first = annotation.points[0];
                const last = annotation.points[annotation.points.length - 1];
                return [
                    { id: "p0", x: first[0], y: first[1] },
                    { id: "p1", x: last[0], y: last[1] },
                ];
            }
            return [];
        }
        if (annotation.type !== TOOL_RECT && annotation.type !== TOOL_ELLIPSE
            && annotation.type !== TOOL_BLUR_RECT && annotation.type !== TOOL_BLUR_ELLIPSE) {
            return [];
        }
        const left = Math.min(annotation.x1, annotation.x2);
        const right = Math.max(annotation.x1, annotation.x2);
        const top = Math.min(annotation.y1, annotation.y2);
        const bottom = Math.max(annotation.y1, annotation.y2);
        const midX = (left + right) / 2;
        const midY = (top + bottom) / 2;
        return [
            { id: "nw", x: left, y: top },
            { id: "n", x: midX, y: top },
            { id: "ne", x: right, y: top },
            { id: "e", x: right, y: midY },
            { id: "se", x: right, y: bottom },
            { id: "s", x: midX, y: bottom },
            { id: "sw", x: left, y: bottom },
            { id: "w", x: left, y: midY },
        ];
    }

    _hitHandle(annotation, point) {
        const tolerance = 10 / this._scale;
        for (const handle of this._handlesFor(annotation)) {
            if (Math.abs(point[0] - handle.x) <= tolerance
                && Math.abs(point[1] - handle.y) <= tolerance) {
                return handle;
            }
        }
        return null;
    }

    _annVisibleWidth(annotation) {
        return annotation.width;
    }

    _annotationBounds(annotation) {
        if (annotation.points && annotation.points.length > 0) {
            let minX = Infinity;
            let minY = Infinity;
            let maxX = -Infinity;
            let maxY = -Infinity;
            const half = this._annVisibleWidth(annotation) / 2;
            for (const point of annotation.points) {
                minX = Math.min(minX, point[0] - half);
                minY = Math.min(minY, point[1] - half);
                maxX = Math.max(maxX, point[0] + half);
                maxY = Math.max(maxY, point[1] + half);
            }
            return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
        }
        if (annotation.type === TOOL_TEXT) {
            const layout = this._createTextLayout(annotation.text, annotation.fontSize);
            if (!layout) {
                return { x: annotation.x, y: annotation.y, width: 1, height: 1 };
            }
            const [width, height] = layout.get_pixel_size();
            return { x: annotation.x, y: annotation.y, width: width, height: height };
        }
        const x = Math.min(annotation.x1, annotation.x2);
        const y = Math.min(annotation.y1, annotation.y2);
        return {
            x: x,
            y: y,
            width: Math.abs(annotation.x2 - annotation.x1),
            height: Math.abs(annotation.y2 - annotation.y1),
        };
    }

    _drawImage(cr) {
        if (!this._pixbuf) {
            return;
        }
        Gdk.cairo_set_source_pixbuf(cr, this._pixbuf, 0, 0);
        cr.paint();
    }

    _drawAnnotation(cr, annotation) {
        const color = annotation.color;
        cr.setSourceRGBA(color[0], color[1], color[2], color[3]);
        cr.setLineWidth(annotation.width);
        cr.setLineCap(Cairo.LineCap.ROUND);
        cr.setLineJoin(Cairo.LineJoin.ROUND);

        switch (annotation.type) {
        case TOOL_RECT:
            cr.rectangle(annotation.x1, annotation.y1,
                annotation.x2 - annotation.x1, annotation.y2 - annotation.y1);
            cr.stroke();
            break;
        case TOOL_ELLIPSE:
            this._drawPolyline(cr, this._ellipsePoints(
                annotation.x1, annotation.y1, annotation.x2, annotation.y2));
            break;
        case TOOL_ARROW:
            this._drawPolyline(cr, annotation.points);
            this._drawArrowHead(cr, annotation.points, annotation.width);
            break;
        case TOOL_LINE:
        case TOOL_PEN:
            this._drawPolyline(cr, annotation.points);
            break;
        case TOOL_HIGHLIGHT:
            cr.setSourceRGBA(color[0], color[1], color[2], 0.35);
            this._drawPolyline(cr, annotation.points);
            break;
        case TOOL_TEXT:
            this._drawText(cr, annotation);
            break;
        case TOOL_BLUR_RECT:
        case TOOL_BLUR_ELLIPSE:
        case TOOL_BLUR_FINGER:
            this._drawBlur(cr, annotation);
            break;
        default:
            break;
        }
    }

    // Builds a blurred copy of the screenshot once. The image is scaled down
    // and back up with bilinear interpolation, which gives a soft blur
    // without external tools.
    _prepareBlurPixbuf() {
        if (this._blurPixbuf || !this._pixbuf) {
            return;
        }
        try {
            const smallWidth = Math.max(1, Math.round(this._imageWidth / 10));
            const smallHeight = Math.max(1, Math.round(this._imageHeight / 10));
            const small = this._pixbuf.scale_simple(smallWidth, smallHeight, GdkPixbuf.InterpType.BILINEAR);
            const midWidth = Math.max(1, Math.round(this._imageWidth / 3));
            const midHeight = Math.max(1, Math.round(this._imageHeight / 3));
            const mid = small.scale_simple(midWidth, midHeight, GdkPixbuf.InterpType.BILINEAR);
            this._blurPixbuf = mid.scale_simple(this._imageWidth, this._imageHeight, GdkPixbuf.InterpType.BILINEAR);
        } catch (e) {
            global.logError("Sabauda: could not build the blur layer: " + e.message);
            this._blurPixbuf = this._pixbuf;
        }
    }

    _drawBlur(cr, annotation) {
        this._prepareBlurPixbuf();
        if (!this._blurPixbuf) {
            return;
        }
        cr.save();
        cr.newPath();
        if (annotation.type === TOOL_BLUR_FINGER) {
            this._blurFingerPath(cr, annotation.points, annotation.width);
        } else if (annotation.type === TOOL_BLUR_ELLIPSE) {
            const points = this._ellipsePoints(annotation.x1, annotation.y1, annotation.x2, annotation.y2);
            cr.moveTo(points[0][0], points[0][1]);
            for (let i = 1; i < points.length; i++) {
                cr.lineTo(points[i][0], points[i][1]);
            }
            cr.closePath();
        } else {
            const left = Math.min(annotation.x1, annotation.x2);
            const top = Math.min(annotation.y1, annotation.y2);
            cr.rectangle(left, top,
                Math.abs(annotation.x2 - annotation.x1), Math.abs(annotation.y2 - annotation.y1));
        }
        cr.clip();
        Gdk.cairo_set_source_pixbuf(cr, this._blurPixbuf, 0, 0);
        cr.paint();
        cr.restore();
    }

    // The brush mask is a union of circles along the stroke. All circles use
    // the same winding direction, so a clip with the default winding rule
    // fills their union as one smooth thick stroke.
    _blurFingerPath(cr, points, width) {
        if (!points || points.length === 0) {
            return;
        }
        const radius = Math.max(1, width / 2);
        const step = Math.max(2, radius * 0.6);
        if (points.length === 1) {
            cr.newSubPath();
            cr.arc(points[0][0], points[0][1], radius, 0, 2 * Math.PI);
            return;
        }
        for (let i = 1; i < points.length; i++) {
            const a = points[i - 1];
            const b = points[i];
            const dx = b[0] - a[0];
            const dy = b[1] - a[1];
            const length = Math.sqrt(dx * dx + dy * dy);
            const count = Math.max(1, Math.ceil(length / step));
            const start = i === 1 ? 0 : 1;
            for (let j = start; j <= count; j++) {
                const t = j / count;
                const x = a[0] + dx * t;
                const y = a[1] + dy * t;
                cr.newSubPath();
                cr.arc(x, y, radius, 0, 2 * Math.PI);
            }
        }
    }

    // The ellipse is built as a polyline instead of cairo.arc() with a
    // scaled context: scaling the context would also scale the pen width.
    _ellipsePoints(x1, y1, x2, y2) {
        const cx = (x1 + x2) / 2;
        const cy = (y1 + y2) / 2;
        const rx = Math.abs(x2 - x1) / 2;
        const ry = Math.abs(y2 - y1) / 2;
        const steps = 64;
        const points = [];
        for (let i = 0; i <= steps; i++) {
            const angle = (2 * Math.PI * i) / steps;
            points.push([cx + rx * Math.cos(angle), cy + ry * Math.sin(angle)]);
        }
        return points;
    }

    _drawPolyline(cr, points) {
        if (!points || points.length === 0) {
            return;
        }
        cr.moveTo(points[0][0], points[0][1]);
        for (let i = 1; i < points.length; i++) {
            cr.lineTo(points[i][0], points[i][1]);
        }
        cr.stroke();
    }

    _drawArrowHead(cr, points, annotationWidth) {
        if (!points || points.length < 2) {
            return;
        }
        const end = points[points.length - 1];
        const previous = points[points.length - 2];
        const dx = end[0] - previous[0];
        const dy = end[1] - previous[1];
        const length = Math.sqrt(dx * dx + dy * dy);
        if (length === 0) {
            return;
        }
        const headSize = Math.max(12, annotationWidth * 4);
        const ux = dx / length;
        const uy = dy / length;
        const px = -uy;
        const py = ux;

        cr.moveTo(end[0], end[1]);
        cr.lineTo(end[0] - ux * headSize + px * headSize * 0.6,
            end[1] - uy * headSize + py * headSize * 0.6);
        cr.moveTo(end[0], end[1]);
        cr.lineTo(end[0] - ux * headSize - px * headSize * 0.6,
            end[1] - uy * headSize - py * headSize * 0.6);
        cr.stroke();
    }

    _drawText(cr, annotation) {
        const layout = this._createTextLayout(annotation.text, annotation.fontSize);
        if (!layout) {
            return;
        }
        cr.moveTo(annotation.x, annotation.y);
        PangoCairo.show_layout(cr, layout);
    }

    // The text layout is created on a scratch context whose transformation
    // matrix is the identity, so the metrics stay in screenshot pixels
    // whatever the canvas scale is.
    _createTextLayout(text, size) {
        if (!this._scratchContext) {
            const surface = new Cairo.ImageSurface(Cairo.Format.ARGB32, 1, 1);
            this._scratchContext = new Cairo.Context(surface);
        }
        const layout = PangoCairo.create_layout(this._scratchContext);
        layout.set_text(text, -1);

        const description = new Pango.FontDescription();
        description.set_family("Sans");
        // Pango measures in points, 1 point is 4/3 pixel at 96 dpi.
        description.set_size(Math.round(size * 0.75) * PANGO_SCALE);
        layout.set_font_description(description);

        return layout;
    }

    // Selection and hit testing ---------------------------------------------

    _distanceToSegment(point, start, end) {
        const dx = end[0] - start[0];
        const dy = end[1] - start[1];
        const lengthSquared = dx * dx + dy * dy;
        if (lengthSquared === 0) {
            return Math.sqrt((point[0] - start[0]) * (point[0] - start[0])
                + (point[1] - start[1]) * (point[1] - start[1]));
        }
        let t = ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / lengthSquared;
        t = Math.max(0, Math.min(1, t));
        const px = start[0] + t * dx;
        const py = start[1] + t * dy;
        return Math.sqrt((point[0] - px) * (point[0] - px) + (point[1] - py) * (point[1] - py));
    }

    _hitAnnotation(annotation, point) {
        const tolerance = 8 / this._scale + this._annVisibleWidth(annotation) / 2;

        if (annotation.points) {
            const points = annotation.type === TOOL_ARROW
                ? annotation.points.slice(-2)
                : annotation.points;
            for (let i = 1; i < points.length; i++) {
                if (this._distanceToSegment(point, points[i - 1], points[i]) <= tolerance) {
                    return true;
                }
            }
            if (points.length === 1) {
                const dx = point[0] - points[0][0];
                const dy = point[1] - points[0][1];
                return Math.sqrt(dx * dx + dy * dy) <= tolerance;
            }
            return false;
        }

        if (annotation.type === TOOL_TEXT) {
            const bounds = this._annotationBounds(annotation);
            return point[0] >= bounds.x - tolerance && point[0] <= bounds.x + bounds.width + tolerance
                && point[1] >= bounds.y - tolerance && point[1] <= bounds.y + bounds.height + tolerance;
        }

        const bounds = this._annotationBounds(annotation);
        return point[0] >= bounds.x - tolerance && point[0] <= bounds.x + bounds.width + tolerance
            && point[1] >= bounds.y - tolerance && point[1] <= bounds.y + bounds.height + tolerance;
    }

    _hitTest(point) {
        for (let i = this._annotations.length - 1; i >= 0; i--) {
            if (this._hitAnnotation(this._annotations[i], point)) {
                return this._annotations[i];
            }
        }
        return null;
    }

    _selectAnnotation(annotation, switchToSelectTool) {
        this._selected = annotation || null;
        if (annotation && annotation.type === TOOL_TEXT) {
            this._entry.set_text(annotation.text);
        }
        if (annotation && annotation.type !== TOOL_TEXT) {
            const factor = this._widthFactor(annotation.type);
            this._width = Math.max(MIN_WIDTH,
                Math.min(MAX_WIDTH, Math.round(annotation.width / factor)));
            this._syncWidthEntry();
        }
        if (annotation && switchToSelectTool) {
            this._tool = TOOL_SELECT;
            this._updateToolStates();
        }
        this._refreshObjectList();
        if (this._drawingArea) {
            this._drawingArea.queue_repaint();
        }
    }

    _shiftAnnotation(annotation, dx, dy) {
        if (dx === 0 && dy === 0) {
            return;
        }
        if (annotation.points) {
            for (const point of annotation.points) {
                point[0] += dx;
                point[1] += dy;
            }
            return;
        }
        if (annotation.type === TOOL_TEXT) {
            annotation.x += dx;
            annotation.y += dy;
            return;
        }
        annotation.x1 += dx;
        annotation.y1 += dy;
        annotation.x2 += dx;
        annotation.y2 += dy;
    }

    _startAnnotationDrag(annotation, point) {
        this._dragState = {
            mode: "move",
            annotation: annotation,
            lastX: point[0],
            lastY: point[1],
            moved: false,
        };
    }

    _startHandleDrag(annotation, handle, point) {
        // Normalize rectangle-like coordinates so the handle ids match
        // left/right and top/bottom consistently.
        if (!annotation.points) {
            if (annotation.x1 > annotation.x2) {
                const temp = annotation.x1;
                annotation.x1 = annotation.x2;
                annotation.x2 = temp;
            }
            if (annotation.y1 > annotation.y2) {
                const temp = annotation.y1;
                annotation.y1 = annotation.y2;
                annotation.y2 = temp;
            }
        }
        this._dragState = {
            mode: "handle",
            annotation: annotation,
            handleId: handle.id,
            lastX: point[0],
            lastY: point[1],
            moved: false,
        };
    }

    _applyHandleDrag(annotation, handleId, point) {
        if (annotation.points) {
            if (handleId === "p0") {
                annotation.points[0] = [point[0], point[1]];
            } else {
                annotation.points[annotation.points.length - 1] = [point[0], point[1]];
            }
            return;
        }
        if (handleId.indexOf("w") !== -1) {
            annotation.x1 = point[0];
        }
        if (handleId.indexOf("e") !== -1) {
            annotation.x2 = point[0];
        }
        if (handleId.indexOf("n") !== -1) {
            annotation.y1 = point[1];
        }
        if (handleId.indexOf("s") !== -1) {
            annotation.y2 = point[1];
        }
    }

    _moveAnnotationDrag(event) {
        if (!this._dragState) {
            return Clutter.EVENT_PROPAGATE;
        }
        const point = this._eventToImage(event);
        if (this._dragState.mode === "handle") {
            if (!this._dragState.moved) {
                this._pushUndo();
                this._dragState.moved = true;
            }
            this._applyHandleDrag(this._dragState.annotation, this._dragState.handleId, point);
            this._drawingArea.queue_repaint();
            return Clutter.EVENT_STOP;
        }
        const dx = point[0] - this._dragState.lastX;
        const dy = point[1] - this._dragState.lastY;
        if (dx === 0 && dy === 0) {
            return Clutter.EVENT_STOP;
        }
        if (!this._dragState.moved) {
            this._pushUndo();
            this._dragState.moved = true;
        }
        this._shiftAnnotation(this._dragState.annotation, dx, dy);
        this._dragState.lastX = point[0];
        this._dragState.lastY = point[1];
        this._drawingArea.queue_repaint();
        return Clutter.EVENT_STOP;
    }

    _endAnnotationDrag() {
        if (!this._dragState) {
            return Clutter.EVENT_PROPAGATE;
        }
        const moved = this._dragState.moved;
        this._dragState = null;
        if (moved) {
            this._refreshObjectList();
        }
        return Clutter.EVENT_STOP;
    }

    _deleteSelected() {
        if (!this._selected) {
            return;
        }
        this._deleteAnnotation(this._selected);
    }

    _deleteAnnotation(annotation) {
        const index = this._annotations.indexOf(annotation);
        if (index === -1) {
            return;
        }
        this._pushUndo();
        this._annotations.splice(index, 1);
        if (this._selected === annotation) {
            this._selected = null;
        }
        this._refreshObjectList();
        this._drawingArea.queue_repaint();
    }

    // Interaction ------------------------------------------------------------

    _eventToImage(event) {
        const [stageX, stageY] = event.get_coords();
        return [
            Math.round((stageX - this._canvasX) / this._scale),
            Math.round((stageY - this._canvasY) / this._scale),
        ];
    }

    _onPress(event) {
        const point = this._eventToImage(event);

        if (this._tool === TOOL_SELECT) {
            // Resize and endpoint handles win over the object body, so a
            // handle on an edge of the selection box stays easy to grab.
            if (this._selected && this._annotations.indexOf(this._selected) !== -1) {
                const handle = this._hitHandle(this._selected, point);
                if (handle) {
                    this._startHandleDrag(this._selected, handle, point);
                    return Clutter.EVENT_STOP;
                }
            }
            const hit = this._hitTest(point);
            if (hit) {
                this._selectAnnotation(hit, false);
                this._startAnnotationDrag(hit, point);
            } else {
                this._selectAnnotation(null);
            }
            return Clutter.EVENT_STOP;
        }

        if (this._tool === TOOL_TEXT) {
            if (this._selected) {
                this._selectAnnotation(null);
            }
            const text = this._entry.get_text().trim();
            if (text) {
                // The text is already typed: place it right away and clear
                // the field so the next click does not place it again.
                this._addTextAnnotation(point, text);
                this._entry.set_text("");
            } else {
                this._textAnchor = point;
                this._entry.grab_key_focus();
            }
            return Clutter.EVENT_STOP;
        }

        if (this._selected) {
            this._selectAnnotation(null);
        }

        if (this._tool === TOOL_LINE || this._tool === TOOL_ARROW) {
            this._draft = {
                type: this._tool,
                color: this._color.slice(),
                width: this._width,
                straight: true,
                points: [point, point],
            };
        } else if (this._tool === TOOL_PEN) {
            this._draft = {
                type: this._tool,
                color: this._color.slice(),
                width: this._width,
                points: [point, point],
            };
        } else if (this._tool === TOOL_HIGHLIGHT) {
            this._draft = {
                type: this._tool,
                color: this._color.slice(),
                width: this._width * HIGHLIGHT_WIDTH_FACTOR,
                points: [point, point],
            };
        } else if (this._tool === TOOL_BLUR_FINGER) {
            this._draft = {
                type: this._tool,
                color: this._color.slice(),
                width: this._width * BLUR_FINGER_WIDTH_FACTOR,
                points: [point, point],
            };
        } else {
            this._draft = {
                type: this._tool,
                color: this._color.slice(),
                width: this._width,
                x1: point[0],
                y1: point[1],
                x2: point[0],
                y2: point[1],
            };
        }
        this._drawingArea.queue_repaint();
        return Clutter.EVENT_STOP;
    }

    _onMotion(event) {
        if (!this._draft || this._dragState) {
            return Clutter.EVENT_PROPAGATE;
        }
        return this._updateDraft(event);
    }

    _updateDraft(event) {
        const point = this._eventToImage(event);

        if (this._draft.points) {
            if (this._draft.straight) {
                this._draft.points[1] = point;
            } else {
                const last = this._draft.points[this._draft.points.length - 1];
                if (Math.abs(last[0] - point[0]) + Math.abs(last[1] - point[1]) < 2) {
                    return Clutter.EVENT_PROPAGATE;
                }
                this._draft.points.push(point);
            }
        } else {
            this._draft.x2 = point[0];
            this._draft.y2 = point[1];
        }
        this._drawingArea.queue_repaint();
        return Clutter.EVENT_PROPAGATE;
    }

    _onRelease(event) {
        if (!this._draft || this._dragState) {
            return Clutter.EVENT_PROPAGATE;
        }
        return this._finishDraft();
    }

    _finishDraft() {
        const draft = this._draft;
        this._draft = null;

        if (draft.points) {
            if (draft.points.length < 2
                || (draft.straight
                    && Math.abs(draft.points[1][0] - draft.points[0][0]) < 2
                    && Math.abs(draft.points[1][1] - draft.points[0][1]) < 2)) {
                this._drawingArea.queue_repaint();
                return Clutter.EVENT_STOP;
            }
        } else if (Math.abs(draft.x2 - draft.x1) < 2 && Math.abs(draft.y2 - draft.y1) < 2) {
            this._drawingArea.queue_repaint();
            return Clutter.EVENT_STOP;
        }

        this._pushUndo();
        this._annotations.push(draft);
        this._refreshObjectList();
        this._drawingArea.queue_repaint();
        return Clutter.EVENT_STOP;
    }

    _isTextInputFocused() {
        let focused = null;
        try {
            focused = global.stage.get_key_focus();
        } catch (e) {
            return false;
        }
        let current = focused;
        while (current) {
            if (current instanceof St.Entry) {
                return true;
            }
            current = current.get_parent();
        }
        return false;
    }

    _onKeyPress(event) {
        const symbol = event.get_key_symbol();
        const state = event.get_state();
        const ctrl = (state & Clutter.ModifierType.CONTROL_MASK) !== 0;

        if (symbol === Clutter.KEY_Escape) {
            if (this._activePopup) {
                this._closePopups();
                return Clutter.EVENT_STOP;
            }
            this._cancel();
            return Clutter.EVENT_STOP;
        }

        const typing = this._isTextInputFocused();
        if (!typing && (symbol === Clutter.KEY_Delete || symbol === Clutter.KEY_BackSpace)) {
            if (this._selected) {
                this._deleteSelected();
                return Clutter.EVENT_STOP;
            }
        }
        if (typing) {
            return Clutter.EVENT_PROPAGATE;
        }

        if (ctrl && (symbol === Clutter.KEY_z || symbol === Clutter.KEY_Z)) {
            this._undo();
            return Clutter.EVENT_STOP;
        }
        if (ctrl && (symbol === Clutter.KEY_y || symbol === Clutter.KEY_Y)) {
            this._redo();
            return Clutter.EVENT_STOP;
        }
        if (symbol === Clutter.KEY_Return || symbol === Clutter.KEY_KP_Enter) {
            this._commitText();
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _commitText() {
        const text = this._entry.get_text().trim();

        // Enter updates the selected text annotation instead of adding a new
        // one, so the text of an existing object can be edited.
        if (this._selected && this._selected.type === TOOL_TEXT) {
            if (text && text !== this._selected.text) {
                this._pushUndo();
                this._selected.text = text;
                this._refreshObjectList();
                this._drawingArea.queue_repaint();
            }
            this._textAnchor = null;
            return;
        }

        if (!this._textAnchor) {
            return;
        }
        if (!text) {
            return;
        }
        this._addTextAnnotation(this._textAnchor, text);
        this._entry.set_text("");
        this._textAnchor = null;
    }

    _addTextAnnotation(point, text) {
        this._pushUndo();
        this._annotations.push({
            type: TOOL_TEXT,
            color: this._color.slice(),
            width: this._width,
            x: point[0],
            y: point[1],
            text: text,
            fontSize: this._fontSize,
        });
        this._refreshObjectList();
        this._drawingArea.queue_repaint();
    }

    // History ----------------------------------------------------------------

    _cloneAnnotations() {
        return this._annotations.map((annotation) => JSON.parse(JSON.stringify(annotation)));
    }

    _pushUndo() {
        this._undoStack.push(this._cloneAnnotations());
        this._redoStack = [];
    }

    _restoreSelection() {
        if (this._selected && this._annotations.indexOf(this._selected) === -1) {
            this._selected = null;
        }
        this._refreshObjectList();
        this._drawingArea.queue_repaint();
    }

    _undo() {
        if (this._undoStack.length === 0) {
            return;
        }
        this._redoStack.push(this._cloneAnnotations());
        this._annotations = this._undoStack.pop();
        this._restoreSelection();
    }

    _redo() {
        if (this._redoStack.length === 0) {
            return;
        }
        this._undoStack.push(this._cloneAnnotations());
        this._annotations = this._redoStack.pop();
        this._restoreSelection();
    }

    _clear() {
        if (this._annotations.length === 0) {
            return;
        }
        this._pushUndo();
        this._annotations = [];
        this._selected = null;
        this._refreshObjectList();
        this._drawingArea.queue_repaint();
    }

    // Saving and closing -----------------------------------------------------

    _save() {
        try {
            this._export(this._path);
        } catch (e) {
            global.logError("Sabauda: could not save the annotated screenshot: " + e.message);
            Main.notify(_("Could not save annotated screenshot"), e.message);
            return;
        }
        this._finish({ saved: true, path: this._path });
    }

    // Renders the image plus the annotations at the original resolution and
    // writes the result as a PNG. The result goes to a temporary file first
    // and is moved over the target, so a failed render keeps the original.
    _export(targetPath) {
        const surface = new Cairo.ImageSurface(Cairo.Format.ARGB32, this._imageWidth, this._imageHeight);
        const cr = new Cairo.Context(surface);

        this._drawImage(cr);
        for (const annotation of this._annotations) {
            this._drawAnnotation(cr, annotation);
        }
        surface.flush();

        const temporaryPath = targetPath + ".sabauda-tmp.png";
        try {
            surface.writeToPNG(temporaryPath);
        } catch (e) {
            GLib.unlink(temporaryPath);
            throw e;
        }
        // The annotated image replaces the original only when the render
        // succeeded; the original screenshot is never lost.
        try {
            if (GLib.rename(temporaryPath, targetPath) !== 0) {
                throw new Error(_("Could not replace the original screenshot."));
            }
        } catch (e) {
            GLib.unlink(temporaryPath);
            throw e;
        }
    }

    // Public method used by the applet when it is removed from the panel.
    close() {
        this._cancel();
    }

    _cancel() {
        this._finish({ saved: false, cancelled: true });
    }

    _finish(result) {
        if (this._finished) {
            return;
        }
        this._finished = true;

        Main.popModal(this._group);
        this._group.hide();

        const resolve = this._resolve;
        this._resolve = null;
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._destroy();
            return GLib.SOURCE_REMOVE;
        });
        if (resolve) {
            resolve(result);
        }
    }

    _destroy() {
        if (this._group) {
            this._group.destroy();
            this._group = null;
        }
    }
};
