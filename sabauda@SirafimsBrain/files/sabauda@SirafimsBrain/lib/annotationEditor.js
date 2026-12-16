// Annotation editor for Sabauda.
//
// A modal, full screen overlay that shows the captured image and lets the
// user draw on it: rectangle, ellipse, arrow, freehand line, highlighter
// and text. Everything is rendered with Cairo (GdkPixbuf for the background,
// Pango for text) and St for the overlay widgets, so the editor needs no
// external tool and no additional package: it runs inside the Cinnamon
// process with the typelibs that Cinnamon already ships.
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
const TOOLBAR_HEIGHT = 108;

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

        this._toolbar = new St.BoxLayout({
            vertical: true,
            style: "padding: 6px; spacing: 6px;",
        });
        this._group.add_actor(this._toolbar);
        this._buildToolbar();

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

        this._group.connect("key-press-event", (actor, event) => this._onKeyPress(event));

        this._layout();
    }

    _buildToolbar() {
        const toolsRow = new St.BoxLayout({ vertical: false, style: "spacing: 4px;" });
        const actionRow = new St.BoxLayout({ vertical: false, style: "spacing: 4px;" });
        this._toolbar.add_child(toolsRow);
        this._toolbar.add_child(actionRow);

        const tools = [
            [TOOL_RECT, _("Rectangle")],
            [TOOL_ELLIPSE, _("Ellipse")],
            [TOOL_ARROW, _("Arrow")],
            [TOOL_LINE, _("Line")],
            [TOOL_HIGHLIGHT, _("Highlight")],
            [TOOL_TEXT, _("Text")],
        ];

        this._toolButtons = {};
        for (const [tool, label] of tools) {
            const button = new St.Button({
                label: label,
                style: "padding: 2px 8px;",
            });
            button.connect("clicked", () => {
                this._tool = tool;
                this._updateToolStates();
            });
            this._toolButtons[tool] = button;
            toolsRow.add_child(button);
        }
        this._updateToolStates();

        toolsRow.add_child(new St.Widget({ style: "width: 10px;" }));

        this._colorButtons = [];
        for (const color of COLORS) {
            const button = new St.Button({
                style: "width: 22px; height: 22px; border-radius: 5px;",
            });
            button.connect("clicked", () => {
                this._color = color.rgba;
                this._updateColorStates();
            });
            this._colorButtons.push({ button: button, color: color });
            toolsRow.add_child(button);
        }
        this._updateColorStates();

        this._entry = new St.Entry({
            style: "width: 180px;",
            hint_text: _("Text to add"),
        });
        this._entry.connect("key-press-event", (actor, event) => this._onKeyPress(event));
        actionRow.add_child(this._entry);

        const undo = new St.Button({ label: _("Undo"), style: "padding: 2px 8px;" });
        undo.connect("clicked", () => this._undo());
        actionRow.add_child(undo);

        const redo = new St.Button({ label: _("Redo"), style: "padding: 2px 8px;" });
        redo.connect("clicked", () => this._redo());
        actionRow.add_child(redo);

        const clear = new St.Button({ label: _("Clear"), style: "padding: 2px 8px;" });
        clear.connect("clicked", () => this._clear());
        actionRow.add_child(clear);

        actionRow.add_child(new St.Widget({ style: "width: 10px;" }));

        const save = new St.Button({ label: _("Save"), style: "padding: 2px 12px;" });
        save.connect("clicked", () => this._save());
        actionRow.add_child(save);

        const cancel = new St.Button({ label: _("Cancel"), style: "padding: 2px 12px;" });
        cancel.connect("clicked", () => this._cancel());
        actionRow.add_child(cancel);
    }

    _colorStyle(color, selected) {
        const rgb = "rgb(" + Math.round(color[0] * 255) + ","
            + Math.round(color[1] * 255) + ","
            + Math.round(color[2] * 255) + ")";
        return "width: 22px; height: 22px; border-radius: 5px; background-color: " + rgb + ";"
            + (selected ? " border: 2px solid rgb(255, 255, 255);" : "");
    }

    _updateToolStates() {
        for (const tool of Object.keys(this._toolButtons)) {
            const button = this._toolButtons[tool];
            const active = tool === this._tool;
            button.set_style("padding: 2px 8px;"
                + (active ? " background-color: rgba(52, 152, 219, 0.45);" : ""));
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

    // Places the toolbar and the canvas -------------------------------------

    // On a multi monitor setup the editor stays on one monitor: the one the
    // pointer is on, or the primary one. Stretching the canvas over two
    // screens would cut the screenshot in half.
    _monitorRect() {
        const display = global.display;
        let index = display.get_primary_monitor();

        try {
            const pointer = global.get_pointer();
            if (pointer) {
                const parts = pointer.split(",");
                const pointerX = parseFloat(parts[0]);
                const pointerY = parseFloat(parts[1]);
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

        this._dim.set_position(monitor.x, monitor.y);
        this._dim.set_size(monitor.width, monitor.height);

        this._toolbar.set_position(monitor.x + 12, monitor.y + 12);
        this._toolbar.set_size(monitor.width - 24, TOOLBAR_HEIGHT);

        const margin = 24;
        const availableWidth = monitor.width - margin * 2;
        const availableHeight = monitor.height - TOOLBAR_HEIGHT - margin * 3;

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
        const y = monitor.y + TOOLBAR_HEIGHT + margin
            + Math.round((availableHeight - displayHeight) / 2);

        this._canvasX = x;
        this._canvasY = y;
        this._drawingArea.set_position(x, y);
        this._drawingArea.set_size(displayWidth, displayHeight);
        this._drawingArea.queue_repaint();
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

        if (this._tool === TOOL_LINE || this._tool === TOOL_ARROW || this._tool === TOOL_HIGHLIGHT) {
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
            const last = this._draft.points[this._draft.points.length - 1];
            if (Math.abs(last[0] - point[0]) + Math.abs(last[1] - point[1]) < 2) {
                return Clutter.EVENT_PROPAGATE;
            }
            this._draft.points.push(point);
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
            if (draft.points.length < 2) {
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
