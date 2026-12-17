// Capture backends for Sabauda.
// See ../../__doc.md section 5 (Capture backends).
//
// This file currently implements the compositor-native backend based on
// Cinnamon.Screenshot. The portal/CLI fallbacks are planned separately.

const Cinnamon = imports.gi.Cinnamon;

let _ = function(str) {
    return str;
};

function setGettext(translate) {
    _ = translate;
}

var CaptureError = class CaptureError extends Error {
    constructor(message, cancelled = false) {
        super(message);
        this.name = "CaptureError";
        this.cancelled = cancelled === true;
    }
}

var CinnamonScreenshotBackend = class CinnamonScreenshotBackend {
    constructor(options = {}) {
        this._includeCursor = options.includeCursor === true;
        this._includeFrame = options.includeFrame !== false;
    }

    static detect() {
        return typeof Cinnamon.Screenshot === "function";
    }

    // mode: "fullscreen" | "window" | "area"
    // options: { filename: string, rect?: { x, y, width, height } }
    // Resolves with { path, width, height }.
    capture(mode, options = {}) {
        return new Promise((resolve, reject) => {
            if (!CinnamonScreenshotBackend.detect()) {
                reject(new CaptureError(_("The Cinnamon screenshot service is not available.")));
                return;
            }

            const filename = options.filename;
            if (!filename) {
                reject(new CaptureError(_("No output file was given for the screenshot.")));
                return;
            }

            const callback = (screenshot, success, area) => {
                if (success) {
                    resolve({
                        path: filename,
                        width: area ? area.width : 0,
                        height: area ? area.height : 0,
                        area: area,
                    });
                } else {
                    reject(new CaptureError(_("Failed to save the screenshot to %s.").format(filename)));
                }
            };

            try {
                const screenshot = new Cinnamon.Screenshot();
                if (mode === "fullscreen") {
                    screenshot.screenshot(this._includeCursor, filename, callback);
                } else if (mode === "window") {
                    screenshot.screenshot_window(this._includeFrame, this._includeCursor, filename, callback);
                } else if (mode === "area") {
                    const rect = options.rect;
                    if (!rect || rect.width <= 0 || rect.height <= 0) {
                        reject(new CaptureError(_("The selected area is empty.")));
                        return;
                    }
                    // Selection coordinates are in Clutter stage units.
                    // Cinnamon.Screenshot.screenshot_area expects the same units
                    // (Cinnamon scales by global.ui_scale only for external callers).
                    screenshot.screenshot_area(
                        this._includeCursor,
                        rect.x,
                        rect.y,
                        rect.width,
                        rect.height,
                        filename,
                        callback
                    );
                } else {
                    reject(new CaptureError(_("Unknown capture mode: %s").format(mode)));
                }
            } catch (e) {
                reject(new CaptureError(_("Screenshot request failed: %s").format(e.message)));
            }
        });
    }
}
