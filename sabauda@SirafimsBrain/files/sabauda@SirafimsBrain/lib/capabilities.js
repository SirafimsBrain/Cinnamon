// Optional feature detection for Sabauda.
//
// The applet must never crash because an optional dependency is missing.
// Every optional capability is probed here once, at load time, and the
// result is either "available" or "unavailable with a reason". Features
// that are unavailable are disabled in the UI and the reason is shown to
// the user instead of throwing an error.
//
// See ../../__doc.md, section "Dependency policy" for the categories
// (native / Python / .deb) and the degradation rules.

const GLib = imports.gi.GLib;

let _ = function(str) {
    return str;
};

function setGettext(translate) {
    _ = translate;
}

function _hasTypelib(namespace, version) {
    // Accessing a namespace whose typelib is missing throws in GJS, so the
    // probe has to be guarded. Only the namespace itself is touched here.
    try {
        if (version) {
            imports.gi.versions[namespace] = version;
        }
        return imports.gi[namespace] !== undefined;
    } catch (e) {
        return false;
    }
}

var Capabilities = class Capabilities {
    constructor() {
        this._features = {};
        this._probeAll();
    }

    _probeAll() {
        this._features = {
            "annotation-editor": this._probeAnnotationEditor(),
            "wnck-typelib": this._probeWnck(),
            "gif-export": this._probeGifExport(),
            "gnome-screenshot-binary": this._probeCliScreenshot(),
        };
    }

    // The annotation editor is written against Cairo, Pango and St only -
    // all of them are part of Cinnamon itself, so it is available unless
    // the session runs without the matching typelibs.
    _probeAnnotationEditor() {
        if (!_hasTypelib("cairo", "1.0")) {
            return {
                available: false,
                reason: _("The Cairo typelib is missing, so the annotation editor cannot start."),
                package: "gir1.2-freedesktop",
            };
        }
        if (!_hasTypelib("Pango", "1.0") || !_hasTypelib("PangoCairo", "1.0")) {
            return {
                available: false,
                reason: _("The Pango typelib is missing, so the annotation editor cannot draw text."),
                package: "gir1.2-pango-1.0",
            };
        }
        if (!_hasTypelib("Gdk", "3.0") || !_hasTypelib("GdkPixbuf", "2.0")
            || !_hasTypelib("St", null) || !_hasTypelib("Clutter", null)) {
            return {
                available: false,
                reason: _("A Cinnamon graphics typelib (Gdk, GdkPixbuf, St or Clutter) is missing, so the annotation editor cannot start."),
                package: "cinnamon",
            };
        }
        return { available: true, reason: "", package: "" };
    }

    // Window highlighting needs the Wnck typelib, which is NOT a dependency
    // of the cinnamon package - it has to be installed separately.
    _probeWnck() {
        if (_hasTypelib("Wnck", "3.0")) {
            return { available: true, reason: "", package: "" };
        }
        return {
            available: false,
            reason: _("The Wnck typelib is not installed, so window highlighting is disabled. "
                + "Install the package gir1.2-wnck-3.0 to enable it."),
            package: "gir1.2-wnck-3.0",
        };
    }

    // GIF export is not implemented yet. This GdkPixbuf build can read GIF
    // but cannot write it; future choices are Python Pillow or ImageMagick.
    _probeGifExport() {
        return {
            available: false,
            reason: _("GIF export is not implemented. This GdkPixbuf build cannot write GIF files; use PNG or JPEG instead."),
            package: "",
        };
    }

    // gnome-screenshot is the CLI fallback backend; it ships with Mint but
    // is not guaranteed on every system.
    _probeCliScreenshot() {
        if (GLib.find_program_in_path("gnome-screenshot")) {
            return { available: true, reason: "", package: "gnome-screenshot" };
        }
        return {
            available: false,
            reason: _("gnome-screenshot was not found, so the command line capture fallback is disabled."),
            package: "gnome-screenshot",
        };
    }

    // Public API ------------------------------------------------------------

    get(name) {
        const feature = this._features[name];
        if (!feature) {
            return {
                available: false,
                reason: _("The feature %s is not implemented in this version.").format(name),
                package: "",
            };
        }
        return feature;
    }

    isAvailable(name) {
        return this.get(name).available;
    }

    // Reason text for a disabled feature, empty string when it is usable.
    reason(name) {
        const feature = this.get(name);
        return feature.available ? "" : feature.reason;
    }

    // Human readable summary, logged once at applet start.
    summary() {
        const lines = [];
        for (const name of Object.keys(this._features)) {
            const feature = this._features[name];
            lines.push(name + (feature.available ? ": available" : ": disabled (" + feature.reason + ")"));
        }
        return lines.join("\n");
    }
};
