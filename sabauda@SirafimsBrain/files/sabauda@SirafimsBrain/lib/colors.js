// Shared color helpers for Sabauda.
//
// One implementation for hex normalization, RGBA conversion and the color
// chooser parser, used by both the applet and the annotation editor.
// Keep this module free of UI and gettext so it can be loaded in any order.

const DEFAULT_HEX = "#df2b2b";

var normalizeHex = function(value) {
    let text = String(value || "").trim().replace(/^#/, "");
    if (/^[0-9a-fA-F]{3}$/.test(text)) {
        text = text[0] + text[0] + text[1] + text[1] + text[2] + text[2];
    }
    if (!/^[0-9a-fA-F]{6}$/.test(text)) {
        return null;
    }
    return "#" + text.toLowerCase();
};

var hexToRgba = function(hex) {
    const normalized = normalizeHex(hex) || DEFAULT_HEX;
    return [
        parseInt(normalized.slice(1, 3), 16) / 255,
        parseInt(normalized.slice(3, 5), 16) / 255,
        parseInt(normalized.slice(5, 7), 16) / 255,
        1.0,
    ];
};

var rgbaToHex = function(rgba) {
    const channel = (value) => {
        const clamped = Math.max(0, Math.min(255, Math.round(value * 255)));
        return ("0" + clamped.toString(16)).slice(-2);
    };
    return ("#" + channel(rgba[0]) + channel(rgba[1]) + channel(rgba[2])).toLowerCase();
};

var rgbToHex = function(red, green, blue) {
    const channel = (value) => {
        const clamped = Math.max(0, Math.min(255, Math.round(value)));
        return ("0" + clamped.toString(16)).slice(-2);
    };
    return ("#" + channel(red) + channel(green) + channel(blue)).toLowerCase();
};

// Mixes a color toward white (target 255) or black (target 0).
var mixHex = function(hex, target, amount) {
    const normalized = normalizeHex(hex) || DEFAULT_HEX;
    const channels = [1, 3, 5].map((offset) => {
        const value = parseInt(normalized.slice(offset, offset + 2), 16);
        return Math.round(value + (target - value) * amount);
    });
    return rgbToHex(channels[0], channels[1], channels[2]);
};

// Parses a settings color value into the RGBA list the editor uses. The
// settings color chooser writes rgb()/rgba() strings, older values are
// hexadecimal RGB. An invalid value falls back to the default red.
var parseColor = function(value) {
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
    const normalized = normalizeHex(raw);
    if (!normalized) {
        return fallback;
    }
    return hexToRgba(normalized);
};
