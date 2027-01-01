// Alternative Energy Manager - power management applet for Cinnamon.
//
// Without TLP installed the applet provides the same functions as the stock
// Power Manager applet (devices, battery levels, status text, brightness and
// keyboard backlight sliders, power profiles, panel label and tooltip).
// When TLP 1.10 or newer is installed it adds TLP profile/mode control,
// battery care (charge thresholds, full charge, charge once, discharge,
// recalibration), USB autosuspend, optical drive power off, effective TLP
// settings and hardware scanning. Privileged TLP actions run through
// lib/tlpHelper.py started with the system Polkit helper (pkexec).

const Applet = imports.ui.applet;
const Clutter = imports.gi.Clutter;
const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const Interfaces = imports.misc.interfaces;
const PopupMenu = imports.ui.popupMenu;
const St = imports.gi.St;
const Tooltips = imports.ui.tooltips;
const UPowerGlib = imports.gi.UPowerGlib;
const Main = imports.ui.main;
const Settings = imports.ui.settings;
const Gettext = imports.gettext;

let _ = function(str) {
    return str;
};

let ngettext = function(singular, plural, count) {
    return count === 1 ? singular : plural;
};


// Loaded in main() from the applet lib directory (imports.searchPath is
// restored immediately after loading).
let Tlp = null;

const BrightnessBusName = "org.cinnamon.SettingsDaemon.Power.Screen";
const KeyboardBusName = "org.cinnamon.SettingsDaemon.Power.Keyboard";

const PANEL_EDIT_MODE_KEY = "panel-edit-mode";

const DEFAULT_ICON_SIZE = 24;
const MIN_ICON_FONT_SIZE = 7;
const THRESHOLD_STEP = 5;

const PROFILE_ORDER = ["power-saver", "balanced", "performance"];

const PROFILE_COLORS = {
    "power-saver": "#33d17a",
    "balanced": "#62a0ea",
    "performance": "#ff7800",
};

const PROFILE_ICONS = {
    "power-saver": "energia-tlp-power-saver.svg",
    "balanced": "energia-tlp-balanced.svg",
    "performance": "energia-tlp-performance.svg",
};

const PROFILE_LETTERS = {
    "power-saver": "S",
    "balanced": "B",
    "performance": "P",
};

const EFFECTIVE_CONFIG_KEYS = [
    "TLP_ENABLE",
    "TLP_AUTO_SWITCH",
    "TLP_PROFILE_AC",
    "TLP_PROFILE_BAT",
    "START_CHARGE_THRESH_BAT0",
    "STOP_CHARGE_THRESH_BAT0",
    "START_CHARGE_THRESH_BAT1",
    "STOP_CHARGE_THRESH_BAT1",
    "CPU_SCALING_GOVERNOR_ON_AC",
    "CPU_SCALING_GOVERNOR_ON_BAT",
    "CPU_ENERGY_PERF_POLICY_ON_AC",
    "CPU_ENERGY_PERF_POLICY_ON_BAT",
    "PLATFORM_PROFILE_ON_AC",
    "PLATFORM_PROFILE_ON_BAT",
    "USB_AUTOSUSPEND",
    "WIFI_PWR_ON_AC",
    "WIFI_PWR_ON_BAT",
    "PCIE_ASPM_ON_AC",
    "PCIE_ASPM_ON_BAT",
    "RUNTIME_PM_ON_AC",
    "RUNTIME_PM_ON_BAT",
    "DISK_APM_LEVEL_ON_AC",
    "DISK_APM_LEVEL_ON_BAT",
    "SOUND_POWER_SAVE_ON_AC",
    "SOUND_POWER_SAVE_ON_BAT",
];

const {
    DeviceKind: UPDeviceKind,
    DeviceLevel: UPDeviceLevel,
    DeviceState: UPDeviceState,
} = UPowerGlib;

function _cssColor(value, fallback) {
    const color = String(value || "").trim();
    if (/^#[0-9a-fA-F]{6}$/.test(color)) {
        return color;
    }
    if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(\s*,\s*(0|1|0?\.\d+))?\s*\)$/.test(color)) {
        return color;
    }
    return fallback;
}

function _clamp(value, min, max) {
    // PopupSliderMenuItem throws on NaN, so never propagate it.
    if (typeof value !== "number" || isNaN(value)) {
        return min;
    }
    return Math.max(min, Math.min(max, value));
}

function _bucketLevel(percentage) {
    const number = typeof percentage === "number" && !isNaN(percentage) ? percentage : 0;
    const bucket = _clamp(Math.round(number / 10) * 10, 0, 100);
    return ("00" + bucket).slice(-3);
}

function reportsPreciseLevels(batteryLevel) {
    return batteryLevel == UPDeviceLevel.NONE;
}

function deviceLevelToString(level) {
    switch (level) {
        case UPDeviceLevel.FULL:
            return _("Battery full");
        case UPDeviceLevel.HIGH:
            return _("Battery almost full");
        case UPDeviceLevel.NORMAL:
            return _("Battery good");
        case UPDeviceLevel.LOW:
            return _("Low battery");
        case UPDeviceLevel.CRITICAL:
            return _("Critically low battery");
        default:
            return _("Unknown");
    }
}

function deviceKindToString(kind) {
    switch (kind) {
        case UPDeviceKind.LINE_POWER:
            return _("AC adapter");
        case UPDeviceKind.BATTERY:
            return _("Laptop battery");
        case UPDeviceKind.UPS:
            return _("UPS");
        case UPDeviceKind.MONITOR:
            return _("Monitor");
        case UPDeviceKind.MOUSE:
            return _("Mouse");
        case UPDeviceKind.KEYBOARD:
            return _("Keyboard");
        case UPDeviceKind.PDA:
            return _("PDA");
        case UPDeviceKind.PHONE:
            return _("Cell phone");
        case UPDeviceKind.MEDIA_PLAYER:
            return _("Media player");
        case UPDeviceKind.TABLET:
            return _("Tablet");
        case UPDeviceKind.COMPUTER:
            return _("Computer");
        case UPDeviceKind.GAMING_INPUT:
            return _("Gaming input");
        case UPDeviceKind.PEN:
            return _("Pen");
        case UPDeviceKind.TOUCHPAD:
            return _("Touchpad");
        case UPDeviceKind.MODEM:
            return _("Modem");
        case UPDeviceKind.NETWORK:
            return _("Network");
        case UPDeviceKind.HEADSET:
            return _("Headset");
        case UPDeviceKind.SPEAKERS:
            return _("Speakers");
        case UPDeviceKind.HEADPHONES:
            return _("Headphones");
        case UPDeviceKind.VIDEO:
            return _("Video");
        case UPDeviceKind.OTHER_AUDIO:
            return _("Audio device");
        case UPDeviceKind.REMOTE_CONTROL:
            return _("Remote control");
        case UPDeviceKind.PRINTER:
            return _("Printer");
        case UPDeviceKind.SCANNER:
            return _("Scanner");
        case UPDeviceKind.CAMERA:
            return _("Camera");
        case UPDeviceKind.WEARABLE:
            return _("Wearable");
        case UPDeviceKind.TOY:
            return _("Toy");
        case UPDeviceKind.BLUETOOTH_GENERIC:
            return _("Bluetooth device");
        default: {
            try {
                return UPowerGlib.Device.kind_to_string(kind).replaceAll("-", " ").capitalize();
            } catch (e) {
                return _("Unknown");
            }
        }
    }
}

function _profileName(profileId) {
    switch (profileId) {
        case "power-saver":
            return _("Power Saver");
        case "balanced":
            return _("Balanced");
        case "performance":
            return _("Performance");
        default:
            return String(profileId || _("Unknown"));
    }
}

function _profileIcon(profileId) {
    return PROFILE_ICONS[profileId] || "energia-tlp-balanced.svg";
}

function _profileLetter(profileId) {
    return PROFILE_LETTERS[profileId] || "";
}

function _profileColor(profileId) {
    return PROFILE_COLORS[profileId] || "#ffffff";
}

class ThresholdSlider extends PopupMenu.PopupSliderMenuItem {
    constructor(label, percent, onChanged) {
        const value = _clamp(Math.round(percent / THRESHOLD_STEP) * THRESHOLD_STEP, 0, 100);
        super(value / 100);
        this._labelText = label;
        this._percent = value;
        this._onChanged = onChanged;
        this._syncing = false;

        this.labelActor = new St.Label({
            text: "",
            style_class: "energia-tlp-value",
            y_align: St.Align.MIDDLE,
        });
        this.removeActor(this._slider);
        this.addActor(this.labelActor, { span: 0 });
        this.addActor(this._slider, { span: -1, expand: true });
        this.setValue(this._percent / 100);
        this._updateLabel();

        this.connect("value-changed", (slider, sliderValue) => {
            if (this._syncing) {
                return;
            }
            const rounded = _clamp(
                Math.round(sliderValue * 100 / THRESHOLD_STEP) * THRESHOLD_STEP,
                0,
                100);
            this._percent = rounded;
            if (sliderValue !== rounded / 100) {
                this._syncing = true;
                this.setValue(rounded / 100);
                this._syncing = false;
            }
            this._updateLabel();
            if (this._onChanged) {
                this._onChanged(rounded);
            }
        });
    }

    _updateLabel() {
        this.labelActor.set_text(this._labelText + " " + this._percent + "%");
    }

    getPercent() {
        return this._percent;
    }
}

class BrightnessSlider extends PopupMenu.PopupSliderMenuItem {
    constructor(applet, label, iconFile, busName, minimumValue) {
        super(0);
        this.actor.hide();

        this._applet = applet;
        this._label = label;
        this._busName = busName;
        this._seeking = false;
        this._minimumValue = minimumValue;
        this._step = 0.05;
        this._proxy = null;
        this._tooltipText = label;

        this.connect("drag-begin", () => {
            this._seeking = true;
        });
        this.connect("drag-end", () => {
            this._seeking = false;
        });

        this.icon = new St.Icon({
            gicon: applet._iconGicon(iconFile),
            icon_type: St.IconType.FULLCOLOR,
            icon_size: 16,
        });
        this.removeActor(this._slider);
        this.addActor(this.icon, { span: 0 });
        this.addActor(this._slider, { span: -1, expand: true });

        this.tooltip = new Tooltips.Tooltip(this.actor, label);

        Interfaces.getDBusProxyAsync(busName, (proxy, error) => {
            if (this._applet._destroyed) {
                return;
            }
            if (error || !proxy) {
                global.logError("Energia: could not connect to " + busName + ": " +
                    (error && error.message ? error.message : "unavailable"));
                return;
            }
            this._proxy = proxy;
            this._proxy.GetPercentageRemote((percentage, getError) => {
                this._dbusAcquired(percentage, getError);
            });
        });
    }

    _dbusAcquired(percentage, error) {
        if (this._applet._destroyed || error || !this._proxy) {
            return;
        }
        try {
            this._proxy.GetStepRemote((step, stepError) => {
                if (stepError) {
                    if (stepError.code != 1) {
                        global.logError("Energia: cannot get backlight step for " +
                            this._busName + ": " + stepError.message);
                    }
                    return;
                }
                if (typeof step === "number" && step > 0) {
                    this._step = Math.max(0.01, step / 100);
                }
            });
        } catch (e) {
            this._step = 0.05;
        }

        this._updateBrightnessLabel(percentage);
        this.setValue(_clamp(percentage / 100, 0, 1));
        this.connect("value-changed", (slider, value) => {
            this._sliderChanged(slider, value);
        });
        this.actor.show();

        this._changedSignalId = this._proxy.connectSignal("Changed", () => {
            this._getBrightness();
        });
        this._menuOpenSignalId = this._applet.menu.connect("open-state-changed", (menu, open) => {
            if (open) {
                this._getBrightnessForcedUpdate();
            }
        });
    }

    _sliderChanged(slider, value) {
        if (!this._proxy) {
            return;
        }
        value = Math.max(this._minimumValue, value);
        let position = this._minimumValue;
        let target = value;
        const step = this._step;
        while (position < 1.0) {
            if (target > position + step) {
                position += step;
                continue;
            }
            if ((position + step - target) < (target - position)) {
                target = position + step;
            } else {
                target = position;
            }
            break;
        }
        this.setValue(target);
        this._setBrightness(Math.min(100, Math.round(target * 100)));
    }

    _getBrightness() {
        if (!this._seeking) {
            this._getBrightnessForcedUpdate();
        }
    }

    _getBrightnessForcedUpdate() {
        if (!this._proxy) {
            return;
        }
        this._proxy.GetPercentageRemote((percentage, error) => {
            if (this._applet._destroyed || error) {
                return;
            }
            this._updateBrightnessLabel(percentage);
            this.setValue(_clamp(percentage / 100, 0, 1));
        });
    }

    _setBrightness(value) {
        if (!this._proxy) {
            return;
        }
        this._proxy.SetPercentageRemote(value, (percentage, error) => {
            if (!error && !this._applet._destroyed) {
                this._updateBrightnessLabel(percentage);
            }
        });
    }

    _updateBrightnessLabel(value) {
        this._tooltipText = this._label;
        if (value) {
            this._tooltipText += ": " + value + "%";
        }
        this.tooltip.set_text(this._tooltipText);
        if (this._dragging) {
            this.tooltip.show();
        }
    }

    cleanup() {
        if (this._proxy && this._changedSignalId) {
            try {
                this._proxy.disconnectSignal(this._changedSignalId);
            } catch (e) {
                // proxy is gone
            }
            this._changedSignalId = 0;
        }
        if (this._menuOpenSignalId) {
            try {
                this._applet.menu.disconnect(this._menuOpenSignalId);
            } catch (e) {
                // menu is gone
            }
            this._menuOpenSignalId = 0;
        }
    }

    _onScrollEvent(actor, event) {
        if (!this._proxy) {
            return;
        }
        const direction = event.get_scroll_direction();
        if (direction == Clutter.ScrollDirection.DOWN) {
            this._proxy.StepDownRemote(() => {});
        } else if (direction == Clutter.ScrollDirection.UP) {
            this._proxy.StepUpRemote(() => {});
        }
        this._slider.queue_repaint();
    }
}

class DeviceItem extends PopupMenu.PopupBaseMenuItem {
    constructor(applet, device, status, aliases) {
        super({ reactive: false });

        const [device_id, vendor, model, device_kind, icon, percentage, state, battery_level] = device;

        this._box = new St.BoxLayout({ style_class: "popup-device-menu-item" });
        this._vbox = new St.BoxLayout({ style_class: "popup-device-menu-item", vertical: true });

        let description = deviceKindToString(device_kind);
        if (vendor != "" || model != "") {
            description = (vendor + " " + model).trim();
        }
        for (let i = 0; i < aliases.length; ++i) {
            const alias = aliases[i];
            try {
                const parts = alias.split(":=");
                if (parts[0] == device_id && parts[1]) {
                    description = parts[1];
                }
            } catch (e) {
                global.logError("Energia: malformed device alias: " + alias);
            }
        }

        let statusLabel = null;
        if (battery_level == UPDeviceLevel.NONE) {
            this.label = new St.Label({ text: _("%s %d%%").format(description, Math.round(percentage)) });
            statusLabel = new St.Label({ text: String(status || ""), style_class: "popup-inactive-menu-item" });
        } else {
            this.label = new St.Label({ text: String(description) });
            statusLabel = new St.Label({
                text: deviceLevelToString(battery_level),
                style_class: "popup-inactive-menu-item",
            });
        }

        this._icon = applet._createDeviceIcon(device);
        this._box.add_actor(this._icon);
        this._box.add_actor(this.label);
        this._vbox.add_actor(this._box);
        this._vbox.add_actor(statusLabel);
        this.addActor(this._vbox);
    }
}

class EnergiaApplet extends Applet.TextIconApplet {
    constructor(metadata, orientation, panel_height, instanceId) {
        super(orientation, panel_height, instanceId);

        this._metadata = metadata;
        this.metadata = metadata;
        this._appPath = metadata.path;
        this._destroyed = false;

        this.setAllowedLayout(Applet.AllowedLayout.BOTH);
        this.set_show_label_in_vertical_panels(false);

        this._devices = [];
        this._deviceItems = [];
        this._primaryDevice = null;
        this._primaryDeviceId = null;
        this._panelIconName = "";
        this._panelPercentage = null;
        this._baseTooltip = "";

        this.labelinfo = "nothing";
        this.showmulti = false;
        this.showIconLabel = false;
        this.iconLabelColor = "#ffffff";
        this.showTlpProfile = true;
        this.useTlp = true;
        this.tlpBattery = "";

        this._profiles = [];
        this._activeProfile = null;
        this._profilesProxy = null;
        this._profilesProxyIface = null;
        this._profilesSignalId = 0;
        this._profilesVersion = "";
        this._profilesBusy = false;

        this._powerProxy = null;
        this._powerPropsId = 0;
        this._csdPowerWatchId = 0;

        this._tlpInfo = { installed: false, version: null, supported: false, reason: "" };
        this._tlpProbe = null;
        this._tlpState = null;
        this._tlpBatteryCare = null;
        this._tlpBusy = false;
        this._tlpEnabled = false;
        this._tlpTooOld = false;
        this._tlpDetectGen = 0;

        this.aliases = global.settings.get_strv("device-aliases");

        Main.systrayManager.registerTrayIconReplacement("power", metadata.uuid);
        Main.systrayManager.registerTrayIconReplacement("battery", metadata.uuid);

        this.menuManager = new PopupMenu.PopupMenuManager(this);
        this.menu = new Applet.AppletPopupMenu(this, orientation);
        this.menuManager.addMenu(this.menu);

        this.set_applet_icon_path(GLib.build_filenamev([this._appPath, "icon.png"]));
        this._createIconOverlay();

        this._devicesSection = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this._devicesSection);

        this._brightness = new BrightnessSlider(
            this,
            _("Brightness"),
            "energia-display-brightness.svg",
            BrightnessBusName,
            0);
        this._keyboard = new BrightnessSlider(
            this,
            _("Keyboard backlight"),
            "energia-keyboard-brightness.svg",
            KeyboardBusName,
            0);
        this.menu.addMenuItem(this._brightness);
        this.menu.addMenuItem(this._keyboard);

        this._profilesSection = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this._profilesSection);

        this._tlpSection = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this._tlpSection);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addSettingsAction(_("Power Settings"), "power");

        this.actor.connect("scroll-event", (actor, event) => {
            this._onScrollEvent(actor, event);
        });
        this._panelEditModeId = global.settings.connect("changed::" + PANEL_EDIT_MODE_KEY, () => {
            this._onPanelEditModeChanged();
        });
        this._aliasesChangedId = global.settings.connect("changed::device-aliases", () => {
            this._onDeviceAliasesChanged();
        });

        this._settings = new Settings.AppletSettings(this, metadata.uuid, instanceId);
        this._settings.bind("labelinfo", "labelinfo", () => this._onLabelSettingsChanged());
        this._settings.bind("showmulti", "showmulti", () => this._devicesChanged());
        this._settings.bind("show-icon-label", "showIconLabel", () => this._updateIconOverlay());
        this._settings.bind("icon-label-color", "iconLabelColor", () => this._updateIconOverlay());
        this._settings.bind("show-tlp-profile", "showTlpProfile", () => this._updateIconOverlay());
        this._settings.bind("use-tlp", "useTlp", () => this._onUseTlpChanged());
        this._settings.bind("tlp-battery", "tlpBattery", () => this._onTlpBatteryChanged());

        this._setupPowerProxy();
        this._setupProfilesProxy();
        this._setupTlp();
    }

    _iconPath(name) {
        return GLib.build_filenamev([this._appPath, "icons", name]);
    }

    _iconGicon(name) {
        try {
            return Gio.icon_new_for_string(this._iconPath(name));
        } catch (e) {
            global.logError("Energia: cannot load icon " + name + ": " + e.message);
            return null;
        }
    }

    _getIconSize() {
        const size = this._applet_icon && this._applet_icon.get_icon_size ?
            this._applet_icon.get_icon_size() : 0;
        return size > 0 ? size : DEFAULT_ICON_SIZE;
    }

    _createIconOverlay() {
        const iconSize = this._getIconSize();
        this._iconStack = new St.Widget({
            layout_manager: new Clutter.FixedLayout(),
        });
        this._iconStack.set_size(iconSize, iconSize);

        this._iconPercentLabel = new St.Label({ text: "", reactive: false });
        this._iconProfileLabel = new St.Label({ text: "", reactive: false });
        this._iconPercentLabel.set_position(0, 0);
        this._iconProfileLabel.set_position(0, 0);

        this._iconWrap = new St.Bin({
            x_align: St.Align.MIDDLE,
            y_align: St.Align.MIDDLE,
        });
        this._iconWrap.set_fill(false, false);
        this._applet_icon_box.set_child(this._iconWrap);
        this._iconWrap.set_child(this._iconStack);

        this._applet_icon.set_position(0, 0);
        try {
            this._applet_icon.set_icon_type(St.IconType.FULLCOLOR);
        } catch (e) {
            // keep the default icon type
        }
        this._iconStack.add_child(this._applet_icon);
        this._iconStack.add_child(this._iconPercentLabel);
        this._iconStack.add_child(this._iconProfileLabel);
        this._iconPercentLabel.hide();
        this._iconProfileLabel.hide();
    }

    _effectiveProfileId() {
        if (this._activeProfile) {
            return this._activeProfile;
        }
        if (this._tlpState) {
            if (this._tlpState.manualMode && this._tlpState.manualMode.profile) {
                return this._tlpState.manualMode.profile;
            }
            if (this._tlpState.lastProfile) {
                return this._tlpState.lastProfile;
            }
        }
        return null;
    }

    _updateIconOverlay() {
        if (!this._iconStack || !this._iconPercentLabel || !this._iconProfileLabel) {
            return;
        }
        const size = this._getIconSize();
        this._iconStack.set_size(size, size);

        if (this.showIconLabel && this._panelPercentage !== null) {
            const color = _cssColor(this.iconLabelColor, "#ffffff");
            let fontSize = Math.max(MIN_ICON_FONT_SIZE, Math.round(size * 0.62));
            let width = 0;
            let height = 0;
            // Set the text and show the label before measuring, otherwise
            // an empty hidden label reports a width of 1 and the digits are
            // placed off-centre.
            this._iconPercentLabel.set_text(String(this._panelPercentage));
            this._iconPercentLabel.show();
            for (;;) {
                this._iconPercentLabel.set_style(
                    "color: " + color + ";" +
                    " font-size: " + fontSize + "px;" +
                    " font-weight: bold;" +
                    " padding: 0px; margin: 0px;" +
                    " text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9);");
                width = this._iconPercentLabel.get_preferred_width(-1)[1];
                height = this._iconPercentLabel.get_preferred_height(-1)[1];
                if (width <= size || fontSize <= MIN_ICON_FONT_SIZE) {
                    break;
                }
                fontSize--;
            }
            this._iconPercentLabel.set_position(
                Math.max(0, Math.round((size - width) / 2)),
                Math.max(0, Math.round((size - height) / 2)));
            this._iconPercentLabel.show();
        } else {
            this._iconPercentLabel.hide();
        }

        const profileId = this._tlpEnabled ? this._effectiveProfileId() : null;
        const letter = profileId ? _profileLetter(profileId) : "";
        if (this.showTlpProfile && letter) {
            const fontSize = Math.max(MIN_ICON_FONT_SIZE, Math.round(size * 0.42));
            this._iconProfileLabel.set_style(
                "color: " + _profileColor(profileId) + ";" +
                " font-size: " + fontSize + "px;" +
                " font-weight: bold;" +
                " padding: 0px; margin: 0px;" +
                " text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9);");
            this._iconProfileLabel.set_text(letter);
            this._iconProfileLabel.set_position(0, 0);
            this._iconProfileLabel.show();
        } else {
            this._iconProfileLabel.hide();
        }
    }

    _setPanelIcon(name) {
        if (!name) {
            return;
        }
        if (this._panelIconName === name && this._applet_icon.gicon) {
            return;
        }
        const gicon = this._iconGicon(name);
        if (gicon) {
            this._panelIconName = name;
            this._applet_icon.gicon = gicon;
        }
        this._applet_icon.set_style_class_name("system-status-icon");
    }

    _batteryIconForState(percentage, state) {
        if (state == UPDeviceState.FULLY_CHARGED) {
            return "energia-battery-full.svg";
        }
        if (typeof percentage !== "number" || isNaN(percentage)) {
            return state == UPDeviceState.CHARGING ?
                "energia-battery-charging-050.svg" : "energia-battery-unknown.svg";
        }
        const bucket = _bucketLevel(percentage);
        if (state == UPDeviceState.CHARGING || state == UPDeviceState.PENDING_CHARGE) {
            return "energia-battery-charging-" + bucket + ".svg";
        }
        return "energia-battery-" + bucket + ".svg";
    }

    _createDeviceIcon(device) {
        const [device_id, vendor, model, kind, icon, percentage, state, level] = device;
        let file = null;
        let themeName = null;
        switch (kind) {
            case UPDeviceKind.LINE_POWER:
                file = "energia-battery-ac.svg";
                break;
            case UPDeviceKind.BATTERY:
                file = this._batteryIconForState(percentage, state);
                break;
            case UPDeviceKind.UPS:
                file = "energia-device-ups.svg";
                break;
            case UPDeviceKind.MONITOR:
                file = "energia-device-display.svg";
                break;
            case UPDeviceKind.MOUSE:
                file = "energia-device-mouse.svg";
                break;
            case UPDeviceKind.KEYBOARD:
                file = "energia-device-keyboard.svg";
                break;
            case UPDeviceKind.HEADSET:
            case UPDeviceKind.HEADPHONES:
            case UPDeviceKind.SPEAKERS:
            case UPDeviceKind.OTHER_AUDIO:
                file = "energia-device-headset.svg";
                break;
            case UPDeviceKind.PDA:
            case UPDeviceKind.PHONE:
            case UPDeviceKind.MEDIA_PLAYER:
                file = "energia-device-phone.svg";
                break;
            case UPDeviceKind.TABLET:
                file = "energia-device-tablet.svg";
                break;
            case UPDeviceKind.COMPUTER:
                file = "energia-device-computer.svg";
                break;
            case UPDeviceKind.PRINTER:
            case UPDeviceKind.SCANNER:
                file = "energia-device-printer.svg";
                break;
            case UPDeviceKind.CAMERA:
                file = "energia-device-camera.svg";
                break;
            default:
                if (icon && typeof icon === "string") {
                    themeName = icon;
                } else {
                    file = "energia-device-generic.svg";
                }
        }

        if (file) {
            return new St.Icon({
                gicon: this._iconGicon(file),
                icon_type: St.IconType.FULLCOLOR,
                icon_size: 16,
                style_class: "popup-menu-icon",
            });
        }
        return new St.Icon({
            icon_name: themeName,
            icon_type: St.IconType.SYMBOLIC,
            icon_size: 16,
            style_class: "popup-menu-icon",
        });
    }

    _addMenuIcon(item, iconFile, size) {
        try {
            const icon = new St.Icon({
                gicon: this._iconGicon(iconFile),
                icon_type: St.IconType.FULLCOLOR,
                icon_size: size || 16,
                style_class: "popup-menu-icon",
                y_align: St.Align.MIDDLE,
            });
            item.addActor(icon, { span: 0, position: 0 });
        } catch (e) {
            global.logError("Energia: cannot add menu icon " + iconFile + ": " + e.message);
        }
    }

    _makeActionItem(label, iconFile, activeDot, callback) {
        const item = new PopupMenu.PopupMenuItem(label, {
            reactive: !activeDot,
            style_class: "popup-device-menu-item",
        });
        if (iconFile) {
            this._addMenuIcon(item, iconFile);
        }
        if (activeDot) {
            item.setShowDot(true);
        } else if (callback) {
            item.connect("activate", () => callback());
        }
        return item;
    }

    _applyTooltip() {
        let text = this._baseTooltip || "";
        const effectiveProfile = this._tlpEnabled ? this._effectiveProfileId() : null;
        if (effectiveProfile) {
            const name = _profileName(effectiveProfile);
            const manual = this._tlpState && this._tlpState.manualMode;
            if (text) {
                text = manual ? _("%s - TLP: %s (manual)").format(text, name)
                    : _("%s - TLP: %s").format(text, name);
            } else {
                text = manual ? _("TLP: %s (manual)").format(name)
                    : _("TLP: %s").format(name);
            }
        }
        this.set_applet_tooltip(text);
    }

    _setupPowerProxy() {
        this._csdPowerWatchId = Gio.bus_watch_name(
            Gio.BusType.SESSION,
            "org.cinnamon.SettingsDaemon.Power",
            Gio.BusNameWatcherFlags.NONE,
            () => {
                Interfaces.getDBusProxyAsync("org.cinnamon.SettingsDaemon.Power", (proxy, error) => {
                    if (this._csdPowerWatchId) {
                        Gio.bus_unwatch_name(this._csdPowerWatchId);
                        this._csdPowerWatchId = 0;
                    }
                    if (this._destroyed) {
                        return;
                    }
                    if (error || !proxy) {
                        global.logError("Energia: could not connect to csd-power: " +
                            (error && error.message ? error.message : "unavailable"));
                        return;
                    }
                    this._powerProxy = proxy;
                    this._powerPropsId = this._powerProxy.connect("g-properties-changed", () => {
                        this._devicesChanged();
                    });
                    this._devicesChanged();
                });
            },
            null);
    }

    _onLabelSettingsChanged() {
        this._devicesChanged();
    }

    _onDeviceAliasesChanged() {
        this.aliases = global.settings.get_strv("device-aliases");
        this._devicesChanged();
    }

    _onPanelEditModeChanged() {
        if (global.settings.get_boolean(PANEL_EDIT_MODE_KEY)) {
            if (!this.actor.visible) {
                this._setPanelIcon("energia-battery-unknown.svg");
                this.set_applet_enabled(true);
            }
        } else {
            this._devicesChanged();
        }
    }

    _onButtonPressEvent(actor, event) {
        if (event.get_button() === 2 && this._keyboard && this._keyboard._proxy) {
            this._keyboard._proxy.ToggleRemote(() => {});
        }
        return Applet.Applet.prototype._onButtonPressEvent.call(this, actor, event);
    }

    on_applet_clicked(event) {
        if (!this.menu.isOpen) {
            this._refreshTlpState();
            this._buildTlpSection();
        }
        this.menu.toggle();
    }

    _onScrollEvent(actor, event) {
        if (!this._brightness || !this._brightness._proxy) {
            return;
        }
        const direction = event.get_scroll_direction();
        if (direction == Clutter.ScrollDirection.UP) {
            this._brightness._proxy.StepUpRemote(() => {});
        } else if (direction == Clutter.ScrollDirection.DOWN) {
            this._brightness._proxy.StepDownRemote(() => {});
        }
        this._brightness._getBrightnessForcedUpdate();
    }

    _getDeviceStatus(device) {
        let status = "";
        const [device_id, vendor, model, device_kind, icon, percentage, state, battery_level, seconds] = device;
        const safeSeconds = (typeof seconds === "number" && !isNaN(seconds)) ? seconds : 0;
        const time = Math.round(safeSeconds / 60);
        const minutes = time % 60;
        const hours = Math.floor(time / 60);

        if (state == UPDeviceState.UNKNOWN) {
            status = "";
        } else if (state == UPDeviceState.CHARGING) {
            if (time == 0) {
                status = _("Charging");
            } else if (time >= 60) {
                if (minutes == 0) {
                    status = ngettext(
                        "Charging - %d hour until fully charged",
                        "Charging - %d hours until fully charged",
                        hours).format(hours);
                } else {
                    status = _("Charging - %d %s %d %s until fully charged").format(
                        hours,
                        ngettext("hour", "hours", hours),
                        minutes,
                        ngettext("minute", "minutes", minutes));
                }
            } else {
                status = ngettext(
                    "Charging - %d minute until fully charged",
                    "Charging - %d minutes until fully charged",
                    minutes).format(minutes);
            }
        } else if (state == UPDeviceState.FULLY_CHARGED) {
            status = _("Fully charged");
        } else if (state == UPDeviceState.DISCHARGING) {
            if (time == 0) {
                status = _("Using battery power");
            } else if (time >= 60) {
                if (minutes == 0) {
                    status = ngettext(
                        "Using battery power - %d hour remaining",
                        "Using battery power - %d hours remaining",
                        hours).format(hours);
                } else {
                    status = _("Using battery power - %d %s %d %s remaining").format(
                        hours,
                        ngettext("hour", "hours", hours),
                        minutes,
                        ngettext("minute", "minutes", minutes));
                }
            } else {
                status = ngettext(
                    "Using battery power - %d minute remaining",
                    "Using battery power - %d minutes remaining",
                    minutes).format(minutes);
            }
        } else if (state == UPDeviceState.EMPTY) {
            status = _("Fully discharged");
        } else {
            status = _("Not charging");
        }
        return status;
    }

    _showDeviceInPanel(device) {
        const [device_id, vendor, model, device_kind, icon, percentage, state, battery_level, seconds] = device;
        this._baseTooltip = this._getDeviceStatus(device);
        this._panelPercentage = (typeof percentage === "number" && !isNaN(percentage)) ?
            Math.round(percentage) : null;

        let labelText = "";
        const safeSeconds = (typeof seconds === "number" && !isNaN(seconds)) ? seconds : 0;
        const safePercentage = this._panelPercentage !== null ? this._panelPercentage : 0;
        const time = Math.round(safeSeconds / 60);
        const minutes = time % 60;
        const hours = Math.floor(time / 60);
        if (this.labelinfo === "nothing") {
            labelText = "";
        } else if (this.labelinfo === "time" && safeSeconds != 0) {
            labelText = _("%d:%02d").format(hours, minutes);
        } else if (this.labelinfo === "percentage" ||
                   (this.labelinfo === "percentage_time" && safeSeconds == 0)) {
            labelText = _("%d%%").format(safePercentage);
        } else if (this.labelinfo === "percentage_time") {
            labelText = _("%d%% (%d:%02d)").format(safePercentage, hours, minutes);
        }
        this.set_applet_label(labelText);
        this._setPanelIcon(this._batteryIconForState(percentage, state));
        this._updateIconOverlay();
        this._applyTooltip();
    }

    _devicesChanged() {
        if (this._destroyed) {
            return;
        }
        this._devices = [];
        this._primaryDevice = null;
        this._primaryDeviceId = null;
        if (!this._powerProxy) {
            return;
        }

        this._powerProxy.GetPrimaryDeviceRemote((device, primaryError) => {
            if (this._destroyed) {
                return;
            }
            if (!primaryError && device) {
                if (device.length == 1) {
                    device = device[0];
                }
                if (device && device.length) {
                    this._primaryDeviceId = device[0];
                }
            } else {
                this._primaryDeviceId = null;
            }

            this._powerProxy.GetDevicesRemote((result, error) => {
                if (this._destroyed) {
                    return;
                }
                this._devicesSection.removeAll();
                this._deviceItems = [];

                const devices_stats = [];
                const devices = [];
                let pct_support_count = 0;

                if (!error && result && result[0]) {
                    for (let i = 0; i < result[0].length; i++) {
                        const device = result[0][i];
                        const [device_id, vendor, model, kind, icon, percentage, state, level, seconds] = device;
                        if (kind == UPDeviceKind.LINE_POWER) {
                            continue;
                        }
                        if (state == UPDeviceState.UNKNOWN) {
                            continue;
                        }
                        if (reportsPreciseLevels(level)) {
                            pct_support_count++;
                        }
                        devices_stats.push(_("%s (%d%%)").format(deviceKindToString(kind), percentage));
                        devices.push(device);

                        if (this._primaryDeviceId == null || this._primaryDeviceId == device_id) {
                            if (kind == UPDeviceKind.BATTERY && this._primaryDevice == null) {
                                this._primaryDevice = device;
                            }
                        }

                        const status = this._getDeviceStatus(device);
                        const item = new DeviceItem(this, device, status, this.aliases);
                        this._devicesSection.addMenuItem(item);
                        this._deviceItems.push(item);
                    }
                } else if (error) {
                    global.logError("Energia: cannot get power devices: " + error.message);
                }

                this._devices = devices;
                this.set_applet_enabled(true);

                if (devices.length > 0) {
                    if (this._primaryDevice != null &&
                        (!this.showmulti || (devices.length === 1 && pct_support_count === 1))) {
                        this._showDeviceInPanel(this._primaryDevice);
                    } else if (devices.length === 1 && pct_support_count === 1) {
                        this._showDeviceInPanel(devices[0]);
                    } else {
                        this._showSummaryInPanel(devices, pct_support_count, devices_stats);
                    }
                } else {
                    this.set_applet_label("");
                    this._panelPercentage = null;
                    if (this._brightness && this._brightness.actor.visible) {
                        this._baseTooltip = _("Brightness");
                        this._setPanelIcon("energia-display-brightness.svg");
                    } else if (this._keyboard && this._keyboard.actor.visible) {
                        this._baseTooltip = _("Keyboard backlight");
                        this._setPanelIcon("energia-keyboard-brightness.svg");
                    } else if (this._tlpEnabled) {
                        this._baseTooltip = _("TLP");
                        this._setPanelIcon("energia-battery-ac.svg");
                    } else {
                        this.set_applet_enabled(false);
                    }
                    this._updateIconOverlay();
                    this._applyTooltip();
                }
            });
        });
    }

    _showSummaryInPanel(devices, pct_support_count, devicesStats) {
        const precise = devices.filter((device) => reportsPreciseLevels(device[7]));
        let labelText = "";
        if (this.labelinfo !== "nothing") {
            const parts = [];
            for (let i = 0; i < precise.length; i++) {
                const device = precise[i];
                const [device_id, vendor, model, kind, icon, percentage, state, level, seconds] = device;
                const safeSeconds = (typeof seconds === "number" && !isNaN(seconds)) ? seconds : 0;
                const safePercentage =
                    (typeof percentage === "number" && !isNaN(percentage)) ? Math.round(percentage) : 0;
                const time = Math.round(safeSeconds / 60);
                const minutes = time % 60;
                const hours = Math.floor(time / 60);
                let part = "";
                if (this.labelinfo === "time" && safeSeconds != 0) {
                    part = _("%d:%02d").format(hours, minutes);
                } else if (this.labelinfo === "percentage" ||
                           (this.labelinfo === "percentage_time" && safeSeconds == 0)) {
                    part = _("%d%%").format(safePercentage);
                } else if (this.labelinfo === "percentage_time") {
                    part = _("%d%% (%d:%02d)").format(safePercentage, hours, minutes);
                }
                if (part) {
                    const prefix = precise.length > 1 ? i + ": " : "";
                    parts.push(prefix + part);
                }
            }
            labelText = parts.join("  ");
        }
        this.set_applet_label(labelText);
        this._baseTooltip = devicesStats.join(", ");

        if (precise.length > 0) {
            let sum = 0;
            for (let i = 0; i < precise.length; i++) {
                sum += precise[i][5];
            }
            this._panelPercentage = Math.round(sum / precise.length);
        } else {
            this._panelPercentage = null;
        }

        const panelDevice = this._primaryDevice || precise[0] || devices[0];
        if (panelDevice) {
            this._setPanelIcon(this._batteryIconForState(panelDevice[5], panelDevice[6]));
        }
        this._updateIconOverlay();
        this._applyTooltip();
    }

    on_panel_icon_size_changed(size) {
        this._updateIconOverlay();
    }

    on_panel_height_changed() {
        this._updateIconOverlay();
        if (this._powerProxy) {
            this._devicesChanged();
        }
    }

    // ------------------------------------------------------------------
    // Power profiles (Power Profiles Daemon or tlp-pd over D-Bus)
    // ------------------------------------------------------------------

    _setupProfilesProxy() {
        const candidates = [
            {
                bus: "net.hadess.PowerProfiles",
                path: "/net/hadess/PowerProfiles",
                iface: "net.hadess.PowerProfiles",
            },
            {
                bus: "org.freedesktop.UPower.PowerProfiles",
                path: "/org/freedesktop/UPower/PowerProfiles",
                iface: "org.freedesktop.UPower.PowerProfiles",
            },
        ];

        const tryCandidate = (index) => {
            if (this._destroyed || index >= candidates.length) {
                return;
            }
            const candidate = candidates[index];
            Gio.DBusProxy.new(
                Gio.DBus.system,
                Gio.DBusProxyFlags.NONE,
                null,
                candidate.bus,
                candidate.path,
                candidate.iface,
                null,
                (source, res) => {
                    if (this._destroyed) {
                        return;
                    }
                    let proxy = null;
                    try {
                        proxy = Gio.DBusProxy.new_finish(res);
                    } catch (e) {
                        proxy = null;
                    }
                    if (!proxy || !proxy.get_cached_property("Profiles")) {
                        tryCandidate(index + 1);
                        return;
                    }
                    this._profilesProxy = proxy;
                    this._profilesProxyIface = candidate.iface;
                    this._profilesSignalId = proxy.connect(
                        "g-properties-changed",
                        (p, changed, invalidated) => {
                            this._onProfilesChanged(p, changed, invalidated);
                        });
                    this._readProfileProperties(proxy);
                    this._updateProfileMenu();
                    if (this._tlpEnabled) {
                        this._buildTlpSection();
                    }
                    this._updateIconOverlay();
                    this._applyTooltip();
                });
        };
        tryCandidate(0);
    }

    _readProfileProperties(proxy) {
        this._profiles = [];
        this._activeProfile = null;
        this._profilesVersion = "";
        try {
            const profilesVar = proxy.get_cached_property("Profiles");
            if (profilesVar) {
                // recursiveUnpack() also unwraps the inner variants of a{sv}
                // (deepUnpack() keeps each entry value as a GLib.Variant).
                const raw = typeof profilesVar.recursiveUnpack === "function" ?
                    profilesVar.recursiveUnpack() : profilesVar.deepUnpack();
                if (Array.isArray(raw)) {
                    for (let i = 0; i < raw.length; i++) {
                        const entry = raw[i];
                        if (!entry) {
                            continue;
                        }
                        let id = entry.Profile !== undefined ? entry.Profile : entry["Profile"];
                        if (id && typeof id.unpack === "function") {
                            id = id.unpack();
                        }
                        if (typeof id === "string" && id.length > 0 && this._profiles.indexOf(id) === -1) {
                            this._profiles.push(id);
                        }
                    }
                }
            }
            this._profiles.sort((a, b) => {
                const ai = PROFILE_ORDER.indexOf(a);
                const bi = PROFILE_ORDER.indexOf(b);
                const ar = ai === -1 ? PROFILE_ORDER.length : ai;
                const br = bi === -1 ? PROFILE_ORDER.length : bi;
                return ar - br;
            });
            const activeVar = proxy.get_cached_property("ActiveProfile");
            if (activeVar) {
                this._activeProfile = String(activeVar.deepUnpack());
            }
            const versionVar = proxy.get_cached_property("Version");
            if (versionVar) {
                this._profilesVersion = String(versionVar.deepUnpack());
            }
        } catch (e) {
            global.logError("Energia: cannot read power profile properties: " + e.message);
        }
    }

    _onProfilesChanged(proxy, changed, invalidated) {
        let relevant = false;
        try {
            const props = changed ? changed.deepUnpack() : {};
            relevant = ("ActiveProfile" in props) || ("Profiles" in props) || ("Version" in props);
        } catch (e) {
            relevant = true;
        }
        if (invalidated) {
            try {
                if (invalidated.some((name) =>
                    name === "ActiveProfile" || name === "Profiles" || name === "Version")) {
                    relevant = true;
                }
            } catch (e) {
                relevant = true;
            }
        }
        if (!relevant) {
            return;
        }
        this._readProfileProperties(proxy);
        this._updateProfileMenu();
        if (this._tlpEnabled) {
            this._buildTlpSection();
        }
        this._updateIconOverlay();
        this._applyTooltip();
    }

    _changeProfile(profileId) {
        if (!this._profilesProxy || this._profilesBusy) {
            return;
        }
        this._profilesBusy = true;
        this.menu.close();
        const params = new GLib.Variant("(ssv)", [
            this._profilesProxyIface,
            "ActiveProfile",
            new GLib.Variant("s", profileId),
        ]);
        this._profilesProxy.call(
            "org.freedesktop.DBus.Properties.Set",
            params,
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            (proxy, res) => {
                this._profilesBusy = false;
                if (this._destroyed) {
                    return;
                }
                try {
                    proxy.call_finish(res);
                } catch (e) {
                    global.logError("Energia: cannot change power profile to " + profileId + ": " + e.message);
                    Main.notify(_("Power profile could not be changed"), e.message);
                    return;
                }
                this._readProfileProperties(proxy);
                this._updateProfileMenu();
                if (this._tlpEnabled) {
                    this._buildTlpSection();
                }
                this._updateIconOverlay();
                this._applyTooltip();
            });
    }

    _updateProfileMenu() {
        this._profilesSection.removeAll();
        if (!this._profilesProxy || this._profiles.length === 0) {
            return;
        }
        this._profilesSection.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        for (let i = 0; i < this._profiles.length; i++) {
            const profileId = this._profiles[i];
            const active = profileId === this._activeProfile;
            const item = new PopupMenu.PopupMenuItem(_profileName(profileId), {
                reactive: !active,
                style_class: "popup-device-menu-item",
            });
            this._addMenuIcon(item, _profileIcon(profileId));
            if (active) {
                item.setShowDot(true);
            } else {
                item.connect("activate", () => this._changeProfile(profileId));
            }
            this._profilesSection.addMenuItem(item);
        }
    }

    // ------------------------------------------------------------------
    // TLP support
    // ------------------------------------------------------------------

    _setupTlp() {
        if (!Tlp || this._destroyed) {
            this._tlpEnabled = false;
            this._tlpSection.removeAll();
            this._updateIconOverlay();
            return;
        }
        if (this.useTlp === false) {
            this._tlpDetectGen++;
            this._tlpEnabled = false;
            this._tlpTooOld = false;
            this._tlpSection.removeAll();
            this._updateIconOverlay();
            this._applyTooltip();
            return;
        }
        const generation = ++this._tlpDetectGen;
        Tlp.detect(this._appPath, (info) => {
            if (this._destroyed || generation !== this._tlpDetectGen) {
                return;
            }
            this._tlpInfo = info;
            this._tlpTooOld = !!(info.installed && !info.supported);
            this._tlpEnabled = !!(info.installed && info.supported);
            if (!this._tlpEnabled) {
                if (info.installed) {
                    global.log("Energia: TLP " + (info.version || "unknown") +
                        " is older than 1.10; TLP controls are disabled");
                }
                this._tlpSection.removeAll();
                if (this._tlpTooOld) {
                    this._buildTlpSection();
                }
                this._updateIconOverlay();
                this._applyTooltip();
                return;
            }
            const cached = Tlp.readProbeCache();
            if (cached) {
                this._tlpProbe = cached.probe;
            }
            this._refreshTlpState();
            this._buildTlpSection();
            this._updateIconOverlay();
            this._applyTooltip();
            global.log("Energia: TLP " + info.version + " available; TLP controls enabled");
        });
    }

    _onUseTlpChanged() {
        this._setupTlp();
    }

    _onTlpBatteryChanged() {
        if (!this._tlpEnabled) {
            return;
        }
        this._refreshTlpState();
        this._buildTlpSection();
    }

    _refreshTlpState() {
        if (!Tlp || !this._tlpEnabled) {
            return;
        }
        let state;
        try {
            state = Tlp.readState(this.tlpBattery);
        } catch (e) {
            global.logError("Energia: cannot read TLP state: " + e.message);
            return;
        }
        this._tlpState = state;

        const probeCare = this._tlpProbe && this._tlpProbe.batteryCare ?
            this._tlpProbe.batteryCare : null;
        const probeBattery = probeCare && probeCare.batteries ?
            probeCare.batteries[state.batteryName] : null;
        const liveBattery = state.battery;
        const config = state.config || {};

        let mode = null;
        if (liveBattery && liveBattery.mode) {
            mode = liveBattery.mode;
        }
        if (!mode && probeBattery && probeBattery.mode) {
            mode = probeBattery.mode;
        }
        if (!mode && probeCare && probeCare.mode && probeCare.mode !== "none") {
            mode = probeCare.mode;
        }
        if (!mode) {
            mode = "none";
        }

        let binaryKind = null;
        let binaryActive = false;
        if (mode === "binary") {
            binaryKind = (liveBattery && liveBattery.binaryKind) ||
                (probeCare && probeCare.binaryKind) ||
                (probeBattery && probeBattery.binaryKind) ||
                "charge_types";
            if (liveBattery && liveBattery.binaryActive !== null) {
                binaryActive = !!liveBattery.binaryActive;
            } else if (probeBattery && probeBattery.binaryActive !== null) {
                binaryActive = !!probeBattery.binaryActive;
            }
        }

        let start = liveBattery && liveBattery.start !== null ? liveBattery.start : null;
        if (start === null && probeBattery) {
            start = probeBattery.start;
        }
        if (start === null) {
            const configured = parseInt(config["START_CHARGE_THRESH_" + state.batteryName], 10);
            if (!isNaN(configured)) {
                start = configured;
            }
        }

        let stop = liveBattery && liveBattery.stop !== null ? liveBattery.stop : null;
        if (stop === null && probeBattery) {
            stop = probeBattery.stop;
        }
        if (stop === null) {
            const configured = parseInt(config["STOP_CHARGE_THRESH_" + state.batteryName], 10);
            if (!isNaN(configured)) {
                stop = configured;
            }
        }

        const supportsStart = mode === "percent";
        const supportsStop = mode === "percent" || mode === "percent-stop" || mode === "binary";

        this._tlpBatteryCare = {
            batteryName: state.batteryName || "BAT0",
            mode: mode,
            binaryKind: binaryKind,
            binaryActive: binaryActive,
            start: start !== null ? _clamp(start, 0, 100) : 80,
            stop: stop !== null ? _clamp(stop, 0, 100) : 95,
            supportsStart: supportsStart,
            supportsStop: supportsStop,
            hasBattery: !!liveBattery,
        };
    }

    _buildTlpSection() {
        this._tlpSection.removeAll();
        if (!this._tlpEnabled) {
            if (this._tlpTooOld && this._tlpInfo) {
                this._tlpSection.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
                const info = new PopupMenu.PopupMenuItem(
                    _("TLP %s is too old; version 1.10 or newer is required")
                        .format(this._tlpInfo.version || "?"),
                    { reactive: false, style_class: "energia-tlp-info" });
                this._addMenuIcon(info, "energia-tlp-error.svg");
                this._tlpSection.addMenuItem(info);
            }
            return;
        }
        if (!this._tlpState) {
            this._refreshTlpState();
        }
        if (!this._tlpState) {
            return;
        }

        const state = this._tlpState;
        const care = this._tlpBatteryCare || {
            batteryName: state.batteryName || "BAT0",
            mode: "none",
            binaryKind: null,
            binaryActive: false,
            start: 80,
            stop: 95,
            supportsStart: false,
            supportsStop: false,
            hasBattery: !!state.battery,
        };
        const config = state.config || {};
        const version = this._tlpInfo && this._tlpInfo.version ? this._tlpInfo.version : "?";
        const manual = state.manualMode;
        const profileId = this._activeProfile || state.lastProfile || null;
        const profileName = profileId ? _profileName(profileId) : _("Unknown");
        const modeText = manual ?
            (manual.profile ? _("Manual mode: %s").format(_profileName(manual.profile)) : _("Manual mode"))
            : _("Automatic profile switching");

        this._tlpSection.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const header = new PopupMenu.PopupMenuItem(
            _("TLP %s: %s - %s").format(version, profileName, modeText),
            { reactive: false, style_class: "energia-tlp-info" });
        this._addMenuIcon(header, "energia-tlp-ok.svg");
        this._tlpSection.addMenuItem(header);

        if (!this._profilesProxy) {
            const warning = new PopupMenu.PopupMenuItem(
                _("The TLP profiles daemon (tlp-pd) is not available"),
                { reactive: false, style_class: "energia-tlp-info" });
            this._addMenuIcon(warning, "energia-tlp-error.svg");
            this._tlpSection.addMenuItem(warning);
        }

        const modeMenu = new PopupMenu.PopupSubMenuMenuItem(_("TLP mode"));
        this._addMenuIcon(modeMenu, "energia-tlp-auto.svg");
        modeMenu.menu.addMenuItem(this._makeActionItem(
            _("Automatic (follow AC and battery)"),
            "energia-tlp-auto.svg",
            !manual,
            () => this._runTlpAction("start", [], _("Automatic profile switching"))));
        modeMenu.menu.addMenuItem(this._makeActionItem(
            _("Apply AC profile manually"),
            "energia-tlp-manual.svg",
            false,
            () => this._runTlpAction("ac", [], _("AC profile"))));
        modeMenu.menu.addMenuItem(this._makeActionItem(
            _("Apply battery profile manually"),
            "energia-device-battery.svg",
            false,
            () => this._runTlpAction("bat", [], _("Battery profile"))));
        this._tlpSection.addMenuItem(modeMenu);

        const careMenu = new PopupMenu.PopupSubMenuMenuItem(_("Battery care"));
        this._addMenuIcon(careMenu, "energia-tlp-battery-care.svg");
        this._buildBatteryCareItems(careMenu, care);
        this._tlpSection.addMenuItem(careMenu);

        const devicesMenu = new PopupMenu.PopupSubMenuMenuItem(_("Device power management"));
        this._addMenuIcon(devicesMenu, "energia-tlp-settings.svg");
        devicesMenu.menu.addMenuItem(this._makeActionItem(
            _("Enable USB autosuspend now"),
            "energia-tlp-usb.svg",
            false,
            () => this._runTlpAction("usb", [], _("Enable USB autosuspend"))));
        devicesMenu.menu.addMenuItem(this._makeActionItem(
            _("Power off optical drive"),
            "energia-tlp-bay.svg",
            false,
            () => this._runTlpAction("bayoff", [], _("Power off optical drive"))));
        this._tlpSection.addMenuItem(devicesMenu);

        const availableKeys = EFFECTIVE_CONFIG_KEYS.filter((key) => key in config);
        if (availableKeys.length > 0) {
            const effectiveMenu = new PopupMenu.PopupSubMenuMenuItem(_("Effective TLP settings"));
            this._addMenuIcon(effectiveMenu, "energia-tlp-settings.svg");
            for (let i = 0; i < availableKeys.length; i++) {
                const key = availableKeys[i];
                const row = new PopupMenu.PopupMenuItem(key + " = " + config[key], {
                    reactive: false,
                    style_class: "energia-tlp-effective",
                });
                effectiveMenu.menu.addMenuItem(row);
            }
            this._tlpSection.addMenuItem(effectiveMenu);
        }

        this._tlpSection.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._tlpSection.addMenuItem(this._makeActionItem(
            _("Scan TLP hardware"),
            "energia-refresh.svg",
            false,
            () => this._runTlpAction("probe", [], _("Scan TLP hardware"))));
    }

    _buildBatteryCareItems(careMenu, care) {
        const batteryName = care.batteryName || "BAT0";

        if (care.mode === "binary") {
            const isChargeTypes = care.binaryKind === "charge_types";
            const label = isChargeTypes ?
                _("Long life mode (%s)").format(batteryName) :
                _("Conservation mode (%s)").format(batteryName);
            const toggle = new PopupMenu.PopupSwitchMenuItem(label, !!care.binaryActive);
            this._addMenuIcon(toggle, "energia-tlp-battery-care.svg");
            toggle.connect("toggled", (item, newState) => {
                const stop = newState ? "1" : "0";
                const actionLabel = isChargeTypes ?
                    (newState ? _("Long life mode enabled") : _("Long life mode disabled")) :
                    (newState ? _("Conservation mode enabled") : _("Conservation mode disabled"));
                this._runTlpAction("setcharge", ["0", stop, batteryName], actionLabel);
            });
            careMenu.menu.addMenuItem(toggle);
        } else if (care.mode === "percent" || care.mode === "percent-stop") {
            let startValue = care.start;
            let stopValue = care.stop;
            const isPercent = care.mode === "percent";

            const summaryText = () => {
                return isPercent ?
                    _("Charge thresholds: %d%% to %d%%").format(startValue, stopValue) :
                    _("Stop threshold: %d%%").format(stopValue);
            };
            const summary = new PopupMenu.PopupMenuItem(summaryText(), {
                reactive: false,
                style_class: "energia-tlp-info",
            });
            this._addMenuIcon(summary, "energia-tlp-battery-care.svg");
            careMenu.menu.addMenuItem(summary);

            if (isPercent) {
                const startSlider = new ThresholdSlider(_("Start"), startValue, (percent) => {
                    startValue = percent;
                    summary.setLabel(summaryText());
                });
                careMenu.menu.addMenuItem(startSlider);
            }
            const stopSlider = new ThresholdSlider(_("Stop"), stopValue, (percent) => {
                stopValue = percent;
                summary.setLabel(summaryText());
            });
            careMenu.menu.addMenuItem(stopSlider);

            const applyItem = new PopupMenu.PopupMenuItem(_("Apply charge thresholds"));
            applyItem.connect("activate", () => {
                const start = isPercent ? startValue : 0;
                if (isPercent && start >= stopValue) {
                    Main.notify(
                        _("Invalid charge thresholds"),
                        _("The start threshold must be lower than the stop threshold"));
                    return;
                }
                this._runTlpAction(
                    "setcharge",
                    [String(start), String(stopValue), batteryName],
                    _("Apply charge thresholds"));
            });
            careMenu.menu.addMenuItem(applyItem);
        } else {
            const infoRow = new PopupMenu.PopupMenuItem(
                _("Battery care is not available on this hardware"),
                { reactive: false, style_class: "energia-tlp-info" });
            this._addMenuIcon(infoRow, "energia-tlp-error.svg");
            careMenu.menu.addMenuItem(infoRow);
        }

        if (care.hasBattery) {
            careMenu.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            careMenu.menu.addMenuItem(this._makeActionItem(
                _("Charge to full"),
                "energia-battery-charging-100.svg",
                false,
                () => this._runTlpAction("fullcharge", [batteryName], _("Charge to full"))));
            careMenu.menu.addMenuItem(this._makeActionItem(
                _("Charge once"),
                "energia-battery-charging-050.svg",
                false,
                () => this._runTlpAction("chargeonce", [batteryName], _("Charge once"))));
            careMenu.menu.addMenuItem(this._makeActionItem(
                _("Discharge battery"),
                "energia-battery-000.svg",
                false,
                () => this._runTlpAction("discharge", [batteryName], _("Discharge battery"))));
            careMenu.menu.addMenuItem(this._makeActionItem(
                _("Recalibrate battery"),
                "energia-refresh.svg",
                false,
                () => this._runTlpAction("recalibrate", [batteryName], _("Recalibrate battery"))));
        }
    }

    _runTlpAction(action, args, label) {
        if (!Tlp || !this._tlpEnabled || this._tlpBusy) {
            return;
        }
        this._tlpBusy = true;
        this.menu.close();

        Tlp.runHelper(this._appPath, action, args, (payload, error) => {
            this._tlpBusy = false;
            if (this._destroyed) {
                return;
            }
            if (error) {
                if (error.code === "cancelled") {
                    global.log("Energia: TLP action '" + action + "' was cancelled by the user");
                    Main.notify(_("Authorization was cancelled"));
                } else {
                    global.logError("Energia: TLP action '" + action + "' failed: " +
                        (error.message || error.code));
                    Main.notify(_("TLP action failed"), error.message || error.code);
                }
                return;
            }

            if (payload.probe && payload.probe.stat_exit === 0) {
                try {
                    this._tlpProbe = Tlp.parseProbe(
                        payload.probe.stat_system,
                        payload.probe.stat_battery);
                    Tlp.writeProbeCache({
                        probe: this._tlpProbe,
                        version: this._tlpInfo ? this._tlpInfo.version : null,
                    });
                } catch (e) {
                    global.logError("Energia: cannot parse TLP probe output: " + e.message);
                }
            }

            if (!payload.ok) {
                const message = String(payload.message || payload.stderr ||
                    payload.stdout || _("Unknown error"));
                global.logError("Energia: TLP action '" + action + "' failed: " + message);
                Main.notify(_("TLP action failed"), message);
            } else {
                global.log("Energia: TLP action '" + action + "' completed");
                const text = label ? _("%s: done").format(label) : _("TLP: done");
                Main.notify(text);
            }

            this._refreshTlpState();
            this._buildTlpSection();
            this._updateIconOverlay();
            this._applyTooltip();
        });
    }

    on_applet_removed_from_panel() {
        this._destroyed = true;
        if (this._brightness) {
            this._brightness.cleanup();
        }
        if (this._keyboard) {
            this._keyboard.cleanup();
        }
        Main.systrayManager.unregisterTrayIconReplacement(this._metadata.uuid);

        if (this._csdPowerWatchId) {
            Gio.bus_unwatch_name(this._csdPowerWatchId);
            this._csdPowerWatchId = 0;
        }
        if (this._powerProxy && this._powerPropsId) {
            try {
                this._powerProxy.disconnect(this._powerPropsId);
            } catch (e) {
                // proxy is gone
            }
            this._powerPropsId = 0;
        }
        if (this._profilesProxy && this._profilesSignalId) {
            try {
                this._profilesProxy.disconnect(this._profilesSignalId);
            } catch (e) {
                // proxy is gone
            }
            this._profilesSignalId = 0;
        }
        if (this._panelEditModeId) {
            global.settings.disconnect(this._panelEditModeId);
            this._panelEditModeId = 0;
        }
        if (this._aliasesChangedId) {
            global.settings.disconnect(this._aliasesChangedId);
            this._aliasesChangedId = 0;
        }
        if (this._settings) {
            this._settings.finalize();
        }
    }
}

// Loads the TLP helper module from the applet lib directory. The directory
// is added to imports.searchPath only for the import and removed again.
function _loadLib(metadata) {
    const basePath = metadata && metadata.path;
    if (!basePath) {
        global.logError("Energia: applet metadata has no path; TLP support is unavailable");
        return false;
    }
    const libPath = GLib.build_filenamev([basePath, "lib"]);
    const added = imports.searchPath.indexOf(libPath) === -1;
    if (added) {
        imports.searchPath.unshift(libPath);
    }
    try {
        Tlp = imports.energiaTlp;
    } catch (e) {
        Tlp = null;
        global.logError("Energia: cannot load TLP helper module: " + e.message);
    } finally {
        if (added) {
            const index = imports.searchPath.indexOf(libPath);
            if (index !== -1) {
                imports.searchPath.splice(index, 1);
            }
        }
    }
    return !!Tlp;
}

function main(metadata, orientation, panel_height, instance_id) {
    const uuid = metadata.uuid;
    Gettext.bindtextdomain(uuid, GLib.get_home_dir() + "/.local/share/locale");
    _ = function(str) {
        return Gettext.dgettext(uuid, str);
    };
    ngettext = function(singular, plural, count) {
        return Gettext.dngettext(uuid, singular, plural, count);
    };

    _loadLib(metadata);
    return new EnergiaApplet(metadata, orientation, panel_height, instance_id);
}
