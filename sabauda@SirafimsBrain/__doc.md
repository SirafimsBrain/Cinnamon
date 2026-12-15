# Sabauda — technical documentation

> Status: **scaffold only.** Directory structure, metadata and a non-functional
> `applet.js` stub exist so the spice passes upstream `validate-spice`.
> No capture functionality is implemented yet. This document records the
> intended architecture, interfaces and compatibility contract so the
> implementation does not have to be re-decided later.

Project documentation (not shipped to users): this file lives in the spice
root (`sabauda@SirafimsBrain/__doc.md`), **outside** `files/`, exactly like
`README.md`, `info.json` and `screenshot.png`.

## 1. What Sabauda is

Sabauda is a Cinnamon **panel applet** for taking desktop screenshots:
full screen, active window, selected area, and delayed capture, with the
result saved to disk and/or copied to the clipboard. Why a separate applet
when Cinnamon ships screenshot shortcuts? The panel entry point, configurable
defaults (output directory, file name pattern, delay, formats, notification)
and a single place to extend (annotation is a possible later feature, not a
v1 goal) are the product. A capture *engine* is deliberately not reinvented —
see §5.

Reference spices consulted for structure/metadata only (no code copied):
`mint-screenshot@khumnath` (applet) and `cinnamon-screenshot@hilyxx`
(extension). Their file layouts informed the module split in §4.

## 2. Identity

| Item | Value |
|---|---|
| UUID (directory names everywhere) | `sabauda@SirafimsBrain` |
| Display name (`metadata.json:name`) | `Sabauda` |
| Author (`info.json:author`, GitHub user) | `SirafimsBrain` |
| Version (`metadata.json:version`) | `0.1.0` (bump rules: see repo `AGENTS.md`) |
| License | GPLv3 (repo root `LICENSE`) |
| Repository | https://github.com/SirafimsBrain/Cinnamon |

## 3. Requirements

### 3.1 Baseline (development and primary test target)

Verified on the development machine (2026-12-15):

| Component | Observed |
|---|---|
| Distribution | LMDE 7 "gigi" (Debian 13 "trixie"), `ID_LIKE=debian` |
| Desktop | Cinnamon **6.6.9**, session `x11` / `cinnamon` |
| Window manager | Muffin `6.6.3+gigi` (`gir1.2-meta-muffin`) |
| JS runtime | `cjs 128.0` (SpiderMonkey 128; there is no standalone `gjs` binary) |
| `gnome-screenshot` | `41.0+mint2+gigi` |
| `xdg-desktop-portal` | `1.20.3+ds-1` with `xapp` 1.1.3 and `gtk` 1.15.3 backends; `org.freedesktop.portal.Screenshot` reports `version 2` |
| `grim` | 1.4.0 (present, but wlroots-only — see §5.4) |
| `flameshot` | present on this machine, **not** a hard dependency |
| Python3 + Pillow | build-time only (image generation/validation), not a runtime dependency of the applet |

JavaScript syntax must stay within what Cinnamon 6.6's `cjs` supports
(ES2020-class features are safe; no top-level `await`, no Node APIs).

### 3.2 Forward target: Cinnamon 6.8 + Wayland

- Linux Mint's official blog (Monthly News, June 2026,
  https://blog.linuxmint.com?p=5046): in the next Cinnamon (6.8, expected
  with Linux Mint 23) Wayland support "will no longer be considered
  experimental"; X11 remains fully supported.
- Consequences for Sabauda:
  - `metadata.json` declares `"cinnamon-version": ["6.6", "6.8"]`.
  - No X11-only API or external X11 tool may be used without a
    session-independent preferred path and a detected fallback (§5).
  - Upstream reports around the 6.7/6.8 cycle describe a first-party
    `cinnamon-screenshot` utility replacing `gnome-screenshot`, exposed
    over the XDG portal on Wayland. **Treat this as unverified until
    checked against a real 6.8 system** — the backend abstraction (§5.2)
    exists precisely so this can be adopted by adding one backend, not by
    rewriting the applet.
- Cinnamon 6.8 testing is a release gate (§9), not an assumption: do not
  claim Wayland support in `README.md` until tested on a 6.8 Wayland
  session.

## 4. Intended architecture

```text
sabauda@SirafimsBrain/
├── README.md                       # user-facing (English)
├── __doc.md                        # this file (project-internal)
├── info.json                       # {"author": "SirafimsBrain"}
├── screenshot.png                  # PLACEHOLDER — replace with a real screenshot before publishing
└── files/
    └── sabauda@SirafimsBrain/
        ├── applet.js               # entry point + panel UI (only this runs at load)
        ├── metadata.json
        ├── icon.png                # PLACEHOLDER, square; replace with final artwork
        ├── settings-schema.json
        ├── lib/                    # PLANNED, not yet created (empty dirs are not shipped)
        │   ├── capture.js          # PLANNED: backend selection + CaptureBackend interface
        │   ├── captureCinnamon.js  # PLANNED: compositor-native backend (§5.1, preferred)
        │   ├── capturePortal.js    # PLANNED: xdg-desktop-portal backend (§5.3)
        │   ├── captureCli.js       # PLANNED: gnome-screenshot CLI fallback, X11 only (§5.3)
        │   ├── output.js           # PLANNED: filename pattern, save, clipboard, notification
        │   └── settings.js         # PLANNED: typed accessors over settings-schema keys
        └── po/                     # PLANNED (not yet created): translations; generate <UUID>.pot via cinnamon-spices-makepot
```

Module loading inside Cinnamon: sibling modules are loaded the standard
xlet way (verify the exact import form against a 6.6 system applet when
`lib/` is first populated, e.g. `imports.ui.applet` style with the applet's
own directory on the search path provided by Cinnamon's xlet loader).
The exact mechanism must be confirmed empirically — do not invent a Node
`require()`-style loader.

Entry-point contract (applet.js):

```js
function main(metadata, orientation, panel_height, instance_id) {
    return new SabaudaApplet(metadata, orientation, panel_height, instance_id);
}
```

Current `applet.js` is a stub: icon + tooltip + context menu with
"not implemented yet" placeholders. It proves loadability only.

## 5. Capture backends (the core design decision)

All capture goes through one internal interface so session differences
stay in one place:

```text
CaptureBackend.detect()        -> bool   (usable in this session?)
CaptureBackend.capture(mode)   -> Promise<{ path: string }>  (or throws CaptureError)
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

Notes / to verify during implementation:

- Coordinate scaling: `screenshot.js` multiplies by `global.ui_scale`;
  area selection on HiDPI/multi-monitor must apply the same scaling.
- `include_cursor` / `include_frame` / `flash` parameters exist; the
  applet's settings map onto them (delay is handled applet-side, before
  calling the backend).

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
  `on_applet_removed` / re-add (sessions do not change at runtime).
- Log the chosen backend once at startup via `Util.lbr` /
  `global.log()` so bug reports show the active path.

## 6. Settings

Settings are defined **only** in `settings-schema.json` (Cinnamon xlet
settings UI). No GSettings schemas, no hand-editing of
`~/.config/cinnamon/spices/sabauda@SirafimsBrain/*.json`.

Current schema (scaffold): `save-directory` (string, default
`~/Pictures/Screenshots` — confirm `GLib.get_user_special_dir` behaviour
on LMDE during implementation).

Planned keys (not yet in schema — add with the feature that uses them):

| Key | Type | Purpose |
|---|---|---|
| `capture-mode` | combobox | default mode: fullscreen / window / area |
| `delay-seconds` | spinbutton | 0–60 s countdown before capture |
| `include-pointer` | switch | draw mouse pointer into the shot |
| `include-frame` | switch | window border/frame in window mode |
| `flash` | switch | screen flash feedback after capture |
| `notify` | switch | desktop notification on save |
| `filename-pattern` | entry | e.g. `Sabauda-%Y%m%d-%H%M%S.png` (GLib `DateTime` formatting) |

## 7. Output behaviour (planned)

- Default directory `~/Pictures/Screenshots`, created on demand.
- PNG default (lossless); format options only via settings, using
  backend-native output where possible.
- Clipboard copy after save behind a setting (mechanism to confirm:
  `St.Clipboard` vs spawning a clipboard tool — verify on 6.6 first).
- Errors (no backend, unwritable directory, cancelled area selection)
  surface as a notification + log line; a cancelled interactive area
  selection is **not** an error.

## 8. Known limitations / open questions

1. `icon.png` and `screenshot.png` are generated placeholders (PIL-drawn).
   Replace both with real artwork / a real screenshot before any spices
   submission; `validate-spice` only checks existence + squareness.
2. `po/` does not exist yet; strings in the stub are not yet wrapped for gettext.
   When UI strings land: bind the `sabauda@SirafimsBrain` domain the
   xlet-standard way and generate `po/sabauda@SirafimsBrain.pot` with
   upstream `cinnamon-spices-makepot`.
3. Exact sibling-module (`lib/`) loading form under Cinnamon 6.6's xlet
   loader must be confirmed on a real system before writing `lib/*.js`.
4. Whether `Cinnamon.Screenshot` under Muffin-Wayland (6.8) keeps the
   6.6 signature is an upstream unknown; the portal backend (§5.2) is
   the hedge. Re-check `cinnamon/src` changelog when 6.8 is testable.
5. Multi-monitor "all monitors" stitching and window-shadow trimming
   (the known `gnome-screenshot` corner-transparency artefact on
   server-side decorations) are follow-ups, not v1 scope.

## 9. Development workflow

```bash
# from repo root, with upstream scripts cloned alongside (not vendored here)
./validate-spice sabauda@SirafimsBrain        # structural validation
./test-spice    sabauda@SirafimsBrain          # validate + install as devtest-… locally
./test-spice -r                                # remove all devtest- copies
./cinnamon-spices-makepot sabauda@SirafimsBrain  # refresh po/*.pot (once strings exist)
```

Manual install equivalent (what `test-spice` does):
copy `files/sabauda@SirafimsBrain/` to
`~/.local/share/cinnamon/applets/sabauda@SirafimsBrain/`, then restart
Cinnamon (X11: Alt+F2 → `r`; Wayland: log out/in) and add the applet
from System Settings → Applets. Debug output: `~/.cinnamon/glass.log`
and `~/.xsession-errors`.

JS syntax check without loading Cinnamon (parses only):

```bash
cjs -c files/sabauda@SirafimsBrain/applet.js 2>/dev/null || node --check files/sabauda@SirafimsBrain/applet.js
```

Release gate before bumping version / tagging (see `AGENTS.md` for the
versioning + `sabauda@<version>` tag rules): `validate-spice` clean,
loads on Cinnamon 6.6.9/X11, and — once claiming it — behaves on a
6.8/Wayland session.

## 10. References

- Upstream structure + validation:
  https://github.com/linuxmint/cinnamon-spices-applets (README, `validate-spice`, `test-spice`)
- Extensions equivalent:
  https://github.com/linuxmint/cinnamon-spices-extensions
- Cinnamon 6.8 / Wayland intention:
  https://blog.linuxmint.com?p=5046 (Linux Mint Monthly News, June 2026)
- Portal-uses-`org.gnome.Shell.Screenshot` on Cinnamon:
  https://github.com/linuxmint/cinnamon-desktop/issues/202
- Local (6.6.9) ground truth: `/usr/share/cinnamon/js/ui/screenshot.js`,
  `/usr/share/cinnamon/js/ui/cinnamonDBus.js`
- Reference layouts only (no code copied): `mint-screenshot@khumnath`,
  `cinnamon-screenshot@hilyxx`
