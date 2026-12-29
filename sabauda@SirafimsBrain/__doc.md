# Sabauda — technical documentation

> Status: **base implementation (0.14.2).** The `Cinnamon.Screenshot`
> backend implements fullscreen, monitor and area capture. The applet menu
> triggers them, optionally saves PNG files to the configured directory,
> copies the image to the clipboard, shows notifications and supports delay
> with a countdown shown as large digits on the applet icon, pointer, frame
> and flash settings. A native annotation editor (pointer,
> rectangle, ellipse, arrow, straight line, freehand line, highlight, text,
> blur rectangle, blur ellipse, blur brush) is implemented on top of
> Cairo/Pango inside the Cinnamon process — no extra package is needed. It
> has a floating, movable toolbar with icon buttons, a thickness control
> (1-64 px), a color palette (last four colors, grayscale, classic web
> colors, lighter and darker tones, HTML/RGB custom color), smooth freehand
> strokes, in-place text editing with searchable font and size selectors,
> resizable objects with drag handles, an object list with color dots,
> per-object shadows (marked in the object list), configurable panel font
> and shadow, and shared colour helpers in `lib/colors.js`.
> It opens after a capture by default. The settings window has tabs: Basic
> settings, Annotations, Annotation panel, Tools (per-tool enable switches),
> Shortcuts (per-tool keybindings, each shown only when its tool is enabled)
> and About (application icon above the description). UI strings are localized
> into Russian, German and Traditional Chinese, with English as the default
> fallback. Portal/CLI fallbacks and filename settings beyond the current
> GLib pattern are still planned.

Project documentation (not shipped to users): this file lives in the spice
root (`sabauda@SirafimsBrain/__doc.md`), **outside** `files/`, exactly like
`README.md`, `info.json` and `screenshot.png`.

## 1. What Sabauda is

Sabauda is a Cinnamon **panel applet** for taking desktop screenshots:
full screen, selected monitor, selected area, and delayed capture, with the
result saved to disk and copied to the clipboard. Why a separate applet
when Cinnamon ships screenshot shortcuts? The panel entry point, configurable
defaults (output directory, file name pattern, delay, options, notification)
and a single place to extend (the annotation editor, see §10) are the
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
| Version (`metadata.json:version`) | `0.14.2` (bump rules: see repo `AGENTS.md`) |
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
        │   ├── monitorSelector.js  # modal monitor picker for "monitor" mode
        │   ├── annotationEditor.js # modal Cairo/Pango annotation editor
        │   ├── colors.js           # shared colour parsing/hex/RGBA helpers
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
(`new Applet.AppletPopupMenu`) with "Full screen", "Select monitor",
"Select area" and "Annotate the last screenshot". Each capture row also carries a
clock button (`sabauda-delay` symbolic SVG from `icons/`, in the last
`span: -1` action cell): clicking the row label captures immediately,
clicking its clock button captures after the configured
`delay-seconds` (shown as large red countdown digits layered over the
applet icon, hidden again before the capture itself so they never land
in a screenshot). Either way the menu closes first, waits 200 ms for
the popdown animation, then optionally shows the monitor picker or the area
selector, builds
an output path
(`<save-directory>/<filename-pattern>.png`, creating the directory if
needed) and calls the `Cinnamon.Screenshot` backend. When the configured
directory is empty or still the default `~/Pictures/Screenshots`, the
applet resolves the user's XDG Pictures folder with
`GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_PICTURES)` and uses
its `Screenshots` subfolder, so localized desktops (for example Russian
`~/Изображения`) work as expected.

After a successful capture the applet optionally flashes the captured area,
copies the PNG to the clipboard through `lib/clipboard.js`, and shows a
notification. If `annotate-after-capture` is enabled (the default) and the
native editor is available, the editor opens after the PNG is saved;
cancelling leaves that original PNG untouched. An open editor is closed
when the applet is removed from the panel. Escape cancels area selection
and the annotation editor (not an error). Results and errors are written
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
mode ∈ "fullscreen" | "area"
(the applet's "monitor" mode is an area capture of one monitor rectangle)
```

Selection order is by runtime feature detection, never by parsing
`XDG_SESSION_TYPE` alone (an applet runs inside the Cinnamon process and
must not trust environment strings over actual API availability).

### 5.1 Preferred: compositor-native `Cinnamon.Screenshot`

Verified on this machine in Cinnamon 6.6.9's own sources:

- `imports.gi.Cinnamon.Screenshot` object with async methods
  `screenshot_area(...)`, `screenshot_window(...)`, `screenshot(...)`
  writing directly to a filename (used by
  `/usr/share/cinnamon/js/ui/screenshot.js`). Sabauda uses `screenshot` for
  fullscreen and `screenshot_area` for monitor and area captures.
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
- `include_cursor` is wired to the pointer setting. The former window mode
  and its `include_frame` setting were removed in 0.14.2: `screenshot_window`
  did not give a predictable result on a multi-monitor desktop (it captured
  only the primary monitor). Monitor selection calls `screenshot_area` with
  the rectangle from `Main.layoutManager.monitors`, which is deterministic on
  one or more monitors.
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

The window is grouped with the Cinnamon `layout` setting type into tabs:
**Basic settings** (sections Output and Capture), **Annotations** (section
Annotations, now also holding the text font/size settings), **Annotation
panel** (section Annotation panel), **Tools** (per-tool enable switches),
**Shortcuts** (per-tool keybindings, each revealed only when its tool is
enabled) and **About** (custom icon widget `AboutIcon.py` using the shipped
`about.png`, description and version labels). All layout page and section
titles are translated through the xlet gettext domain. Row counts per tab:
Basic settings 12, Annotations 6, Annotation panel 8, Tools 11, Shortcuts
12 (fewer while some tools are disabled, see below) and About 3. The window
therefore fits even 768p laptop screens without relying on the
`xlet-settings` `check_sizing` fallback: that handler runs on `realize`,
and `get_monitor_at_window()` can still return `None` there, which raises
`AttributeError` inside the callback and silently leaves the oversized
window without a scroll bar. When the natural height does exceed the
monitor work area, `check_sizing` resizes the window to 800x600 and enables
the vertical scroll policy.

Every `key-*` binding except `key-select` carries
`"dependency": "tool-<name>"`, so `JSONSettingsRevealer` in
`xlet-settings.py` hides the shortcut row while the corresponding tool is
disabled on the Tools tab. The pointer tool has no `tool-*` switch and is
always enabled, so `key-select` always stays visible. Key names and
defaults are unchanged by this regrouping, so `applet.js` bindings and the
cached per-user settings values carry over (the schema `__md5__` changes,
and `AppletSettings` rebuilds the cached config on the next applet load).

Implemented keys (bound in `applet.js` via `Settings.AppletSettings`):

| Key | Type | Default | Purpose |
|---|---|---|---|
| `save-directory` | entry | `~/Pictures/Screenshots` | output directory, created on demand; the default resolves to the localized XDG Pictures folder + `Screenshots` |
| `filename-pattern` | entry | `Sabauda_%Y-%m-%d_%H-%M-%S` | GLib `DateTime` format; the extension of the selected file format is added if missing |
| `file-format` | custom | `png` | default output format: `png`, `jpeg`, `webp`, `bmp` or `tiff`; used for saved captures and as the initial format of the Save as dialog. `FileFormat.py` shows the formats as radio buttons without a popup menu. `AppletSettings.bind()` rejects the `custom` schema type, so `applet.js` reads it with `getValue("file-format")` and follows `changed::file-format` |
| `save-to-file` | switch | `false` | save captures as files without asking; when off, captures use a temporary file that is deleted afterwards |
| `copy-clipboard` | switch | `true` | copy the PNG to the clipboard via `St.Clipboard` |
| `notify` | switch | `true` | desktop notification on save or error |
| `delay-seconds` | spinbutton | `5` | 0–60 s wait before capture, used only by the clock (delay) buttons in the applet menu; clicking a menu item itself always captures immediately (existing stored values are preserved across the default change) |
| `countdown-color` | colorchooser | `#ff0000` | color of the countdown digits on the applet icon during a delayed capture; the code accepts the chooser's `rgb()/rgba()` form and hex, anything else falls back to `#ff0000` |
| `include-pointer` | switch | `false` | draw mouse pointer |
| `flash` | switch | `false` | flash the captured area after capture |
| `annotate-after-capture` | switch | `true` | open the annotation editor right after a capture |
| `annotation-color` | colorchooser | `#df2b2b` | default annotation colour (colour swatch button); the applet parser accepts both `rgb()/rgba()` values written by the chooser and hexadecimal RGB values |
| `recent-colors` | entry | `""` | last four palette colors as comma separated hex values, managed by the editor |
| `text-font` | entry | `""` | font family for the text tool; empty means the Cinnamon system base font (`org.cinnamon.desktop.interface font-name`), managed by the editor |
| `text-size` | spinbutton | `32` | text size in pixels (6–200), managed by the editor |
| `panel-font` | entry | `""` | font family of the floating annotation panel; empty means the Cinnamon system base font |
| `panel-font-size` | spinbutton | `0` | font size in pixels of the floating annotation panel (0–72); `0` means the Cinnamon system font size |
| `panel-shadow` | switch | `true` | draw a shadow under the floating annotation panel and its popups |
| `panel-shadow-color` | colorchooser | `#000000` | color of the panel shadow |
| `panel-shadow-opacity` | spinbutton | `55` | panel shadow opacity in percent (0–100) |
| `panel-shadow-blur` | spinbutton | `14` | panel shadow blur radius in pixels (0–60) |
| `panel-shadow-offset-x` | spinbutton | `0` | panel shadow horizontal offset in pixels (-40–40) |
| `panel-shadow-offset-y` | spinbutton | `4` | panel shadow vertical offset in pixels (-40–40) |
| `tool-rect`, `tool-ellipse`, `tool-arrow`, `tool-line`, `tool-pen`, `tool-highlight`, `tool-text`, `tool-blur-rect`, `tool-blur-ellipse`, `tool-blur-finger` | switch | `true` | show or hide each tool on the annotation toolbar; the pointer tool is always present and has no switch; disabling `tool-text` also hides the font and size selectors |
| `key-select`, `key-rect`, `key-ellipse`, `key-arrow`, `key-line`, `key-pen`, `key-highlight`, `key-text`, `key-blur-rect`, `key-blur-ellipse`, `key-blur-finger` | keybinding | `<Super><Alt>z`, `<Super><Alt>r/e/a/l/p/h/t/b/o/f` | hotkey for each tool, registered with `Main.keybindingManager.addXletHotKey()`; every default uses `Super+Alt` plus a letter to avoid Cinnamon shortcuts. An old pointer default (`<Super>z`) is migrated to `<Super><Alt>z` on startup. The hotkey switches the tool in an open editor, or opens the editor on the last screenshot with that tool. Disabled tools release their hotkey |
| `about-icon` | custom | `""` | `AboutIcon.py` custom widget that shows `about.png` (192x192 copy of the application icon) above the description |
| `about-description`, `about-version` | label | — | About tab content |

The former `custom-color` setting was removed: the editor now seeds its
custom palette color from `annotation-color`.

## 7. Output and clipboard behaviour

- Default directory: when `save-directory` is empty or equals the schema
default `~/Pictures/Screenshots`, the applet uses
`<XDG Pictures>/Screenshots` (for example `/home/user/Изображения/Screenshots`
on a Russian desktop), created on demand with
`GLib.mkdir_with_parents(dir, 0o755)`. An explicitly configured custom path
is used as written.
- `save-to-file` is off by default. When it is off, the capture goes to a
  temporary PNG in the system temp directory: it is copied to the clipboard
  when `copy-clipboard` is on, the annotation editor edits that temporary
  file, and the temporary file is deleted when the capture flow finishes.
  Nothing is written to `save-directory` in that mode. When `save-to-file`
  is on, the capture is saved to `save-directory` without a prompt as before.
- Output format follows `file-format` (PNG by default; JPEG, WebP, BMP and
  TIFF are also available). The file name is generated from
  `filename-pattern` with local date/time, `/` replaced by `_`, the extension
  of the selected format is appended, and a numeric suffix is added if the
  file already exists. The Cinnamon screenshot service writes PNG, so a
  non-PNG capture goes to a temporary PNG first and is converted with
  `GdkPixbuf.Pixbuf.savev()` before it is saved to the target path.
- Save as: the button before the green Save checkmark on the floating
  toolbar opens a `Gtk.FileChooserDialog` in save mode. The dialog runs in
  a separate `python3` process (`lib/saveDialog.py`, PyGObject Gtk 3.0,
  already shipped with Cinnamon) and reads its configuration (title, button
  labels, folder, name, filters) as JSON on stdin; it prints
  `{"path": ..., "filter": ...}` on stdout when accepted. A GTK window
  inside the Cinnamon process must not be used: even with the modal grab
  released, a real click on an in-process dialog froze the whole Cinnamon
  shell and blocked RestartCinnamon. The editor releases its Cinnamon modal
  grab (`Main.popModal()`) before starting the helper and takes it again on
  a later idle callback after cancel or failure; the helper is awaited with
  `Gio.Subprocess.communicate_utf8_async()`, so Cinnamon stays responsive.
  Cinnamon draws its UI on the compositor stage, which is above every
  client window, including windows of other processes. Therefore the editor
  hides its full-screen overlay (`_group.hide()`) while the dialog is open,
  so the dialog is visible and not covered by the canvas, and shows the
  overlay again when the dialog is cancelled or fails.
  The dialog starts in the configured save directory with a name from
  `filename-pattern` (or the last capture name before the extension), offers
  PNG/JPEG/WebP/BMP/TIFF filters, confirms overwriting and lets the user pick
  any folder and file name. The extension decides the format when it is one
  of the known ones; otherwise the selected filter format is appended. The
  editor renders the image with annotations into that file and closes with a
  saved result; the applet then notifies, copies that file to the clipboard
  when clipboard copy is on and remembers it as the last screenshot. Normal
  Save writes the path's own format, so editing a JPEG capture writes JPEG.
  Closing the editor while the dialog is open terminates the helper.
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
   The monitor picker (`lib/monitorSelector.js`) uses the same modal overlay
   pattern and needs the same manual click/Escape check.
4. HiDPI area scaling with `global.ui_scale` still needs a manual test on
   such a display setup; the current multi-monitor test setup has
   `global.ui_scale = 1`.
5. Whether `Cinnamon.Screenshot` under Muffin-Wayland (6.8) keeps the
   6.6 signature is an upstream unknown; the portal backend (§5.2) is
   the hedge. Re-check `cinnamon/src` changelog when 6.8 is testable.
6. Multi-monitor "all monitors" stitching is not a separate mode: fullscreen
   captures the whole stage (all monitors) and monitor selection captures one
   monitor. Window capture with selection or highlighting is a follow-up,
   not v1 scope.
7. The annotation editor writes PNG/JPEG/WebP/BMP/TIFF (§7). Cropping is
   implemented as a compromise (§10.2): annotations fully inside the crop
   stay, the others are removed; annotations are not clipped or rotated
   yet. Moving and resizing annotations are implemented (§10.2).
8. Visual note from manual scaling tests in 0.10.0: with the fit scale the
   object shadow can look like a grey blur spread under the object ("dust")
   instead of a solid shadow. It is not a blocker; revisit the shadow blur
   rendering in a later version.

## 9. Development workflow

```bash
# from repo root, with upstream scripts cloned alongside (not vendored here)
./validate-spice sabauda@SirafimsBrain        # structural validation
./test-spice    sabauda@SirafimsBrain          # validate + install as devtest-… locally
./test-spice -r                                # remove all devtest- copies
./cinnamon-spices-makepot sabauda@SirafimsBrain  # refresh po/<UUID>.pot
```

Local dev install from the git `dev` checkout uses
`scripts/install-dev.sh`: it symlinks `files/sabauda@SirafimsBrain/` to
`~/.local/share/cinnamon/applets/sabauda@SirafimsBrain/`, compiles each
`po/<lang>.po` with `msgfmt -c` into
`~/.local/share/locale/<lang>/LC_MESSAGES/sabauda@SirafimsBrain.mo`
(the same layout Cinnamon's harvester uses), adds
`panel1:right:12:sabauda@SirafimsBrain:15` to `org.cinnamon
enabled-applets` if missing, and calls `org.Cinnamon.ReloadXlet`. After a
change to files in `lib/` or to `po/`, restart Cinnamon with
`org.Cinnamon.RestartCinnamon true` because Cinnamon caches loaded
imports and gettext catalogs (ReloadXlet alone kept the old module).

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

Release gate before bumping version / tagging (see `AGENTS.md` for the
versioning + `sabauda@<version>` tag rules): `validate-spice` clean,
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

The editor has two view modes. By default the screenshot is scaled to fit
the monitor. The `1:1` button on the toolbar switches to actual size, where
one screenshot pixel is one screen pixel, so text and line thickness look
exactly as in the exported image; the `original-size` switch in Basic
settings → Capture opens the editor in that mode (off by default). The
view mode only changes `_scale` and the canvas placement in
`_applyCanvasLayout()`; annotations stay in screenshot coordinates, so
toggling the view never moves objects relative to the image. After a crop
`_applyCanvasLayout()` recalculates the scale and position for the new
image size and the kept annotations are shifted to the new image origin.

On a multi-monitor setup the editor stays on **one** monitor — the one the
pointer is on, otherwise the primary one (`global.display.get_monitor_geometry()`).
Stretching the canvas over two screens would cut the screenshot in half.

### 10.2 Tools and history

Pointer (the default tool: a click only selects objects on the canvas and
starts dragging or resizing), rectangle, ellipse, arrow, straight line,
freehand line (pen), highlighter (translucent), text, blur rectangle,
blur ellipse, blur brush (freehand blur) and crop. The blur tools clip a blurred
copy of the screenshot (scaled down and back up with bilinear interpolation,
built once per editor session) to the drawn shape; the brush uses a union
of circles along the stroke as clip mask.

The crop tool draws a selection rectangle with the area outside it darkened.
On release (`_applyCrop()`) the image is replaced by the selected part
(`GdkPixbuf.Pixbuf.new_subpixbuf()`). Annotations are not clipped: an
annotation whose painted bounds lie completely inside the crop rectangle
stays and is shifted by the crop origin; every other annotation is removed.
A crop is one undo step: history snapshots store the pixbuf reference and
the image size together with the annotations, so undo and redo restore both
the image and the objects (the blur layer is rebuilt lazily). The crop tool
is controlled by `tool-crop` and `key-crop` in the Tools settings tab.

The toolbar shows a drag grip, a thickness input (1-64 px, default 4)
with large plus and minus buttons, the enabled tool icons, then a separator
and the text block (text tool icon, font selector, size selector), the
last four colors with palette, objects and object shadow buttons, undo/redo
(`Ctrl+Z` / `Ctrl+Y`), clear, delete selected, the `1:1` actual size toggle,
save and cancel. Changing the
thickness applies to the active tool and to the selected object; the mouse
wheel over the canvas changes the thickness of the selected object. For
highlight and blur brush the stored annotation width is the visible stroke
width (6x and 4x the toolbar value). `Escape` closes an open popup, leaves
a focused text field, and otherwise cancels without touching the saved
file. Tool labels are used as translated tooltips/accessible names; the
toolbar itself shows icons, not text buttons.

In the pointer tool the selected arrow and line show two square handles at
their endpoints (drag changes length and direction, not thickness);
rectangles, ellipses and blur rectangles/ellipses show eight resize handles
like a vector editor. Selecting an annotation also copies its logical
width into the toolbar thickness input.

Text objects are entered and edited directly in the object on the canvas:
with the text tool a click creates or edits a text object and opens a
transparent inline `St.Entry` at the object position with the object's font,
size and color; Return commits, Escape cancels, a click elsewhere commits.
With the pointer tool a double-click (or Return on a selected text object)
opens the same inline editor. Empty text objects are removed on commit.
Text annotations store `fontFamily` and `fontSize`; the default family is
the Cinnamon system base font read from `org.cinnamon.desktop.interface`
`font-name`.

Freehand strokes (pen, highlighter) are rendered with `_drawSmoothPolyline()`:
a chain of quadratic curves through the midpoints of the sampled points, so
the stroke stays smooth when the pointer moves fast and the samples are far
apart. Draft points are copied into separate arrays (a shared point array
would be shifted twice on drag and stretch the stroke). `_shiftAnnotation()`
also shifts every point array only once.

The ellipse is built as a polyline instead of `cairo.arc()` under a
scaled context, because scaling a Cairo context also scales the pen width.

### 10.3 Floating icon toolbar

The toolbar is an `St.BoxLayout` floating above the drawing area (added
after the canvas, so it stays visible when dragged over the image). It
uses only Cinnamon's existing libraries: `St` widgets for buttons, entry
and tooltips, `Clutter` for events and `Cairo` (`St.DrawingArea` repaint)
for the vector icons and colour swatches. No extra package, external icon
theme or binary asset is needed.

- Icon buttons: drag grip, thickness entry with plus/minus buttons,
  enabled tools (pointer is always present; the text tool and its font and
  size selectors form a separate block after a vertical separator, with the
  text icon right before the font list), color palette, object list,
  object shadow, undo, redo, clear, delete selected, actual size (`1:1`),
  save and cancel. The crop tool uses the classic crop icon. The `1:1`
  button is a small label button that is highlighted while actual size mode
  is active; toggling commits an active text edit, cancels a draft and ends
  a drag before the canvas is laid out again. The
  icons are drawn by `_drawIcon()` at 20x20 with Cairo; the selected tool
  gets a blue highlight, hover gets a lighter background, and a small
  `St.Label` tooltip shows the localized tool name. Tools disabled in the
  applet settings (`tool-*`) are not added to the toolbar; when `tool-text`
  is off its button and the font and size buttons are all removed.
- The font button opens a panel with a search `St.Entry` and a scrollable,
  alphabetically sorted list of font families from
  `PangoCairo.font_map_get_default().list_families()` (filtered by name).
  The size button opens a list of sizes (8–200 px). The selections apply to
the text object being edited or selected and are persisted to the applet
settings `text-font` and `text-size` through `onTextStyleChanged`.
- The shadow button opens a panel for the selected object (or the default
  for new objects when nothing is selected): shadow on/off, color, X and
  Y offset, blur and opacity. Every annotation stores its own `shadow`
  object, so shadows are fully per object. The canvas shadow is drawn by
  `_drawShadow()`: the exact annotation silhouette (including the arrow
  head) is rendered into a Cairo surface at the original resolution, then
  scaled down in halving steps to about one pixel per blur factor and back
  up in halving steps with a good filter (`_scaleSurface()`). Rendering the
  vector at full resolution first keeps thin strokes continuous; downscaling
  the vector directly dropped them and broke the shadow into marks. With
  blur 0 a single crisp pass is drawn. Blur tools themselves
  have no shadow. Editing one shadow field pushes one undo step per focus
  session, not one per keystroke. The text size list highlights the size
  of the selected text object or the current default.
- The toolbar, popups and tooltip take their font family and size from
  the `panel-font` and `panel-font-size` settings (default: Cinnamon system
  font); when `panel-font-size` is 0 the system font size is used. The
  panel shadow (`panel-shadow*` settings) is applied as CSS `box-shadow`.
- The last four chosen colors are shown as swatches on the toolbar. The
  palette button opens a panel with four rows of 16 swatches: grayscale
  from white to black, the 16 classic web colors, lighter and darker
  half-tone rows of those colors, and a row with HTML and R/G/B entries
  (kept in sync in both directions) plus a custom color preview. Recent
  colors are stored in the applet setting `recent-colors`, so they persist
  between Cinnamon sessions; the custom palette color starts from
  `annotation-color`.
- The object list button opens a panel listing annotations topmost first
  with a type icon, a color dot (drawn with Cairo in the object color), a
  truncated text preview for text objects and a shadow badge when the
  object has a shadow; the delete button is pushed to the right edge of
  each row. Selecting an object switches to the select tool; objects can
  be dragged on the canvas, deleted with Delete/Backspace or the toolbar
  button, recolored with the palette; text objects are edited in place on
  the canvas.
- A drag handle (six dots) and the empty toolbar background start a drag.
  `captured-event` on the overlay tracks motion and release until the
  pointer is released, even over a button, and the position is clamped to
  the monitor edges. The drag state is stored in `_toolbarX/_toolbarY`;
  the canvas scale is not affected by moving the toolbar.
- The toolbar is positioned at the top centre of the monitor under the
  pointer; the canvas reserves a top band for it, but the user can drag
  the toolbar anywhere over the screenshot.
- `_monitorRect()` reads the pointer coordinates from the array returned
  by `global.get_pointer()` (`[x, y, mods]`), which fixes the pointer
  monitor detection on multi-monitor setups.

### 10.4 Saving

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
| Fullscreen / monitor / area capture | `imports.gi.Cinnamon.Screenshot` | done (§5.1) |
| Save PNG, filename pattern, directory | `GLib` | done (§6, §7) |
| Copy to clipboard | `St.Clipboard` | done (§7) |
| Notifications, flash | `imports.ui.main`, `imports.ui.flashspot` | done |
| Area and monitor selection overlays | `St`, `Clutter` | done |
| Annotation editor | `Cairo`, `Pango`, `PangoCairo`, `St`, `GdkPixbuf` | done (§10) |
| Undo/redo (including crop), vector annotations | in-process JS | done (§10) |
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
2. **Annotation refinement** — move / resize, thickness and font-size
   controls, per-annotation selection, crop and an actual size view are
   implemented; rotation and clipping annotations at crop edges remain open.
3. **Output formats** — JPEG / WebP through `GdkPixbuf.savev` (no extra
   package). GIF can be written with the already-present Python Pillow on
   supported Mint/LMDE systems, but requires a Python integration path;
   ImageMagick is the optional `.deb` alternative (§11.2).
4. **Capture options** — timer with a visible countdown on the applet icon
   (done in 0.12.2), custom delay, multi-monitor "all screens" stitching.
5. **Wayland fallback** — `org.freedesktop.portal.Screenshot` over
   `Gio.DBusProxy` in GJS (no `python-dbus` needed) for Cinnamon 6.8.
6. **Window capture** — removed from the UI in 0.14.2 and replaced by the
   working monitor selection. Window list and highlighting may return later
   (needs `gir1.2-wnck-3.0`, blocked gracefully until installed).
7. **Share / upload** — deliberately last: it introduces a network
   dependency and a privacy question that this project has not answered.

### 11.4 Verification record for the annotation editor (2026-12-16)

Tested in the live session (Cinnamon 6.6.9, X11, two monitors):

- `lib/capabilities.js` probe reports `annotation-editor: available`,
  `wnck-typelib: available` (Wnck is present here),
  `gif-export: disabled` (not implemented; GdkPixbuf cannot write GIF),
  `gnome-screenshot-binary: available`.
- Applet loads, menu showed `Full screen | Window | Select area | Annotate
  the last screenshot` (window mode was replaced by monitor selection in
  0.14.2; see §13.9).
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

### 11.5 Verification record (2026-12-17, 0.5.0)

Tested in the live session (Cinnamon 6.6.9, X11, two monitors):

- `node --check` passes for all JS files; `python3 -m json.tool` passes for
  `metadata.json` and `settings-schema.json`; `bash -n scripts/install-dev.sh`
  passes; upstream `./validate-spice sabauda@SirafimsBrain` reports
  "No errors found. Everything looks good."
- `msgfmt -c` passes for `ru.po`, `de.po` and `zh_TW.po`; Python gettext
  lookup confirms Russian (`Во весь экран`), German (`Ganzer Bildschirm`)
  and Traditional Chinese (`全螢幕`); the English msgid remains the fallback
  when no catalog matches (en_US).
- Dev install compiled all three catalogs to `~/.local/share/locale` and
  Cinnamon was restarted. The live Russian session shows the translated
  menu string `Во весь экран` and `_defaultSaveDirectory()` returns
  `/home/sirafim/Изображения/Screenshots`.
- Editor opened on a test PNG; the floating toolbar measured 687x40 stage
  units, was centered at x=3177 on the second monitor, and was inspected in
  a screenshot (icon buttons, colour circles, grip, save/cancel icons, no
  text buttons or hint overflow). Toolbar drag handlers started at
  `(3210, 252)` in the earlier run and clamped the move to `(2560, 644)`; a
  final open/close check left no errors in the log.
- Synthetic press/motion/release through the real handlers created all
  seven annotation types (`rect`, `ellipse`, `arrow`, `line`, `pen`,
  `highlight`, `text`), and `_export()` wrote a valid 1024x640 annotated PNG.
- Toolbar drag handlers started at `(3210, 252)`, moved by `(-800, +400)`
  to `(2560, 644)` (clamped to the monitor edge), returned
  `dragging=false` after release, and updated the toolbar position.
- Not verified manually: real mouse drag of the grip, real mouse hover
  tooltips, the settings window rendered with de/zh_TW locales, and
  interactive click-drag/Escape in area selection. These need a user test
  in Cinnamon.

## 12. Localization

Cinnamon's translation tooling is used unchanged:

- Runtime and settings strings use the gettext domain equal to the UUID
  (`sabauda@SirafimsBrain`). `applet.js` calls
  `Gettext.bindtextdomain(uuid, ~/.local/share/locale)` and passes `_` to
  every `lib/` module (`setGettext`). `settings-schema.json` strings are
  extracted by `cinnamon-spices-makepot` from `description`, `tooltip` and
  `units`.
- Source and fallback language is English (`en_US`); the English text is
  the gettext `msgid`, so a user locale without a catalog gets English
  automatically. Supported catalogs: Russian (`po/ru.po`), German
  (`po/de.po`) and Traditional Chinese (`po/zh_TW.po`).
- Only `po/sabauda@SirafimsBrain.pot` and `po/*.po` are committed. Cinnamon's
  harvester compiles each `.po` to
  `~/.local/share/locale/<lang>/LC_MESSAGES/sabauda@SirafimsBrain.mo`;
  `scripts/install-dev.sh` does the same with `msgfmt -c` for local dev
  testing. `.mo` files are never committed. Restart Cinnamon after changing
  `po/` or `~/.local/share/locale` so the new catalog is loaded.
- Linux Mint rules followed: no hard-coded visible English strings in JS,
  no concatenated translated pieces (`_("Annotation unavailable: %s").format(reason)`),
  placeholders `%s`/`%d` preserved in translations, and settings keys/
  metadata remain ASCII.

## 13. Critical review findings (0.5.0)

A forward review (entry point → modules → editor/export) and a reverse
review (export/widgets → event handlers → settings) found and fixed:

1. `annotationEditor._monitorRect()` called `pointer.split(",")` on
   `global.get_pointer()`, which is an array; this threw on every editor
   open and always fell back to the primary monitor. Fixed to index
   `pointer[0]`/`pointer[1]`.
2. The annotation toolbar was a full-width fixed two-row bar with text
   buttons, not movable and not icon-based. Replaced with the floating
   icon toolbar described in §10.3, with a drag handle and tooltips.
3. The editor had no cleanup path when the applet was removed from the
   panel; `AnnotationEditor.close()` and an applet `_editor` reference were
   added so an open modal overlay is closed on removal.
4. `Annotation unavailable` and the Cairo/Pango load error concatenated
   translated fragments; both now use one localized format template.
5. Default output created a literal `~/Pictures/Screenshots` even on
   localized desktops; the default now resolves the XDG Pictures folder
   (`~/Изображения/Screenshots` here), while custom paths are unchanged.
6. `new Cinnamon.Screenshot()` was constructed outside the `try` block in
   `capture.js`; moved inside so constructor failures reject with a
   `CaptureError`. Area selection now grabs key focus on open so Escape is
   delivered to the overlay.
7. Translation catalogs were missing entirely; English source + ru/de/zh_TW
   catalogs and dev install compilation were added.

### 13.6 Changes in 0.9.1 (critical review and fixes)

A critical review of the `dev` code against `__doc.md` and the Obsidian
architecture notes found and fixed:

- Object shadows rendered with four wider-stroke Cairo passes showed
  visible bands/gradients, and the arrow shadow head used a different
  head size than the arrow itself, so it broke away from the shaft. The
  shadow now renders the exact silhouette at the original resolution and
  scales it down and back up in halving steps with a good filter, so the
  shadow follows the outline smoothly; the arrow head shares `_arrowHeadSize()`
  and `_arrowWingPoints()` with the arrow itself. Annotation bounds and hit
  testing include the arrow head.
- The object list now shows a shadow badge on objects with a shadow and
  pushes the delete button to the right edge of each row. The list is
  refreshed when the shadow switch changes.
- Editing a shadow field pushed an undo snapshot on every keystroke; it
  now pushes one snapshot per focus session. The shadow panel stays in
  sync after delete, clear, text edit and undo/redo.
- The text size popup now updates its selected row when the size changes
  or when a text object is selected.
- The editor no longer throws when `close()` is called before `open()`;
  the tooltip positioning fallback sets its missing size; `Escape` in a
  focused entry leaves the entry instead of closing the editor; motion
  during a draft no longer calls `_updateDraft()` twice; clearing an
  existing text object to empty is now undoable.
- Capture flow: area selection runs before the output path is created, so
  cancelling it no longer creates the save directory or a temporary file;
  the temporary file is recorded before the capture starts, so a failed
  capture still cleans it up. Clipboard copy and error formatting are
  single helpers.
- Colour parsing and conversions are shared by the applet and the editor
  in `lib/colors.js` instead of three separate implementations; the
  editor draft factory uses `_widthFactor()` instead of repeated factors.
- About version strings updated to `Version 0.9.1` in the template and all
  catalogs; the root README no longer calls Sabauda a non-functional
  scaffold.
- Verified (2026-12-18): `node --check` for `applet.js` and all `lib/*.js`,
  JSON validation of `metadata.json` and `settings-schema.json`, `msgfmt -c`
  for all catalogs and the template. Cinnamon was restarted and a synthetic
  editor session created rectangle, ellipse, arrow, pen, text and line objects
  with shadows; the exported PNG was inspected and shows continuous smooth
  shadows that follow each outline, with the arrow shadow aligned to the
  head and no banding or broken marks. Object list
  rows had the expected child counts with shadow badges and the delete
  button ended 4 px from the row right edge; the size list selection synced;
  closing an unopened editor did not throw; no new Sabauda errors appeared
  in `~/.xsession-errors`. Manual visual check in Cinnamon is still
  recommended for the new badge and shadow style.

### 13.10 Changes in 0.11.2

- Fixed the frozen settings window after using the `file-format` dropdown.
  A stuck `xlet-settings` process kept a hidden `GtkTreeMenu` (the
  `GtkComboBox` popup) as `gtk_grab_get_current()`, so all mouse and
  keyboard events inside the window went to the hidden menu. The settings
  window now uses a custom widget (`FileFormat.py`) with a row of
  `Gtk.RadioButton` items, so there is no popup menu and no popup grab to
  leak. The option buttons use short labels (`PNG`,
  `JPEG`, `WebP`, `BMP`, `TIFF`) so the row fits on one line; the setting
  key, values and default are unchanged and existing user values are kept.
  `applet.js` reads the custom key with `getValue()` and follows
  `changed::file-format` because `AppletSettings.bind()` rejects the
  `custom` schema type. Version label and catalog headers updated to
  0.11.2.

### 13.9 Changes in 0.11.1

- Fixed the Save as dialog that froze Cinnamon: the file chooser now runs in
  a separate `python3` + PyGObject Gtk 3.0 process (`lib/saveDialog.py`),
  configured as JSON on stdin and returning `{"path", "filter"}` on stdout.
  The editor releases its Cinnamon modal grab while the dialog is open and
  takes it again after cancel or failure.
- The editor hides its full-screen overlay while the dialog is open, because
  the Cinnamon stage is above every client window; the dialog is now visible
  instead of opening under the canvas, and the overlay returns on cancel.
- Save as keeps the configured folder/format behaviour, and the saved file
  is copied to the clipboard by the applet when clipboard copy is on.
  Verified manually in Cinnamon 6.6.9/X11; version label and catalog headers
  updated to 0.11.1.

### 13.8 Changes in 0.11.0

- Settings window height fix: the old Tools tab held 26 keys (tool switches,
  keybindings and the text settings), and because the `SettingsStack` window
  takes the height of its tallest tab, every tab opened taller than small
  laptop screens, with the upstream `check_sizing` scroll fallback failing
  silently when `get_monitor_at_window()` returns `None` on `realize`.
- The `layout1` grouping in `settings-schema.json` now has six pages: Basic
  settings (Output, Capture), Annotations (section Annotations, now also
  holding `text-font`, `text-size` and `line-width`), Annotation panel
  (section Annotation panel, moved out of the Annotations page), Tools
  (only the 11 `tool-*` switches), Shortcuts (only the 12 `key-*` bindings)
  and About. The longest tab now has 12 rows.
- Every `key-*` binding except `key-select` gained
  `"dependency": "tool-<name>"`, so its row is hidden while the tool is
  disabled. Key names and defaults are unchanged; `applet.js` needed no
  change and existing per-user values are preserved across the schema
  `__md5__` rebuild.
- New `Shortcuts` page/section title translated in Russian, German and
  Traditional Chinese in the template and all three catalogs; the About tab
  version label and `Project-Id-Version` headers updated to 0.11.0.
- Verified (2026-12-19): JSON validation of `settings-schema.json` and
  `metadata.json`; a consistency check that every layout key exists exactly
  once, with no duplicates, missing or orphan keys, and that every
  `dependency` names an existing `tool-*` switch; `msgfmt -c` for all
  catalogs; `node --check` for `applet.js` and `lib/*.js`. The dev copy was
  reinstalled with `scripts/install-dev.sh` (symlink into
  `~/.local/share/cinnamon/applets/`, translations recompiled, applet
  reloaded). Manual visual check still needed: open the settings window
  from the panel applet, confirm the six tabs fit the screen on this
  display, switch between tabs, and toggle a tool on the Tools tab to see
  its shortcut row appear/disappear on the Shortcuts tab.

### 13.7 Changes in 0.10.0

- New Save as button on the floating annotation toolbar, placed before the
  green Save checkmark. It opens a file dialog to choose the folder, file
  name and image format (PNG, JPEG, WebP, BMP, TIFF) and saves the annotated
  image there. Normal Save and Save as now write the format of the target
  extension (PNG uses Cairo directly, other formats use
  `GdkPixbuf.Pixbuf.savev()`).
- New `file-format` combobox in Basic settings → Output (default `png`):
  default format for saved screenshots and the initial format of the Save as
  dialog. Captures in other formats are converted from the PNG made by the
  Cinnamon screenshot service with GdkPixbuf.
- The Annotation panel settings section moved from Basic settings to the
  Annotations tab, so the Basic settings page fits laptop screens without
  vertical scrolling. All new strings are translated in Russian, German and
  Traditional Chinese.
- New crop tool (`tool-crop`, `key-crop`, default `Alt+Super+C`). A drag
  selects the kept rectangle and the area outside it is darkened. On
  release the image becomes the selected part. As a deliberate compromise
  annotations are not clipped: objects whose painted bounds are fully inside
  the rectangle stay and are shifted by the crop origin, all other objects
  are removed. The crop is undoable; history snapshots now hold the image
  size and pixbuf reference along with the annotations, so undo/redo restore
  both image and objects and the canvas is laid out again.
- New actual size view: a `1:1` toggle button on the toolbar displays the
  screenshot at one screenshot pixel per screen pixel, and the new
  `original-size` switch in Basic settings → Capture (off by default) opens
  the editor in that mode. The default fit view is unchanged. Annotations
  stay in screenshot pixels, so switching the view does not move them; the
  canvas scale and position are recalculated in `_applyCanvasLayout()`, and
  `_eventToImage()` uses the same scale and origin for pointer input.
- Translations updated for the new strings in the template and all three
  catalogs; the missing tooltip of the `line-width` setting and the empty
  German/Chinese `Line width` entries were filled as well. Version 0.10.0.
- Verified (2026-12-19): `node --check` for `applet.js` and
  `lib/annotationEditor.js`, JSON validation of `metadata.json` and
  `settings-schema.json`, `msgfmt -c` for all catalogs. Cinnamon restarted
  with the updated dev copy and synthetic tests ran through the real
  handlers: fit view (scale 3.573, canvas 1429x1072) and actual size view
  (scale 1, canvas 400x300) both map pointer coordinates `(100,60)` to
  image `(100,60)`; dragging a rectangle moved it by exactly the pointer
  delta in both views; toggling actual size and back restored the original
  scale and canvas position. A crop from `(50,40)` to `(250,200)` produced a
  200x160 PNG whose corner pixels and grid match the source crop; the
  inside rectangle and ellipse stayed shifted by `(-50,-40)`, the outside
  rectangle and the crossing line were removed; undo restored the 400x300
  image with all 5 objects and redo re-applied the crop. A crop in fit view
  also aligned its output to the rounded image coordinates. The exported
  full image kept all annotation pixels at their original positions. No
  new Sabauda errors appeared in `~/.xsession-errors`. Manual visual check
  of the crop overlay, the `1:1` button and the Original size switch in
  Cinnamon is still needed.

### 13.5 Changes in 0.9.0

- Pointer tool default shortcut changed from `Super+Z` to `Alt+Super+Z`;
  an existing old default value is migrated on startup while custom
  bindings are kept.
- The text tool icon now sits directly before the font selector, after a
  vertical block separator; the text block is placed after the other tools.
- New Annotation panel section in Basic settings: panel font family and
  size (defaults from the Cinnamon system font) and a configurable panel
  shadow (enabled, color, opacity, blur, X/Y offset).
- Per-object shadows for drawn annotations (rectangle, ellipse, arrow,
  line, pen, highlight, text): enabled, color, X/Y offset, blur and
  opacity, edited from a new shadow toolbar button and stored per object.
- All new UI and settings strings are translated in Russian, German and
  Traditional Chinese; previously empty German and Chinese entries were
  also filled, so all catalogs have complete translations.
- The Tools tab stays usable on small screens through the settings window
  vertical scroll that `xlet-settings` enables when its natural height is
  larger than the work area.
- Verified: `node --check` for `applet.js` and `lib/annotationEditor.js`,
  JSON validation of `settings-schema.json`, `msgfmt -c` for all catalogs
  and the template, and a check that every source/settings string exists in
  the template and that de/zh_TW/ru have no empty translations. Manual
  visual check in Cinnamon is still needed.

### 13.4 Changes in 0.8.0

- Fixed freehand objects stretching on drag: the draft start point was the
  same array as the second point when the first motion was below the
  threshold, so shifting a stroke shifted that point twice. Draft points are
  now separate arrays and `_shiftAnnotation()` skips duplicate arrays.
- Freehand lines (pen, highlighter) are rendered as smooth curves through
  point midpoints instead of straight segments, so fast drawing is no longer
  jagged.
- Object list shows the object color as a colored dot instead of a hex
  string.
- Text tool: text is entered and edited in place on the canvas (inline
  transparent `St.Entry` at the object position; Return commits, Escape
  cancels, click elsewhere commits; double-click or Return on a selected
  text object with the pointer tool). The floating text entry was removed.
- Text tool has a searchable, alphabetically sorted font list and a font
  size list next to the text button. The default font is the Cinnamon system
  base font; font family and size persist in the applet settings
  (`text-font`, `text-size`).
- Tools settings tab: per-tool enable switches (all on by default; pointer
  cannot be disabled), per-tool editable keybindings, and the pointer
  default `Super+Z`. Disabling the text tool also removes the font and size
  selectors from the toolbar. Hotkeys are registered as xlet hotkeys through
  `Main.keybindingManager.addXletHotKey()` and switch the tool in an open
  editor (or open the editor on the last screenshot with that tool).
- About tab shows the application icon (`about.png`, scaled from
  `sabauda.png`) above the description through the `AboutIcon.py` custom
  settings widget.
- Verified: `node --check`, JSON validation, `py_compile` for `AboutIcon.py`,
  `msgfmt -c` for all catalogs and the template, Cinnamon restart, live
  synthetic event test via `org.Cinnamon.Eval` (default font `Roboto`, font
  and size buttons present, old text entry gone, pen draft points separate,
  drag moves all points by the same delta `[60,0]`, inline text entry created
  and committed, font/size changes applied and persisted, 278 font families,
  object list rows, text tool disabled removes text/font/size buttons), all
  11 xlet hotkeys registered, settings window starts without errors, no
  Sabauda errors in `~/.xsession-errors`. Manual visual check of the inline
  text entry, font/size popups, smooth strokes and the settings tabs in
  Cinnamon is still needed.

### 13.3 Changes in 0.7.1

- Fixed freehand tools (pen, highlighter, blur brush) stretching the stroke
  when the pointer leaves the drawing area while the button is held. The
  draft motion and release are now handled in the captured phase on the
  editor group, so the stroke follows the pointer over the toolbar and the
  margins and always ends on button release.

### 13.2 Changes in 0.7.0

- Settings window uses tabs via the schema `layout`: Basic settings
  (Output, Capture), Annotations, Tools (placeholder) and About
  (description and version).
- Added `save-to-file` (off by default): when off, captures use a temporary
  file that is removed after the clipboard copy/annotation, so nothing is
  written to the save directory. `copy-clipboard` stays on by default.
- `annotation-color` is now a `colorchooser` (native swatch button); the
  applet parses `rgb()/rgba()` and hex values. Removed the redundant
  `custom-color` setting; recent colors remain in `recent-colors`.
- Floating toolbar: thickness numeric input (1-64 px, default 4) directly
  after the drag grip, followed by large plus/minus buttons.
- Added blur tools: rectangle, ellipse and freehand brush.
- Pointer tool is the default and only selects objects; placing text clears
  the entry field. Arrow/line endpoints drag through two square handles;
  rectangle, ellipse and blur areas resize through eight handles; the mouse
  wheel changes the thickness of the selected object; changing thickness
  in the toolbar also updates the selected object.
- Verified in the live session (`node --check`, JSON validation,
  `msgfmt -c` for all catalogs, Cinnamon restart, editor open, toolbar
  width entry default 4, plus/minus steps, clamping to 1 and 64, blur pixbuf
  build, blur export written, arrow 2 handles with endpoint drag, rectangle
  8 handles with corner resize, selected width change with undo, object
  list rows, settings window starts without errors, no Sabauda errors in
  `~/.xsession-errors`). Manual visual check of the tabs, blur result and
  pointer dragging in Cinnamon is still needed.

### 13.1 Changes in 0.6.0

- Added the recent-four-color strip, the pentagonal color palette popup
  (grayscale, 16 classic web colors, lighter/darker rows, HTML/RGB custom
  fields with two-way conversion) and persistence through the applet
  settings `recent-colors` and `custom-color`.
- Added annotation hit testing, selection with a dashed outline, dragging
  with the select tool, deletion, recoloring and text editing; added the
  object list popup with type icons, color/text preview and per-item delete.
- All of this uses only Cairo, Pango, Clutter and St already shipped with
  Cinnamon: no third-party library is needed.
- Verified in the live session (`node --check`, JSON validation, `msgfmt -c`,
  Cinnamon restart, editor open, palette rows 16/16/16/16 + 6 custom
  controls, recent color order, HTML↔RGB sync, drawing, selection, drag
  move, recoloring, text edit, object list labels, deletion, popup toggles,
  settings binding and no Sabauda errors in `~/.xsession-errors`). The
  palette and list popup visuals still need a manual look in Cinnamon.

### 13.7 Changes in 0.12.2 (countdown digits on the applet icon)

- The pre-capture delay is now visible: while `_capture` waits, a
  non-reactive `St.Label` layered over the applet icon (fixed-layout stack
  inside `_applet_icon_box`, the same pattern as the Gemmifera badges)
  shows the remaining seconds as large bold red digits. The font size
  starts near the icon height and shrinks until the digits (two for delays
  of 10 s and more) fit the icon box; color and size are hardcoded
  constants (`COUNTDOWN_COLOR` etc. in `applet.js`) — settings for them
  may follow later. Digits are language-neutral, so no gettext changes.
- `_waitForDelay()` was rewritten from a single deadline timer to a 1 s
  tick (`GLib.timeout_add` + `SOURCE_CONTINUE`) that updates the label;
  on zero it hides the label *before* resolving, so the digits never land
  in a fullscreen capture that includes the panel. Total wait is unchanged.
- Cancellation is now settled properly: `_cancelDelay()` (called from
  `on_applet_removed_from_panel`) removes the timer, hides the label and
  rejects the wait promise with a cancelled `CaptureError`, so `_capture`
  unwinds through its catch/finally instead of hanging forever on a
  removed GLib source. `_capture`'s `finally` also hides the label
  (idempotent) for error paths.
- Delay now applies only on demand: the three capture rows are
  `PopupBaseMenuItem`s with a right-hand clock button (bundled
  `icons/sabauda-delay-symbolic.svg`, `stylesheet.css` action-button
  styles, lazy localized tooltip — the Gemmifera action-button pattern).
  `_onCaptureItem(mode, withDelay)` / `_capture(mode, withDelay)` thread
  the flag; a plain row click always captures immediately, the clock
  button waits `delay-seconds` (countdown digits above). For area mode
  the wait comes first, then the selector opens. The schema default of
  `delay-seconds` is now 5 s (fresh installs / reset-to-defaults only;
  stored per-user values are preserved, no migration).
- Verified 2026-12-28 on Cinnamon 6.6.9/X11: `node --check`, JSON
  validation and `msgfmt -c` clean; upstream `validate-spice` (fetched
  unvendored, run from the repo root) reports "No errors found";
  `scripts/install-dev.sh` installed the symlink dev copy, recompiled all
  translations and `ReloadXlet` loaded the applet with no JS errors.
  Driving the real handlers through `org.Cinnamon.Eval`
  (`_onCaptureItem("fullscreen")` with the instance delay set to 5 s) showed
  the label sequence 5→4→3→2→1 (hidden at 0, `_capturing` held throughout),
  the capture completed and the annotation editor opened/closed cleanly;
  a panel-area `org.Cinnamon.ScreenshotArea` crop during the wait shows
  the red digit(s) centered on the icon, including a two-digit "12" that
  fits the 24 px icon box. Reloading the applet mid-countdown logged
  `Sabauda: capture cancelled`, produced no screenshot and left the new
  instance clean. Digit color/size settings are a later step. The clock
  column was verified the same day with real X11 clicks (XTest) on the
  opened menu: a panel crop shows the clock icons on the three capture
  rows (none on "Annotate the last screenshot"); clicking a clock button
  started the countdown and captured ~5 s later with no immediate
  duplicate, while clicking the row label captured at once with no
  "waiting" log line and no countdown digits.

### 13.8 Changes in 0.13.2 (countdown digit color setting, menu race guard)

- New `countdown-color` setting (Basic settings → Capture, colorchooser,
  default `#ff0000`) bound to `this.countdownColor` and used by
  `_showCountdown` instead of the hardcoded constant, which remains as
  the fallback for values that are neither `#rrggbb` nor `rgb()/rgba()`.
  The style is recomputed on every countdown tick, so changing the color
  applies even to a countdown already running.
- Menu race guard, ported from Gemmifera: the capture menu and the applet
  context menu share the source actor and `PopupMenuManager`, whose
  enter-event/key-focus-in handlers can hover-switch between them while
  one holds the modal grab (upstream linuxmint/cinnamon#14306). The
  constructor now disconnects those two handlers on this applet's own
  manager and adds mutual exclusion: opening either menu closes the
  other. Removable once upstream ignores enter events from a menu
  sharing the active menu's source actor.
- The `.pot` version strings were left at 0.11.2 by the 0.12.2 commit
  (a rolled-back template regeneration); they now match 0.13.2 like the
  `.po` files.
- Verified 2026-12-28 on Cinnamon 6.6.9/X11: `node --check`, JSON and
  `msgfmt -c` clean, upstream `validate-spice` clean, dev install +
  `ReloadXlet` loaded with no Sabauda errors (the bound
  `countdownColor` reads the `#ff0000` default). Setting the bound
  property to `#00e000` and showing the countdown produced green digit
  pixels in a panel crop (28 green-dominant, 0 red) and was restored to
  `#ff0000` afterwards. Opening the capture menu and the context menu
  alternately through `org.Cinnamon.Eval` left exactly one of them open
  each time, in both directions.

### 13.9 Changes in 0.14.2 (monitor selection replaces window mode, review fixes)

- Window mode removed. On the two-monitor test desktop (2560x1440 at 0,0 and
  1920x1200 at 2560,240, `global.ui_scale = 1`, primary monitor index 1),
  `Cinnamon.Screenshot.screenshot_window` produced a capture of the primary
  monitor instead of a separate window, so there was no reliable window
  selection path in `Cinnamon.Screenshot` for a multi-monitor layout.
- New `Select monitor` menu row (replacing `Window`) and
  `lib/monitorSelector.js`: a modal stage overlay that draws every monitor
  from `Main.layoutManager.monitors`, highlights the monitor under the
  pointer (falling back to the primary monitor), and captures the clicked
  monitor (left click or Enter). Escape or a non-left click cancels. With a
  single monitor the rectangle is returned without an overlay. The applet
  sends the chosen rectangle to the existing backend area mode
  (`Cinnamon.Screenshot.screenshot_area`), so monitor geometry stays under
  applet control.
- Removed the obsolete `include-frame` setting, its binding and the
  `screenshot_window` branch in `lib/capture.js`. Updated `metadata.json`,
  `settings-schema.json` (about description and version 0.14.2), the root
  README and all catalogs.
- Review fixes: `_copyToClipboard` now converts a non-PNG screenshot to a
  temporary PNG before copying, because the clipboard advertises
  `image/png`; the temporary file is removed afterwards. `_onCaptureItem`
  ignores a second activation while the 200 ms menu-close timeout is pending
  and the timeout is removed when the applet leaves the panel. The Save as
  filter labels `PNG (*.png)`, `JPEG (*.jpg)`, `WebP (*.webp)`,
  `BMP (*.bmp)` and `TIFF (*.tiff)` were already passed through `_()` but
  were missing from the template and all catalogs; they were added.
- Verified 2026-12-29 on Cinnamon 6.6.9/X11: `node --check` for `applet.js`
  and `lib/*.js`, `python3 -m json.tool` for `metadata.json` and
  `settings-schema.json`, `msgfmt -c` for `de.po`, `ru.po` and `zh_TW.po`;
  xgettext message ids in the JS files match the `.pot` (no missing
  strings). `scripts/install-dev.sh` recompiled translations and
  `ReloadXlet` logged `Settings successfully upgraded` and `Loaded applet
  sabauda@SirafimsBrain` with no Sabauda errors. A non-visual
  `org.Cinnamon.Eval` check built the monitor selector for the live two
  monitors (`entries = 2`, label `Monitor 1 (2560×1440)`), switched the
  highlight and destroyed it cleanly. `org.Cinnamon.ScreenshotArea` with
  the two monitor rectangles wrote files of exactly 2560x1440 and
  1920x1200. Interactive mouse click/Escape testing of the monitor overlay
  in Cinnamon is still left for the manual review; the upstream
  `validate-spice` script is not present in this checkout.

Remaining known issues are listed in §8: portal/CLI capture fallbacks are
still planned, and real pointer interaction on HiDPI/multi-monitor
configurations still needs a manual Cinnamon test.

## 14. References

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
