# Sabauda — technical documentation

> Status: **base implementation (0.4.0).** The `Cinnamon.Screenshot`
> backend implements fullscreen, window and area capture. The applet menu
> triggers them, saves PNG files to the configured directory, copies the
> image to the clipboard, shows notifications and supports delay, pointer,
> frame and flash settings. A native annotation editor (rectangle,
> ellipse, arrow, line, highlight, text) is implemented on top of
> Cairo/Pango inside the Cinnamon process — no extra package is needed.
> Portal/CLI fallbacks and filename settings beyond the current GLib
> pattern are still planned.

Project documentation (not shipped to users): this file lives in the spice
root (`sabauda@SirafimsBrain/__doc.md`), **outside** `files/`, exactly like
`README.md`, `info.json` and `screenshot.png`.

## 1. What Sabauda is

Sabauda is a Cinnamon **panel applet** for taking desktop screenshots:
full screen, active window, selected area, and delayed capture, with the
result saved to disk and copied to the clipboard. Why a separate applet
when Cinnamon ships screenshot shortcuts? The panel entry point, configurable
defaults (output directory, file name pattern, delay, options, notification)
and a single place to extend (the annotation editor, see §11) are the
product. A capture *engine* is deliberately not reinvented — see §5.

Reference spices consulted for structure/metadata only (no code copied):
`mint-screenshot@khumnath` (applet) and `cinnamon-screenshot@hilyxx`
(extension). Their file layouts informed the module split in §4.

## 2. Identity

| Item | Value |
|---|---|
| UUID (directory names everywhere) | `sabauda@SirafimsBrain` |
| Display name (`metadata.json:name`) | `Sabauda` |
| Author (`info.json:author`, GitHub user) | `SirafimsBrain` |
| Version (`metadata.json:version`) | `0.4.0` |
| License | GPLv3 (repo root `LICENSE`) |
| Repository | https://github.com/SirafimsBrain/Cinnamon |

## 3. Requirements

### 3.1 Baseline (development and primary test target)

Verified on the development machine (2026-12-16):

| Component | Observed |
|---|---|
| Distribution | LMDE 7 "gigi" (Debian 13 "trixie"), `ID_LIKE=debian` |
| Desktop | Cinnamon **6.6.9**, session `x11` / `cinnamon` |
| Window manager | Muffin `6.6.3+gigi` (`gir1.2-meta-muffin`) |
| JS runtime | `cjs 128.0` (SpiderMonkey 128; there is no standalone `gjs` binary) |
| `gnome-screenshot` | `41.0+mint2+gigi` (fallback for future use only) |
| `xdg-desktop-portal` | `1.20.3+ds-1` with `xapp` 1.1.3 and `gtk` 1.15.3 backends; `org.freedesktop.portal.Screenshot` reports `version 2` |
| `grim` | 1.4.0 (present, but wlroots-only — see §5.4) |
| `flameshot` | present on this machine, **not** a hard dependency |
| Python3 + Pillow | build-time only (icon generation/validation), not a runtime dependency of the applet |

JavaScript syntax must stay within what Cinnamon 6.6's `cjs` supports
(ES2020-class features are safe; no top-level `await`, no Node APIs).

### 3.2 Forward target: Cinnamon 6.8 + Wayland

- Linux Mint's official blog (Monthly News, June 2026,
  https://blog.linuxmint.com?p=5046): in the next Cinnamon (6.8, expected
  with Linux Mint 23) Wayland support "will no longer be considered
  experimental"; X11 remains fully supported.
- Consequences for Sabauda:
  - `metadata.json` declares `"cinnamon-version": ["6.6", "6.8"]`.
  - No X11-only API or external X11 tool is used without a
    session-independent path and a detected fallback (§5).
  - Upstream reports around the 6.7/6.8 cycle describe a first-party
    `cinnamon-screenshot` utility replacing `gnome-screenshot`, exposed
    over the XDG portal on Wayland. **Treat this as unverified until
    checked against a real 6.8 system** — the backend abstraction (§5.2)
    exists precisely so this can be adopted by adding one backend, not by
    rewriting the applet.
- Cinnamon 6.8 testing is a release gate, not an assumption: do not
  claim Wayland support in `README.md` until tested on a 6.8 Wayland
  session.

## 4. Architecture

```text
sabauda@SirafimsBrain/
├── README.md                       # user-facing (English)
├── __doc.md                        # this file (project-internal)
├── info.json                       # {"author": "SirafimsBrain"}
├── screenshot.png                  # placeholder — replace with a real screenshot before publishing
├── sabauda.png                     # original 2048x2048 icon source (not shipped)
└── files/
    └── sabauda@SirafimsBrain/
        ├── applet.js               # entry point + panel UI (only this runs at load)
        ├── metadata.json
        ├── icon.png                # 256x256 RGBA square applet icon (generated from sabauda.png)
        ├── settings-schema.json
        ├── lib/
        │   ├── capture.js          # Cinnamon.Screenshot backend + CaptureError
        │   ├── clipboard.js        # copy saved PNG to clipboard via St.Clipboard
        │   ├── areaSelector.js     # modal area-selection overlay for "area" mode
        │   ├── annotationEditor.js # modal Cairo/Pango annotation editor
        │   └── capabilities.js     # optional-feature detection (never crash on a missing lib)
        └── po/                     # gettext: <UUID>.pot and *.po (generated via cinnamon-xlet-makepot)
```

Module loading inside Cinnamon: `main()` reads the installed applet path
from `imports.ui.appletManager.appletMeta[uuid].path`, adds it to
`imports.searchPath` and loads the core capture, clipboard and area-selector
modules. The capability probe is loaded before the annotation module; the
latter is imported in a guarded `try`/`catch`, so a missing Cairo/Pango
library cannot prevent the screenshot applet from loading. No `require()`
is used. Exported module symbols use `var`, as required by Cinnamon's legacy
module loader.

Entry-point contract (applet.js):

```js
function main(metadata, orientation, panel_height, instance_id) {
    return new SabaudaApplet(metadata, orientation, panel_height, instance_id);
}
```

Current `applet.js`: applet icon from `icon.png` + tooltip + context menu
(`new Applet.AppletPopupMenu`) with "Full screen", "Window" and "Select
area". Each item closes the menu, waits 200 ms for the popdown animation,
applies the configured delay, optionally shows the area selector, builds an
output path (`<save-directory>/<filename-pattern>.png`, creating the
directory if needed) and calls the `Cinnamon.Screenshot` backend. After a
successful capture it optionally flashes the captured area, copies the PNG
to the clipboard through `lib/clipboard.js`, and shows a notification. If
`annotate-after-capture` is enabled and the native editor is available, the
editor opens after the PNG is saved; cancelling leaves that original PNG
untouched. Escape cancels area selection (not an error). Results and errors are written
with `global.log()` / `global.logError()`.

Icon pipeline: `sabauda@SirafimsBrain/sabauda.png` (2048x2048 RGBA) is
cropped to its non-transparent bounds, centered on a square transparent
canvas with 4% padding, resized to 256x256 with Lanczos filtering and saved
as `files/sabauda@SirafimsBrain/icon.png`. `applet.js` loads it with
`set_applet_icon_path`. The source file stays in the spice root and is not
shipped; `files/` contains only the UUID directory.

## 5. Capture backends (the core design decision)

All capture goes through one internal interface so session differences
stay in one place:

```text
CaptureBackend.detect()        -> bool   (usable in this session?)
CaptureBackend.capture(mode)   -> Promise<{ path, width, height, area }>  (or throws CaptureError)
mode ∈ "fullscreen" | "window" | "area"
```

Selection order is by runtime feature detection, never by parsing
`XDG_SESSION_TYPE` alone (an applet runs inside the Cinnamon process and
must not trust environment strings over actual API availability).

### 5.1 Preferred: compositor-native `Cinnamon.Screenshot`

Verified on this machine in Cinnamon 6.6.9's own sources:

- `imports.gi.Cinnamon.Screenshot` object with async methods
  `screenshot_area(...)`, `screenshot_window(...)`, `screenshot(...)`
  writing directly to a filename (used by
  `/usr/share/cinnamon/js/ui/screenshot.js`).
- The same operations are exported on D-Bus by Cinnamon itself:
  `org.Cinnamon.ScreenshotArea / ScreenshotWindow / Screenshot`
  (`/usr/share/cinnamon/js/ui/cinnamonDBus.js`) and, for
  `gnome-screenshot` compatibility, `org.gnome.Shell.Screenshot`
  (`ScreenshotService` in `screenshot.js`).

This is the preferred backend because the applet already runs inside
Cinnamon: no external process, no X11 client round-trip, window frames /
shadows handled by Muffin, and it is the mechanism a future Muffin-Wayland
build must keep working for its own `org.gnome.Shell.Screenshot`
compatibility (that service is also what makes the GNOME portal backend
work on Cinnamon at all — see linuxmint/cinnamon-desktop#202).

Notes:

- Coordinate scaling: `screenshot.js` multiplies by `global.ui_scale` for
  external callers; the applet calls `Cinnamon.Screenshot.screenshot_area`
  with Clutter stage coordinates directly and expects the same units.
  HiDPI/multi-monitor area scaling still needs a manual test on such a
  display.
- `include_cursor` / `include_frame` parameters are wired to settings.
  Flash is implemented applet-side with `imports.ui.flashspot.Flashspot`
  using the area returned by the screenshot callback.

### 5.2 Wayland (6.8) strategy

1. First try the compositor-native backend (§5.1) — feature-detect
   `imports.gi.Cinnamon.Screenshot`, do not assume it is X11-only.
2. If unavailable, use `org.freedesktop.portal.Screenshot`
   (`org.freedesktop.portal.Desktop` at
   `/org/freedesktop/portal/desktop`): call `Screenshot(parent_window,
   options)` with a `handle_token`, then read the `uri` result from the
   `Response` signal. This is the documented cross-desktop Wayland path
   and the one Flameshot ≥14 and other tools converged on. On the current
   LMDE 7 system the portal frontend exists (`version 2`) but the
   distributed config (`x-cinnamon-portals.conf`) prefers `xapp`/`gtk`
   with no Screenshot backend configured — i.e. on 6.6/X11 the portal is
   **not** a reliable primary path; it becomes relevant on 6.8.
   `ScreenCast` (PipeWire) is out of scope for still screenshots.
3. If the first-party `cinnamon-screenshot` binary (reported for the
   6.7/6.8 cycle) ships, add it as a CLI backend behind the same
   interface; do not hard-depend on it before it exists on user systems.

### 5.3 Fallback: `gnome-screenshot` CLI (X11 only)

Present on every Mint/LMDE system today (`41.0+mint2+gigi` here):
`-f <file>`, `-w` window, `-a` area, `-d <seconds>` delay,
`-p` pointer, `-c` clipboard. Use only when §5.1 is unavailable **and**
the session is X11. Detect the binary with `GLib.find_program_in_path`;
if missing, degrade with a user-visible error, never silently.

### 5.4 Explicitly rejected as primary: `grim`

`grim` speaks `wlr-screencopy`, implemented by wlroots compositors
(Sway/Hyprland/river…). Cinnamon/Muffin is not wlroots-based, so `grim`
must not be the Wayland strategy for Sabauda. It may be probed as an
absolute last resort only if a future Muffin grows wlroots protocols —
expect it to fail on Cinnamon and handle that failure cleanly.

`flameshot` is likewise never assumed: it is an optional external tool,
not part of a stock Mint install.

### 5.5 Session detection rules

- Feature-detect in this order: `Cinnamon.Screenshot` GI object →
  portal `Screenshot` interface version → `gnome-screenshot` binary on
  an X11 session.
- Cache the probe result per applet instance; re-probe only on
  reload/re-add (sessions do not change at runtime).
- Log the chosen backend once at startup via `global.log()` so bug
  reports show the active path.

## 6. Settings

Settings are defined **only** in `settings-schema.json` (Cinnamon xlet
settings UI). No GSettings schemas, no hand-editing of
`~/.config/cinnamon/spices/sabauda@SirafimsBrain/*.json`.

Implemented keys (bound in `applet.js` via `Settings.AppletSettings`):

| Key | Type | Default | Purpose |
|---|---|---|---|
| `save-directory` | entry | `~/Pictures/Screenshots` | output directory, created on demand |
| `filename-pattern` | entry | `Sabauda_%Y-%m-%d_%H-%M-%S` | GLib `DateTime` format; `.png` added if missing |
| `copy-clipboard` | switch | `true` | copy saved PNG to clipboard via `St.Clipboard` |
| `notify` | switch | `true` | desktop notification on save or error |
| `delay-seconds` | spinbutton | `0` | 0–60 s wait before capture |
| `include-pointer` | switch | `false` | draw mouse pointer |
| `include-frame` | switch | `true` | include window border/title bar in window mode |
| `flash` | switch | `false` | flash the captured area after capture |
| `annotate-after-capture` | switch | `false` | open the annotation editor right after a capture |
| `annotation-color` | entry | `#df2b2b` | default annotation colour, hexadecimal RGB |

## 7. Output and clipboard behaviour

- Default directory `~/Pictures/Screenshots`, created on demand with
  `GLib.mkdir_with_parents(dir, 0o755)`.
- PNG output only for now; the file name is generated from
  `filename-pattern` with local date/time, `/` replaced by `_`, and a
  numeric suffix added if the file already exists.
- Clipboard copy reads the saved PNG asynchronously
  (`Gio.File.load_contents_async`) and calls
  `St.Clipboard.get_default().set_content(St.ClipboardType.CLIPBOARD,
  "image/png", GLib.Bytes.new(contents))`. No external clipboard tool is
  needed; works through Cinnamon's own clipboard on X11 and Wayland.
- Errors (no backend, unwritable directory, failed clipboard copy) surface
  as a notification (when enabled) plus a log line; a cancelled interactive
  area selection is **not** an error.

## 8. Known limitations / open questions

1. `screenshot.png` in the spice root is still a generated placeholder.
   Replace it with a real screenshot before any spices submission.
2. Portal and `gnome-screenshot` fallback backends are not implemented yet;
   only `Cinnamon.Screenshot` exists.
3. Interactive area selection overlay (`lib/areaSelector.js`) was syntax
   checked and the backend area capture was tested with a fixed rectangle,
   but the drag/Escape interaction still needs a manual test in Cinnamon.
4. HiDPI and multi-monitor area scaling with `global.ui_scale` still needs
   a manual test on such a display setup.
5. Whether `Cinnamon.Screenshot` under Muffin-Wayland (6.8) keeps the
   6.6 signature is an upstream unknown; the portal backend (§5.2) is
   the hedge. Re-check `cinnamon/src` changelog when 6.8 is testable.
6. Multi-monitor "all monitors" stitching and window-shadow trimming
   (the known `gnome-screenshot` corner-transparency artefact on
   server-side decorations) are follow-ups, not v1 scope.
7. The annotation editor writes PNG only, and supports neither moving an
   already drawn annotation nor cropping. Both are planned (§11.3).

## 9. Development workflow

```bash
# from repo root, with upstream scripts cloned alongside (not vendored here)
./validate-spice sabauda@SirafimsBrain        # structural validation
./test-spice    sabauda@SirafimsBrain          # validate + install as devtest-… locally
./test-spice -r                                # remove all devtest- copies
cinnamon-xlet-makepot sabauda@SirafimsBrain/files/sabauda@SirafimsBrain  # refresh po/*.pot
```

Local dev install from the git `dev` checkout uses
`scripts/install-dev.sh`: it symlinks `files/sabauda@SirafimsBrain/` to
`~/.local/share/cinnamon/applets/sabauda@SirafimsBrain/`, adds
`panel1:right:12:sabauda@SirafimsBrain:15` to `org.cinnamon
enabled-applets` if missing, and calls `org.Cinnamon.ReloadXlet`. After a
change to files in `lib/`, restart Cinnamon with
`org.Cinnamon.RestartCinnamon true` because Cinnamon caches loaded
imports (ReloadXlet alone kept the old module).

Recorded dev install (2026-12-16, Cinnamon 6.6.9/X11):

- Symlink installed at `~/.local/share/cinnamon/applets/sabauda@SirafimsBrain`
  pointing to the repo `files/` directory.
- Applet enabled on `panel1` right side, instance id `15`.
- Cinnamon restarted through `org.Cinnamon.RestartCinnamon true`; log line
  `Sabauda: using Cinnamon.Screenshot capture backend` and
  `Loaded applet sabauda@SirafimsBrain` appeared in `~/.xsession-errors`.
- Capture tests through the loaded applet:
  - fullscreen: PNG saved to `~/Pictures/Screenshots/`, 4480x1440,
    clipboard `TARGETS` showed `image/png`, `xclip -t image/png -o` returned
    a valid PNG;
  - window: PNG saved, 2560x1440, clipboard updated with a valid PNG;
  - area backend with fixed rect `(100,100,300,200)`: PNG 300x200 saved.
- No applet errors in `~/.xsession-errors` after the final reload.

The `validate-spice`/`test-spice` scripts were not present in this checkout
when the annotation work was verified; local syntax, JSON and gettext
checks were run instead. The translation extractor `cinnamon-xlet-makepot`
requires Python `polib`.

JS syntax check without loading Cinnamon (parses only):

```bash
node --check files/sabauda@SirafimsBrain/applet.js
```

Release gate before bumping version / tagging (versioning +
`sabauda@<version>` tag rules): `validate-spice` clean,
loads on Cinnamon 6.6.9/X11, and — once claiming it — behaves on a
6.8/Wayland session.

## 10. Annotation editor

Implemented in `files/sabauda@SirafimsBrain/lib/annotationEditor.js` as a
modal, full-screen overlay on top of `Main.uiGroup`, opened with
`Main.pushModal()` and dismissed with `Main.popModal()`.

Rendering stack (all of it already present in Cinnamon):

| Layer | API | Used for |
|---|---|---|
| Widgets | `St.DrawingArea`, `St.Button`, `St.Entry`, `St.BoxLayout` | toolbar, canvas |
| Drawing | `imports.gi.cairo` (`Cairo.Context`) | shapes |
| Background | `Gdk.pixbuf_get_from_surface`, `Gdk.cairo_set_source_pixbuf` | the captured PNG |
| Text | `PangoCairo.create_layout`, `PangoCairo.show_layout` | text annotations |

There is no `St.Dialog` in Cinnamon 6.6, so the editor is a custom
overlay, exactly like `lib/areaSelector.js`.

### 10.1 Geometry

Annotations are stored as **vector data in the coordinates of the original
screenshot**, not in screen pixels. The canvas scale is applied by the
Cairo context, so the same drawing code renders the on-screen preview and
the full-resolution export. Text layouts are created on a scratch context
with an identity transformation matrix, so the Pango metrics stay in
screenshot pixels regardless of the canvas scale.

On a multi-monitor setup the editor stays on **one** monitor — the one the
pointer is on, otherwise the primary one (`global.display.get_monitor_geometry()`).
Stretching the canvas over two screens would cut the screenshot in half.

### 10.2 Tools and history

Rectangle, ellipse, arrow, freehand line, highlighter (translucent) and
text. Six colours, undo/redo (`Ctrl+Z` / `Ctrl+Y`), clear, save and
cancel. `Escape` cancels without touching the saved file.

The ellipse is built as a polyline instead of `cairo.arc()` under a
scaled context, because scaling a Cairo context also scales the pen width.

### 10.3 Saving

The result is rendered into an offscreen `Cairo.ImageSurface` at the
original resolution and written to a temporary file, which is then renamed
over the original. A failed render therefore never destroys the captured
screenshot, and cancelling the editor leaves the original file untouched.

## 11. План функционала (Functionality plan)

This section is the working plan: what is already implemented, what is
still open, and — most importantly — **how every feature depends on
external libraries**.

### 11.1 Dependency policy

**The applet must never crash because a third-party library is missing.**

If a dependency is absent, the corresponding feature is **blocked**, the
reason is shown to the user (menu entry greyed out, notification with the
cause), and the rest of the applet keeps working. The base functionality —
everything achievable without installing third-party libraries — must
always work.

The rules in practice:

1. Every optional dependency is probed once at load time in
   `lib/capabilities.js` (guarded `imports.gi[namespace]` access inside
   `try`/`catch`).
2. A probe returns `{ available, reason, package }`. The `reason` is the
   text shown to the user; the `package` is the `.deb` that would enable
   the feature.
3. A blocked feature is disabled in the UI; it never throws at use time.
4. The probe result is logged once via `global.log()` so bug reports show
   which optional features were active.
5. Base functionality never depends on a probe result.

### 11.2 Dependency categories

Each implementation path belongs to one category. A capability may have
multiple implementation paths (for example, Python Pillow versus
ImageMagick for GIF output), which are listed separately.

**Category A — native, no installation required.**
Everything Cinnamon already provides. This is the base functionality and
must always work.

| Feature | Depends on | Status |
|---|---|---|
| Fullscreen / window / area capture | `imports.gi.Cinnamon.Screenshot` | done (§5.1) |
| Save PNG, filename pattern, directory | `GLib` | done (§6, §7) |
| Copy to clipboard | `St.Clipboard` | done (§7) |
| Notifications, flash | `imports.ui.main`, `imports.ui.flashspot` | done |
| Area selection overlay | `St`, `Clutter` | done |
| Annotation editor | `Cairo`, `Pango`, `PangoCairo`, `St`, `GdkPixbuf` | done (§10) |
| Undo/redo, crop-free vector annotations | in-process JS | done (§10) |
| Desktop notifications of blocked features | `Main.notify` | done |

**Category B — Python, no user installation required.**
`python3-gi`, `python3-gi-cairo`, `python3-cairo`, `python3-pil` and
`python3-dbus` are already **direct dependencies of the `cinnamon`
package** on Mint/LMDE, so they are present on every system that runs
Cinnamon at all. A Python implementation therefore also needs no
installation — but it does need a separate process, an IPC channel and a
GTK event loop, which is why Category A is preferred wherever the same
result is reachable.

| Feature | Python modules / package | Status |
|---|---|---|
| Screenshot → PNG conversion, image post-processing | `python3-pil` (Pillow; direct dependency of `cinnamon` on Mint/LMDE) | open; GIF can be written from Python without an extra install on supported systems |
| Portal calls over D-Bus | `python3-dbus` (direct dependency of `cinnamon`) | open (better done in GJS via `Gio.DBusProxy`) |
| Extra X11 capture backend (`Gdk.pixbuf_get_from_window`) | `python3-gi` (direct dependency of `cinnamon`) | open |

**Category C — requires installing a `.deb` on the supported Cinnamon
system.** These are genuinely optional; the applet must degrade gracefully
without them.

| Feature | Package | Without the package |
|---|---|---|
| Window enumeration / highlighting on hover (from GJS or Python GI) | `gir1.2-wnck-3.0` | feature disabled, explanation shown |
| CLI capture fallback | `gnome-screenshot` | fallback unavailable |
| Optional GIF backend when Python is not used | `imagemagick` | GIF export remains unavailable; PNG/JPEG suggested |

Image crop / resize / rotate do **not** require ImageMagick: implement them
with Cairo/GdkPixbuf natively. Python Pillow is an alternative post-processing
path, but adds a subprocess and IPC layer. `gir1.2-wnck-3.0` is not a direct
dependency of the `cinnamon` package, so it must be installed separately;
it is the only currently identified `.deb` needed for a planned interactive
feature.

### 11.3 Roadmap

Ordered by value and by how much they depend on other work.

1. **Annotation editor** — done (§10). Rectangle, ellipse, arrow, line,
   highlight, text, undo/redo, native export.
2. **Annotation refinement** — move / resize / rotate existing annotations,
   crop, thickness and font-size controls, per-annotation selection.
3. **Output formats** — JPEG / WebP through `GdkPixbuf.savev` (no extra
   package). GIF can be written with the already-present Python Pillow on
   supported Mint/LMDE systems, but requires a Python integration path;
   ImageMagick is the optional `.deb` alternative (§11.2).
4. **Capture options** — timer with a visible countdown, custom delay,
   multi-monitor "all screens" stitching.
5. **Wayland fallback** — `org.freedesktop.portal.Screenshot` over
   `Gio.DBusProxy` in GJS (no `python-dbus` needed) for Cinnamon 6.8.
6. **Window capture refinements** — window list, window highlighting
   (needs `gir1.2-wnck-3.0`, blocked gracefully until installed).
7. **Share / upload** — deliberately last: it introduces a network
   dependency and a privacy question that this project has not answered.

### 11.4 Verification record for the annotation editor (2026-12-16)

Tested in the live session (Cinnamon 6.6.9, X11, two monitors):

- `lib/capabilities.js` probe reports `annotation-editor: available`,
  `wnck-typelib: available` (Wnck is present here),
  `gif-export: disabled` (not implemented; GdkPixbuf cannot write GIF),
  `gnome-screenshot-binary: available`.
- Applet loads, menu shows `Full screen | Window | Select area | Annotate
  the last screenshot`.
- The editor opens as a modal overlay; the toolbar and the canvas are
  drawn over the desktop on the monitor under the pointer.
- All six annotation types render correctly (verified on a generated PNG).
- Event handling was driven through the real handlers: press → motion →
  release creates a rectangle, an arrow, an ellipse and a text annotation.
- Undo/redo sequence `4 → 3 → 2 → 3 → 4` and `clear → 0 → undo → 4`
  behaves correctly.
- Save renders at the original resolution, writes the temporary file and
  renames it over the original; the temporary file is gone afterwards and
  the original is intact when the editor is cancelled.

## 12. References

- Upstream structure + validation:
  https://github.com/linuxmint/cinnamon-spices-applets (README, `validate-spice`, `test-spice`)
- Extensions equivalent:
  https://github.com/linuxmint/cinnamon-spices-extensions
- Cinnamon 6.8 / Wayland intention:
  https://blog.linuxmint.com?p=5046 (Linux Mint Monthly News, June 2026)
- Portal-uses-`org.gnome.Shell.Screenshot` on Cinnamon:
  https://github.com/linuxmint/cinnamon-desktop/issues/202
- Local (6.6.9) ground truth: `/usr/share/cinnamon/js/ui/screenshot.js`,
  `/usr/share/cinnamon/js/ui/cinnamonDBus.js`,
  `/usr/share/cinnamon/js/ui/settings.js`, `/usr/share/cinnamon/St-1.0.gir`
- Reference layouts only (no code copied): `mint-screenshot@khumnath`,
  `cinnamon-screenshot@hilyxx`
