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
// monitor with the mouse without leaving the editor.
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

const TOOL_RECT = "rect";
const TOOL_ELLIPSE = "ellipse";
const TOOL_ARROW = "arrow";
const TOOL_LINE = "line";
const TOOL_PEN = "pen";
const TOOL_HIGHLIGHT = "highlight";
const TOOL_TEXT = "text";

const COLORS = [
    { name: "red", rgba: [0.87, 0.17, 0.17, 1.0] },
    { name: "orange", rgba: [0.96, 0.62, 0.11, 1.0] },
    { name: "yellow", rgba: [0.93, 0.83, 0.21, 1.0] },
    { name: "green", rgba: [0.19, 0.76, 0.47, 1.0] },
    { name: "blue", rgba: [0.11, 0.44, 0.85, 1.0] },
    { name: "white", rgba: [1.0, 1.0, 1.0, 1.0] },
];

const DEFAULT_WIDTH = 4;
const DEFAULT_FONT_SIZE = 32;
const ICON_BOX = 20;
const TOOLBAR_TOP_RESERVE = 76;

var AnnotationEditor = class AnnotationEditor {
    constructor(options = {}) {
        this._path = options.path || "";
        this._annotations = [];
        this._undoStack = [];
        this._redoStack = [];
        this._tool = TOOL_RECT;
        this._color = COLORS[0].rgba;
        if (options.color && options.color.length >= 3) {
            this._color = [options.color[0], options.color[1], options.color[2], 1.0];
        }
        this._width = DEFAULT_WIDTH;
        this._fontSize = DEFAULT_FONT_SIZE;
        this._draft = null;
        this._textAnchor = null;
        this._pixbuf = null;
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

        this._toolbar = new St.BoxLayout({
            vertical: false,
            reactive: true,
            style: "padding: 5px 6px; spacing: 3px; background-color: rgba(24, 24, 24, 0.94); border: 1px solid rgba(255, 255, 255, 0.18); border-radius: 10px;",
        });
        this._group.add_actor(this._toolbar);
        this._buildToolbar();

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

        const tools = [
            [TOOL_RECT, _("Rectangle"), "rect"],
            [TOOL_ELLIPSE, _("Ellipse"), "ellipse"],
            [TOOL_ARROW, _("Arrow"), "arrow"],
            [TOOL_LINE, _("Line"), "line"],
            [TOOL_PEN, _("Freehand line"), "pen"],
            [TOOL_HIGHLIGHT, _("Highlight"), "highlight"],
            [TOOL_TEXT, _("Text"), "text"],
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

        const colorLabels = [
            _("Red"), _("Orange"), _("Yellow"),
            _("Green"), _("Blue"), _("White"),
        ];
        this._colorButtons = [];
        for (let i = 0; i < COLORS.length; i++) {
            const color = COLORS[i];
            const button = new St.Button({
                style: this._colorStyle(color.rgba, false),
            });
            button.connect("clicked", () => {
                this._color = color.rgba;
                this._updateColorStates();
            });
            this._makeTooltip(button, colorLabels[i]);
            this._colorButtons.push({ button: button, color: color });
            this._toolbar.add_child(button);
        }
        this._updateColorStates();

        this._toolbar.add_child(this._makeSeparator());

        this._makeIconButton("undo", _("Undo"), () => this._undo());
        this._makeIconButton("redo", _("Redo"), () => this._redo());
        this._makeIconButton("trash", _("Clear all"), () => this._clear());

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

    _colorStyle(color, selected) {
        const rgb = "rgb(" + Math.round(color[0] * 255) + ","
            + Math.round(color[1] * 255) + ","
            + Math.round(color[2] * 255) + ")";
        return "padding: 0; width: 18px; height: 18px; border-radius: 11px; background-color: " + rgb + ";"
            + (selected ? " border: 2px solid rgb(255, 255, 255);" : " border: 2px solid rgba(255, 255, 255, 0.0);");
    }

    _updateToolStates() {
        for (const tool of Object.keys(this._toolButtons)) {
            const entry = this._toolButtons[tool];
            entry.selected = tool === this._tool;
            entry.apply();
        }
    }

    _updateColorStates() {
        for (const entry of this._colorButtons) {
            const selected = entry.color.rgba[0] === this._color[0]
                && entry.color.rgba[1] === this._color[1]
                && entry.color.rgba[2] === this._color[2];
            entry.button.set_style(this._colorStyle(entry.color.rgba, selected));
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
        if (!this._draggingToolbar) {
            return Clutter.EVENT_PROPAGATE;
        }
        const type = event.type();
        if (type === Clutter.EventType.MOTION) {
            return this._moveToolbarDrag(event);
        }
        if (type === Clutter.EventType.BUTTON_RELEASE) {
            return this._endToolbarDrag();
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
        cr.restore();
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
        default:
            break;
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

        if (this._tool === TOOL_TEXT) {
            const text = this._entry.get_text().trim();
            if (text) {
                // The text is already typed: place it right away.
                this._addTextAnnotation(point, text);
            } else {
                this._textAnchor = point;
                this._entry.grab_key_focus();
            }
            return Clutter.EVENT_STOP;
        }

        if (this._tool === TOOL_LINE || this._tool === TOOL_ARROW) {
            this._draft = {
                type: this._tool,
                color: this._color.slice(),
                width: this._width,
                straight: true,
                points: [point, point],
            };
        } else if (this._tool === TOOL_PEN || this._tool === TOOL_HIGHLIGHT) {
            this._draft = {
                type: this._tool,
                color: this._color.slice(),
                width: this._tool === TOOL_HIGHLIGHT ? this._width * 6 : this._width,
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
        if (!this._draft) {
            return Clutter.EVENT_PROPAGATE;
        }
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
        if (!this._draft) {
            return Clutter.EVENT_PROPAGATE;
        }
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
        this._drawingArea.queue_repaint();
        return Clutter.EVENT_STOP;
    }

    _onKeyPress(event) {
        const symbol = event.get_key_symbol();
        const state = event.get_state();
        const ctrl = (state & Clutter.ModifierType.CONTROL_MASK) !== 0;

        if (symbol === Clutter.KEY_Escape) {
            this._cancel();
            return Clutter.EVENT_STOP;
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
        if (!this._textAnchor) {
            return;
        }
        const text = this._entry.get_text().trim();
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
        this._drawingArea.queue_repaint();
    }

    // History ----------------------------------------------------------------

    _pushUndo() {
        this._undoStack.push(this._annotations.slice());
        this._redoStack = [];
    }

    _undo() {
        if (this._undoStack.length === 0) {
            return;
        }
        this._redoStack.push(this._annotations.slice());
        this._annotations = this._undoStack.pop();
        this._drawingArea.queue_repaint();
    }

    _redo() {
        if (this._redoStack.length === 0) {
            return;
        }
        this._undoStack.push(this._annotations.slice());
        this._annotations = this._redoStack.pop();
        this._drawingArea.queue_repaint();
    }

    _clear() {
        if (this._annotations.length === 0) {
            return;
        }
        this._pushUndo();
        this._annotations = [];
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
