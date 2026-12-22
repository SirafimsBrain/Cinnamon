# Gemmifera - technical documentation

> Status: **persistent history (0.2.0).** A native Cinnamon clipboard
> history applet. It monitors clipboard owner changes and reads clipboard
> data through Cinnamon/Muffin's `Meta.Selection`, keeps text and image
> entries in a persistent history across Cinnamon sessions, writes a chosen
> entry back through `St.Clipboard`, renders 16:9 fitted thumbnails and a
> hover preview panel, marks the active menu entry with a Cinnamon menu dot,
> and shows the number of text and image entries over the panel icon.
> Settings are grouped into Settings, Display and About tabs, including a
> configurable history size, a confirmed "Clear history" button and count
> colours. No external tools or third-party libraries are used.

Project documentation (not shipped to users): this file lives in the spice
root (`gemmifera@SirafimsBrain/__doc.md`), outside `files/`, like
`README.md`, `info.json` and `screenshot.png`.

## 1. What Gemmifera is

Gemmifera is a Cinnamon **panel applet** and clipboard history manager. It
tracks changes in the `CLIPBOARD` selection, keeps the recent text and image
entries in a persistent history, and lets the user restore any entry from a
left-click popup menu. Sixteen-by-nine image thumbnails are shown in the
list and a larger preview panel opens to the right of an image entry on
hover. The text and image entry counts are drawn at the top-left and
top-right corners of the panel icon. The active menu item gets a standard
Cinnamon menu dot on its left. It targets Cinnamon 6.6 on LMDE 7 and is
written for forward migration to Cinnamon 6.8 on both X11 and Wayland.

## 2. Identity

| Item | Value |
|---|---|
| UUID (directory names everywhere) | `gemmifera@SirafimsBrain` |
| Display name (`metadata.json:name`) | `Gemmifera` |
| Author (`info.json:author`, GitHub user) | `SirafimsBrain` |
| Version (`metadata.json:version`) | `0.2.0` (bump rules: see repo `AGENTS.md`) |
| License | GPLv3 (repo root `LICENSE`) |
| Repository | https://github.com/SirafimsBrain/Cinnamon |

## 3. Requirements

### 3.1 Baseline (development and primary test target)

Verified on the development machine (2026-12-22):

| Component | Observed |
|---|---|
| Distribution | LMDE 7 (Debian 13 "trixie") |
| Desktop | Cinnamon 6.6.9, session `x11` |
| JS runtime | `cjs 128.0` (SpiderMonkey 128) |
| Cinnamon/Muffin APIs | `Meta.Selection` with `owner-changed` signal, `get_mimetypes()`, `transfer_async()`/`transfer_finish()`; `Meta.Display.get_selection()`; `St.Clipboard`; `GdkPixbuf`; `St.TextureCache.load_image_from_file_async()`; `PopupBaseMenuItem.setShowDot()` |
| Settings widgets | `xlet-settings` custom widgets use `python3` + PyGObject Gtk 3.0, already a Cinnamon dependency |

All of these are part of the standard Cinnamon installation. There are no
third-party dependencies and no runtime downloads or external commands.

### 3.2 Forward target: Cinnamon 6.8 + Wayland/X11

- `metadata.json` declares `"cinnamon-version": ["6.6", "6.8"]`. Cinnamon
  6.8 has not been tested yet; this is the forward-compatibility target.
- Clipboard monitoring uses `Meta.Selection` from the compositor, not X11
  utilities. Muffin's selection manager handles both the X11 selection
  source (`MetaSelectionSourceX11`) and Wayland data sources
  (`MetaSelectionSourceWayland`), and emits the same `owner-changed` signal
  for both. The source in Muffin 6.6 (`src/core/meta-selection.c`) and
  master both define the signal and the asynchronous transfer API used
  here.
- Clipboard writes use `St.Clipboard`, which is also session-independent
  and works under Cinnamon 6.8/Wayland.
- Hotkeys use `Main.keybindingManager.addXletHotKey()`, which Cinnamon
  handles in both sessions.
- The menu, thumbnails, hover preview, menu dot and panel count labels are
  Clutter/St actors inside the Cinnamon process; no X11-only API is used.
- History storage uses `GLib.get_user_data_dir()` (`~/.local/share/...`)
  and standard GIO file operations; the settings widgets use Gtk 3.0
  through Cinnamon's own settings process.
- The latest Muffin branch also contains an internal clipboard manager
  (`meta-clipboard-manager.c`). Gemmifera listens to the same
  `Meta.Selection` signals, so it remains independent and can coexist with
  it. This must be verified on a real Cinnamon 6.8 Wayland session before
  claiming Wayland support.

### 3.3 Research notes (2026-12-22)

- Checked on the installed Cinnamon 6.6.9: in the live Cinnamon process,
  `global.display.get_selection(Meta.SelectionType.SELECTION_CLIPBOARD)`
  returns a `Meta.Selection` object; its `owner-changed` signal fires for
  clipboard changes (selection type 1 is `SELECTION_CLIPBOARD`, type 0 is
  primary), `get_mimetypes()` returns an array of strings and
  `transfer_async(..., Gio.MemoryOutputStream ..., callback)` with
  `transfer_finish()` returns the clipboard bytes.
- Alternative considered: `Gtk.Clipboard` `owner-change`. It works in a
  standalone `cjs` test on X11, but GDK/GTK clipboard monitoring is not a
  good path for a Wayland shell process. `Meta.Selection` is the native
  compositor path and works on both sessions, so it is the only backend
  used.
- Panel count badges use standard Cinnamon/Clutter actors: the original
  `St.Icon` is kept in a square `St.Widget` with a `Clutter.FixedLayout`,
  and two non-reactive `St.Label` actors are placed at the top-left and
  top-right corners. The widget is centred in the icon box with a
  non-filling `St.Bin`; no custom image is generated and no external icon
  tool is needed.
- Active-entry marker: `PopupMenu.PopupBaseMenuItem.setShowDot(true)` is
  the standard Cinnamon menu dot. It is placed by Cinnamon's own
  `PopupBaseMenuItem._allocate()` at the left of the active item, is drawn
  with the theme foreground colour, and is a separate actor, so it is never
  part of the stored or copied clipboard text.
- Source of truth: `linuxmint/muffin` `src/meta/meta-selection.h` and
  `src/core/meta-selection.c` (6.6.0 and master); `St-1.0.gir`
  `load_image_from_file_async` documentation ("The image's aspect ratio is
  always maintained and if both width and height are > 0 the image will
  never exceed these dimensions"); stock `sound@cinnamon.org` applet for
  the async thumbnail pattern and handle check; Cinnamon
  `js/ui/popupMenu.js` for `setShowDot()` and
  `cinnamon-settings/xlet-settings.py` for custom settings widgets.

## 4. Architecture

```text
gemmifera@SirafimsBrain/
├── README.md
├── __doc.md
├── info.json
├── screenshot.png
└── files/
    └── gemmifera@SirafimsBrain/
        ├── metadata.json          # uuid, name, description, version, cinnamon-version
        ├── applet.js              # entry point, menu, preview, badges, settings, hotkey
        ├── icon.png               # 256x256 square applet icon
        ├── about.png              # 192x192 icon shown on the About tab
        ├── settings-schema.json   # history, thumbnails, shortcuts, display and about
        ├── AboutIcon.py           # About tab icon widget (Gtk)
        ├── ClearHistory.py        # Clear history button + confirmation dialog (Gtk)
        ├── lib/
        │   ├── gemmiferaClipboard.js  # Meta.Selection watcher/reader + St.Clipboard writer
        │   └── gemmiferaHistory.js    # persistent history, rotation, image storage
        └── po/
            ├── gemmifera@SirafimsBrain.pot
            └── ru.po
```

### 4.1 Modules and data flow

1. `lib/gemmiferaClipboard.js` (`ClipboardWatcher`) gets the `CLIPBOARD`
   `Meta.Selection` from `global.display`, connects to `owner-changed` and
   ignores primary/DND and ownerless events. On every clipboard change it
   increments a generation counter (stale async reads are ignored), reads
   `get_mimetypes()` and chooses an image MIME first (`image/png`,
   `image/jpeg`, `image/webp`, `image/bmp`, `image/tiff`, `image/gif`, then
   any `image/*`) or a text MIME (`text/plain;charset=utf-8`, `UTF8_STRING`,
   `text/plain`). Data is read with `transfer_async()` into a resizable
   `Gio.MemoryOutputStream`; limits are 32 MiB for images and 4 MiB for text.
   At startup it also captures the current clipboard content.
2. `lib/gemmiferaHistory.js` (`History`) keeps the configured number of
   entries (default 10, maximum 100) in memory, newest first. Duplicate text
   or image entries (image identity is a SHA-256 checksum of the bytes) are
   promoted to the top instead of added again. Storage is persistent under
   `~/.local/share/gemmifera@SirafimsBrain/`:
   - `history.json` - versioned JSON index with text entries and image
     metadata (MIME, file names, dimensions, checksum); written atomically
     through `history.json.tmp` and a GIO move;
   - `originals/` - full-size clipboard image originals
     (`img-<id>.<ext>`);
   - `thumbnails/` - small 16:9 fitted preview sources
     (`thumb-<id>.png`, fitted into 160x90, enough for the largest
     thumbnail and the 100 px preview).
   Originals and thumbnails are kept in separate directories. The data
   directories are created with mode `0700`. On start the index is loaded;
   entries whose files are missing are dropped, files not referenced by any
   entry are removed, and the list is trimmed to the configured limit. On
   every add, promote, rotation, limit change or clear the index is saved.
   Entries removed by rotation or clearing have their original and preview
   files deleted. The legacy 0.1.0 session cache in
   `~/.cache/gemmifera@SirafimsBrain/` is cleaned at startup.
3. `applet.js` (`GemmiferaApplet`) extends `Applet.IconApplet`. Left click
   or the keybinding rebuilds and toggles `Applet.AppletPopupMenu`. The
   history box is inside an `St.ScrollView` (`NEVER`/`AUTOMATIC` policy)
   so long lists scroll; its max height is calculated from the monitor
   height. Text items use a one-line ellipsized preview of the text; image
   items use a fixed 16:9 `St.Bin` of `thumbnailHeight` x `round(height *
   16 / 9)` and load the cached preview with
   `St.TextureCache.load_image_from_file_async(previewPath, width, height)`
   which fits the image proportionally inside the box. A handle check
   prevents stale callbacks after a menu rebuild.
4. Panel count badges: `_createBadges()` replaces the icon box child with a
   non-filling centred `St.Bin` containing a square `St.Widget` with a
   `Clutter.FixedLayout`. The original `St.Icon` is placed at `(0, 0)`, and
   two non-reactive `St.Label` actors draw the text count at the top left
   and the image count at the top right. `_updateBadges()` recounts entries
   on every history change and on colour settings changes, hides a label
   when its count is zero, sets the configured colour (validated hex or
   `rgb()`/`rgba()`), bold small font scaled from the icon size and a
   semi-transparent dark backing for legibility over any icon. `_updateBadge()`
   right-aligns the image count using the label's natural width.
   `on_panel_height_changed()` updates the square size, position and font
   after a panel resize.
5. Active entry marker: each `PopupBaseMenuItem` toggles Cinnamon's standard
   menu dot with `menuItem.setShowDot(active)` on its `active-changed`
   signal (hover or keyboard focus). The dot sits to the left of the item
   and is never read by `_restoreEntry()` or stored in the history.
6. Restoring an entry: `Clipboard.writeEntry(entry)` sets text with
   `St.Clipboard.set_text()` or image bytes with `set_content()` using the
   original MIME type read back from the stored original file. The entry is
   promoted to index 0 before writing (and the new order is saved); the
   resulting `owner-changed` event is deduplicated by the same content
   check.

### 4.2 UI and theming

- Menu: `Applet.AppletPopupMenu` provides the standard themed popup menu.
  Items are `PopupMenu.PopupBaseMenuItem` with `popup-menu-item` styling;
  labels inherit the active theme text color. No hard-coded theme colors
  are used in `applet.js`.
- Menu entries use standard `popup-menu-item` and `popup-inactive-menu-item`
  classes, so text colours follow the active theme.
- Active dot: standard Cinnamon `popup-menu-item-dot` drawn by
  `PopupBaseMenuItem`; it uses the theme foreground colour.
- Thumbnail: fixed 16:9 box, image fitted ("contain"), height from setting
  `thumbnail-height` (default 64 px, range 24-160 px).
- Hover preview: an `St.Bin` with style classes `menu popup-menu-content
  gemmifera-preview`, added to `Main.uiGroup` and hidden when the menu
  closes, the item loses hover or the menu rebuilds. The inner box is fixed
  at 100 px high and `round(100 * 16 / 9) = 178` px wide (the 16:9 width is
  derived automatically; fixed width was chosen to keep the code small).
  The image is loaded with `St.TextureCache` into that 178x100 box with
  "contain" scaling. The panel opens to the right of the hovered item and
  falls back to the left or is clamped to the monitor if there is no room.
  The `menu` and `popup-menu-content` classes inherit the active theme
  background, text colour, border and shadow (Mint-Y-Dark puts background
  and shadow on `.menu`, the default theme on `.popup-menu-content`); an
  inline style only sets 4 px padding, zero min-width and an 8 px radius so
  the panel stays compact. A separate applet `stylesheet.css` was dropped
  because applet stylesheets can be loaded before the active theme and
  lose on equal specificity to theme rules.
- Image label shows the original image dimensions as `Image %d x %d`.
- Panel counts: only labels with a non-zero count are shown; their colours
  come from the Display tab settings (`count-text-color`,
  `count-image-color`). The dark translucent backing keeps the digits
  readable on light and dark icon areas.

### 4.3 Settings, tabs and keybinding

`settings-schema.json` uses a `layout` with three pages:

- **Settings** (page-general): History (`history-size`, `clear-history`),
  Thumbnails (`thumbnail-height`) and Shortcuts (`key-toggle`).
- **Display** (page-display): "Counts on the panel icon"
  (`count-text-color`, `count-image-color`).
- **About** (page-about): `about-icon` (`AboutIcon.py` + `about.png`),
  `about-description` and `about-version` labels, matching the Sabauda
  About tab pattern.

Keys:

| Key | Type | Default | Purpose |
|---|---|---|---|
| `history-size` | spinbutton | `10` | maximum number of history entries, range 1-100; lowering it trims and deletes the oldest entries and their image files immediately |
| `clear-history` | custom | `0` | `ClearHistory.py`: button "Clear history" opens a warning `Gtk.MessageDialog` "Are you sure you want to clear the history?"; on Yes it writes a positive timestamp to the key through `JSONSettingsHandler.set_value()`, which updates the running applet via `org.Cinnamon.updateSetting`; zero/empty values (schema reset) are ignored by the applet |
| `thumbnail-height` | spinbutton | `64` | thumbnail height in pixels, 24-160, step 8; changing it while the menu is open rebuilds the history |
| `key-toggle` | keybinding | `<Super><Alt>v` | registered with `Main.keybindingManager.addXletHotKey(this, "gemmifera-toggle", ...)`; re-registered on setting changes and removed together with the applet |
| `count-text-color` | colorchooser | `#ffffff` | colour of the text-entry count at the top left of the panel icon |
| `count-image-color` | colorchooser | `#ffffff` | colour of the image-entry count at the top right of the panel icon |
| `about-icon` | custom | `""` | `AboutIcon.py` shows `about.png` |
| `about-description`, `about-version` | label | - | About tab text (Version 0.2.0) |

The custom widget receives the already translated `description` and
`tooltip` from `xlet-settings`; the confirmation dialog text is translated
inside `ClearHistory.py` with the spice gettext domain.

### 4.4 Localization

- Gettext domain is the UUID. `applet.js` binds the domain in `main()` and
  translates UI strings with `_()`; settings strings are extracted from
  `settings-schema.json`. `ClearHistory.py` loads the same UUID catalog for
  its confirmation dialog. Translations live only in
  `files/gemmifera@SirafimsBrain/po/`: the `.pot` template and `ru.po`.
- Module files use unique `gemmifera*` names because all applets share one
  `imports.searchPath` in the Cinnamon process: generic names such as
  `imports.lib.clipboard` can resolve to another applet's cached module
  (this was observed with Sabauda's `lib/` already loaded). The applet adds
  its own `lib` directory to `imports.searchPath` and imports
  `gemmiferaClipboard` / `gemmiferaHistory`.
- `cinnamon-xlet-makepot` is unavailable on the development machine because
  the Python `polib` module is missing, so the `.pot` is maintained
  manually and validated with `msgfmt -c` and `validate-spice`.

## 5. Limitations and design decisions

- History persists between Cinnamon sessions under
  `~/.local/share/gemmifera@SirafimsBrain/` (`history.json`, `originals/`,
  `thumbnails/`). Text clipboard content and image files therefore remain on
  disk in a private (mode `0700`) user directory until rotated out or
  cleared. Applet removal no longer deletes history.
- `history.json` stores text entries and image metadata; image originals
  and thumbnails are separate files in separate directories. Originals are
  copied from the clipboard bytes without re-encoding; previews are fitted
  PNG files generated with `GdkPixbuf`.
- Image clipboard data is capped at 32 MiB and text at 4 MiB per entry.
- Only the `CLIPBOARD` selection is tracked; `PRIMARY` and DND are ignored.
- Unsupported clipboard formats (files, rich HTML-only content, etc.) are
  ignored. If a source offers both text and image, the image is preferred.
- Preview width is the fixed 16:9 width derived from the 100 px height
  (178 px); the requirement explicitly allows a fixed width when automatic
  per-image width would add too much code.
- History size is configurable (default 10, maximum 100 entries total, not
  per type). When the limit is reached the oldest entries are removed and
  their image originals and previews are deleted.
- Panel badge counts are hidden when zero (no "0" is shown). They are drawn
  with standard `St.Label` actors over the original icon; no badge image is
  generated.
- The active-entry dot is Cinnamon's standard `setShowDot()` marker on the
  active (hovered or keyboard-focused) menu item; it is not stored and does
  not change the copied text.

## 6. Validation and local testing

Development install (LMDE 7, Cinnamon 6.6.9, X11, session `x11`):
`~/.local/share/cinnamon/applets/gemmifera@SirafimsBrain` is a symlink to
`files/gemmifera@SirafimsBrain`; the applet is enabled on panel 1 (right
side, instance 16), and `po/ru.po` is compiled into
`~/.local/share/locale/ru/LC_MESSAGES/gemmifera@SirafimsBrain.mo`. Cinnamon
is restarted with `org.Cinnamon.RestartCinnamon true` after changes to JS,
settings or translations.

Checks on the final sources:

| Check | Result |
|---|---|
| upstream `validate-spice gemmifera@SirafimsBrain` | `No errors found. Everything looks good.` (exit 0) |
| `node --check` on `applet.js`, `lib/gemmiferaClipboard.js`, `lib/gemmiferaHistory.js` | passed |
| `python3 -m py_compile` on `AboutIcon.py`, `ClearHistory.py` | passed |
| `msgfmt -c po/ru.po`; `python3 -m json.tool` on metadata and schema | valid |
| `xlet-settings applet gemmifera@SirafimsBrain` (tabs Settings, Display, About) | opens with all tabs and widgets, no stderr errors |
| Cinnamon restart and applet load | no Gemmifera/TypeError errors in `~/.xsession-errors` |

Live test results in Cinnamon 6.6.9 / X11 (2026-12-22, 0.2.0):

- Persistent history: text and image entries were copied, Cinnamon was
  restarted; the same 4 entries (`text:keep-text-B`, `image:400`,
  `image:640`, `keep-text-A`) were restored in order, both originals and
  both thumbnails remained in
  `~/.local/share/gemmifera@SirafimsBrain/originals/` and `thumbnails/`,
  and the badges still showed 2 text / 2 images. The old
  `~/.cache/gemmifera@SirafimsBrain/` directory was removed at startup.
- Rotation: with `history-size` default 10, adding 14 entries kept exactly
  10; images rotated out had their original and preview files deleted.
  Changing `history-size` through the real settings path to 3 left 3
  entries, then to 2 deleted the rotated image's original and preview;
  restoring 10 kept the remaining entries.
- Clear history: the setting update path (`clear-history` positive
  timestamp) emptied `history.json`, removed all files from `originals/` and
  `thumbnails/`, and hid both badges; changing `clear-history` back to the
  schema default 0 (reset) did not clear the history.
- Clear history dialog: `ClearHistory.py` was instantiated in a Gtk window
  with a test settings handler; clicking the button opened a `MessageDialog`
  whose text was `Вы уверены, что хотите очистить историю?` under `ru`, and
  the handler received `('clear-history', <timestamp>)` only after Yes.
- Panel counts: after copying 2 text entries and 2 images the top-left
  label showed `2` and the top-right label showed `2`; a screenshot crop
  confirmed the digits over the icon at the expected corners (24x24 icon,
  labels 12x12 and 7x12). Setting `count-text-color` to `rgb(255, 64, 64)`
  and `count-image-color` to `rgb(64, 160, 255)` changed the rendered digits
  to red and blue; resetting to `#ffffff` restored white digits.
- Active entry marker: with the menu open and the first image item active
  (and with the second text item active), Cinnamon created the standard
  `_dot` drawing area at the left of the item; a screenshot showed the dot
  next to the highlighted item. Restoring the text item put exactly
  `keep-text-B` on the clipboard, without any marker character.
- Image restore after restart: selecting the persisted 400x400 image put
  identical PNG bytes on the clipboard (SHA-256 matched the source);
  `TARGETS` included `image/png`; the entry moved to index 0.
- Settings window: tabs `Настройки`, `Отображение`, `О программе` rendered
  in Russian with the History size spinbutton (10), Clear history button,
  thumbnail height, keybinding, count colour choosers and the About icon,
  description and `Версия 0.2.0`.
- `screenshot.png`: updated real capture showing the applet icon with `2`
  text / `2` image badges, the open history menu with image thumbnails and
  two text entries, the active dot on the top image item, and the hover
  preview panel to the right of the menu (Mint-Y-Dark theme).

Checks from the 0.1.0 baseline (regression re-check, still valid): text and
image clipboard tracking, duplicate promotion, thumbnail sizing (default 64
px, changed via setting), contain scaling in thumbnail and 178x100 preview,
preview left fallback at the screen edge, hotkey re-registration and empty
history message localization.

Not verified yet: Cinnamon 6.8 and Wayland (no such session on the
development machine); this remains the forward-compatibility target.
