// Modal area-selection overlay for the "area" capture mode.
// Returns a rectangle in Clutter stage units, or null when the user cancels.

const Clutter = imports.gi.Clutter;
const GLib = imports.gi.GLib;
const St = imports.gi.St;
const Cinnamon = imports.gi.Cinnamon;
const Main = imports.ui.main;

let _ = function(str) {
    return str;
};

function setGettext(translate) {
    _ = translate;
}

var AreaSelector = class AreaSelector {
    constructor() {
        this._startX = -1;
        this._startY = -1;
        this._lastX = 0;
        this._lastY = 0;
        this._dragging = false;
        this._finished = false;
        this._resolve = null;
        this._build();
    }

    _build() {
        this._group = new St.Widget({
            visible: false,
            reactive: true,
            x: 0,
            y: 0,
            layout_manager: new Clutter.FixedLayout(),
        });
        Main.uiGroup.add_actor(this._group);
        this._group.add_constraint(new Clutter.BindConstraint({
            source: global.stage,
            coordinate: Clutter.BindCoordinate.ALL,
        }));

        const dimColor = new Clutter.Color({ red: 0, green: 0, blue: 0, alpha: 110 });
        this._top = new Clutter.Rectangle({ color: dimColor });
        this._bottom = new Clutter.Rectangle({ color: dimColor });
        this._left = new Clutter.Rectangle({ color: dimColor });
        this._right = new Clutter.Rectangle({ color: dimColor });
        this._group.add_actor(this._top);
        this._group.add_actor(this._bottom);
        this._group.add_actor(this._left);
        this._group.add_actor(this._right);

        this._rubberband = new Clutter.Rectangle({
            color: new Clutter.Color({ red: 0, green: 0, blue: 0, alpha: 0 }),
            has_border: true,
            border_width: 1,
            border_color: new Clutter.Color({ red: 255, green: 255, blue: 255, alpha: 255 }),
        });
        this._group.add_actor(this._rubberband);

        this._group.connect("button-press-event", (actor, event) => this._onPress(event));
        this._group.connect("motion-event", (actor, event) => this._onMotion(event));
        this._group.connect("button-release-event", (actor, event) => this._onRelease(event));
        this._group.connect("key-press-event", (actor, event) => this._onKeyPress(event));
    }

    open() {
        return new Promise((resolve, reject) => {
            if (!Main.pushModal(this._group)) {
                this._destroy();
                reject(new Error(_("Could not start area selection.")));
                return;
            }
            this._resolve = resolve;
            this._startX = -1;
            this._startY = -1;
            this._lastX = 0;
            this._lastY = 0;
            this._dragging = false;
            this._finished = false;

            this._applyGeometry({ x: 0, y: 0, width: 0, height: 0 });
            global.set_cursor(Cinnamon.Cursor.CROSSHAIR);
            Main.uiGroup.set_child_above_sibling(this._group, null);
            this._group.show();
            this._group.grab_key_focus();
        });
    }

    _geometry() {
        return {
            x: Math.min(this._startX, this._lastX),
            y: Math.min(this._startY, this._lastY),
            width: Math.abs(this._lastX - this._startX),
            height: Math.abs(this._lastY - this._startY),
        };
    }

    _applyGeometry(rect) {
        const stageWidth = global.stage.width;
        const stageHeight = global.stage.height;

        this._rubberband.set_position(rect.x, rect.y);
        this._rubberband.set_size(rect.width, rect.height);

        this._top.set_position(0, 0);
        this._top.set_size(stageWidth, rect.y);

        this._bottom.set_position(0, rect.y + rect.height);
        this._bottom.set_size(stageWidth, Math.max(0, stageHeight - (rect.y + rect.height)));

        this._left.set_position(0, rect.y);
        this._left.set_size(rect.x, rect.height);

        this._right.set_position(rect.x + rect.width, rect.y);
        this._right.set_size(Math.max(0, stageWidth - (rect.x + rect.width)), rect.height);
    }

    _onPress(event) {
        if (this._dragging) {
            return Clutter.EVENT_STOP;
        }
        const [x, y] = event.get_coords();
        this._startX = Math.floor(x);
        this._startY = Math.floor(y);
        this._lastX = this._startX;
        this._lastY = this._startY;
        this._dragging = true;
        this._applyGeometry(this._geometry());
        return Clutter.EVENT_STOP;
    }

    _onMotion(event) {
        if (!this._dragging) {
            return Clutter.EVENT_PROPAGATE;
        }
        const [x, y] = event.get_coords();
        this._lastX = Math.floor(x);
        this._lastY = Math.floor(y);
        this._applyGeometry(this._geometry());
        return Clutter.EVENT_PROPAGATE;
    }

    _onRelease(event) {
        if (!this._dragging) {
            return Clutter.EVENT_STOP;
        }
        const [x, y] = event.get_coords();
        this._lastX = Math.floor(x);
        this._lastY = Math.floor(y);
        this._dragging = false;
        const rect = this._geometry();
        this._finish(rect.width > 0 && rect.height > 0 ? rect : null);
        return Clutter.EVENT_STOP;
    }

    _onKeyPress(event) {
        if (event.get_key_symbol() === Clutter.KEY_Escape) {
            this._finish(null);
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _finish(result) {
        if (this._finished) {
            return;
        }
        this._finished = true;
        this._dragging = false;
        Main.popModal(this._group);
        global.unset_cursor();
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
}
