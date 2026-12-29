// Modal monitor-selection overlay for the "monitor" capture mode.
// Shows every monitor of the stage, highlights the one under the pointer
// and returns its rectangle in Clutter stage units, or null when the user
// cancels. With a single monitor the rectangle is returned directly.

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

const DIM_STYLE = "background-color: rgba(0, 0, 0, 0.45);";
const MONITOR_STYLE = "background-color: rgba(0, 0, 0, 0.25);"
    + " border: 2px solid rgba(255, 255, 255, 0.85);"
    + " border-radius: 6px;";
const HIGHLIGHT_STYLE = "background-color: rgba(255, 255, 255, 0.28);"
    + " border: 3px solid #ffffff;"
    + " border-radius: 6px;";
const LABEL_STYLE = "font-size: 16px; font-weight: bold; color: #ffffff;"
    + " background-color: rgba(0, 0, 0, 0.65);"
    + " padding: 8px 16px; border-radius: 8px;";

var MonitorSelector = class MonitorSelector {
    constructor() {
        this._monitors = [];
        this._entries = [];
        this._highlighted = -1;
        this._group = null;
        this._resolve = null;
        this._finished = false;
    }

    _rectFor(monitor) {
        return { x: monitor.x, y: monitor.y, width: monitor.width, height: monitor.height };
    }

    _monitorAt(x, y) {
        for (let i = 0; i < this._monitors.length; i++) {
            const monitor = this._monitors[i];
            if (x >= monitor.x && x < monitor.x + monitor.width
                && y >= monitor.y && y < monitor.y + monitor.height) {
                return i;
            }
        }
        return -1;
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

        this._background = new St.Widget({ style: DIM_STYLE });
        this._group.add_actor(this._background);

        this._entries = [];
        for (let i = 0; i < this._monitors.length; i++) {
            const monitor = this._monitors[i];
            const area = new St.Widget({ style: MONITOR_STYLE });
            area.set_position(monitor.x, monitor.y);
            area.set_size(monitor.width, monitor.height);
            this._group.add_actor(area);

            const label = new St.Label({
                text: _("Monitor %d (%d×%d)").format(i + 1, monitor.width, monitor.height),
                style: LABEL_STYLE,
            });
            const holder = new St.Bin({
                x_align: St.Align.MIDDLE,
                y_align: St.Align.MIDDLE,
                reactive: false,
            });
            holder.set_position(monitor.x, monitor.y);
            holder.set_size(monitor.width, monitor.height);
            holder.set_child(label);
            this._group.add_actor(holder);

            this._entries.push({ area, holder });
        }

        this._group.connect("button-press-event", (actor, event) => this._onPress(event));
        this._group.connect("motion-event", (actor, event) => this._onMotion(event));
        this._group.connect("key-press-event", (actor, event) => this._onKeyPress(event));
    }

    open() {
        return new Promise((resolve, reject) => {
            this._resolve = resolve;
            this._finished = false;
            this._highlighted = -1;
            this._monitors = Main.layoutManager.monitors.slice();
            if (this._monitors.length === 0) {
                this._resolve = null;
                reject(new Error(_("No monitors were found.")));
                return;
            }
            if (this._monitors.length === 1) {
                const rect = this._rectFor(this._monitors[0]);
                this._resolve = null;
                resolve(rect);
                return;
            }

            this._build();
            if (!Main.pushModal(this._group)) {
                this._destroy();
                this._resolve = null;
                reject(new Error(_("Could not start monitor selection.")));
                return;
            }

            const stageWidth = global.stage.width;
            const stageHeight = global.stage.height;
            this._background.set_position(0, 0);
            this._background.set_size(stageWidth, stageHeight);

            global.set_cursor(Cinnamon.Cursor.POINTING_HAND);
            Main.uiGroup.set_child_above_sibling(this._group, null);
            this._group.show();
            this._group.grab_key_focus();

            const [px, py] = global.get_pointer();
            let initial = this._monitorAt(px, py);
            if (initial < 0) {
                const primary = Main.layoutManager.primaryIndex;
                initial = this._monitors.findIndex((monitor) => monitor.index === primary);
                if (initial < 0) {
                    initial = 0;
                }
            }
            this._setHighlighted(initial);
        });
    }

    _setHighlighted(position) {
        if (this._highlighted === position) {
            return;
        }
        this._highlighted = position;
        for (let i = 0; i < this._entries.length; i++) {
            this._entries[i].area.set_style(i === position ? HIGHLIGHT_STYLE : MONITOR_STYLE);
        }
    }

    _onPress(event) {
        let button = 0;
        try {
            button = event.get_button();
        } catch (e) {
            button = 1;
        }
        if (button !== 1) {
            this._finish(null);
            return Clutter.EVENT_STOP;
        }
        const [x, y] = event.get_coords();
        const position = this._monitorAt(x, y);
        if (position < 0) {
            return Clutter.EVENT_STOP;
        }
        this._finish(this._rectFor(this._monitors[position]));
        return Clutter.EVENT_STOP;
    }

    _onMotion(event) {
        const [x, y] = event.get_coords();
        this._setHighlighted(this._monitorAt(x, y));
        return Clutter.EVENT_PROPAGATE;
    }

    _onKeyPress(event) {
        const symbol = event.get_key_symbol();
        if (symbol === Clutter.KEY_Escape) {
            this._finish(null);
            return Clutter.EVENT_STOP;
        }
        if ((symbol === Clutter.KEY_Return || symbol === Clutter.KEY_KP_Enter)
            && this._highlighted >= 0) {
            this._finish(this._rectFor(this._monitors[this._highlighted]));
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _finish(result) {
        if (this._finished) {
            return;
        }
        this._finished = true;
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
        this._entries = [];
    }
};
