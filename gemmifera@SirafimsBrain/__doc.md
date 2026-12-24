# Gemmifera - technical documentation

Internal technical reference for the `gemmifera@SirafimsBrain` Cinnamon
applet. User-facing documentation is in `README.md`. This file is not part
of the applet package and is not sent to Cinnamon Spices.

## 1. Identity and scope

- UUID: `gemmifera@SirafimsBrain`
- Name: Gemmifera
- Version: 1.0.1 (bugfix release after 1.0.0 review)
- License: GPL-3.0 (`info.json` and `files/<UUID>/LICENSE`)
- Type: Cinnamon applet, `max-instances: 1`
- Tested target: LMDE 7, Cinnamon 6.6.9, X11
- Cinnamon 6.8 / Wayland: designed through Cinnamon's session-independent
  selection API, not tested, not claimed in `metadata.json`
  (`cinnamon-version: ["6.6"]`)

Gemmifera watches the clipboard, keeps a bounded history of text, images,
copied files/links and (opt-in) self-contained formats, shows the history in
a popup menu and restores a chosen entry to the clipboard. Two count badges
on the panel icon show the number of text-like and image entries.

## 2. Package layout

```text
gemmifera@SirafimsBrain/
├── info.json                  author + SPDX license
├── screenshot.png             real applet screenshot (Cinnamon Spices)
├── README.md                  user documentation
├── __doc.md                   this internal document (not for upstream PR)
└── files/
    └── gemmifera@SirafimsBrain/
        ├── metadata.json      uuid, name, description, version, max-instances,
        │                      cinnamon-version; no author/url/icon/dangerous
        ├── applet.js          applet UI, menu, settings binding, restore flow
        ├── stylesheet.css     theme-aware styles (neutral overlays only)
        ├── icons/
        │   ├── gemmifera-pin-symbolic.svg
        │   ├── gemmifera-unpin-symbolic.svg
        │   └── gemmifera-delete-symbolic.svg
        ├── settings-schema.json
        ├── ClearHistory.py    custom settings button widget
        ├── AboutIcon.py       custom About page icon widget
        ├── about.png          About page artwork
        ├── icon.png           square 256x256 panel/application icon
        ├── LICENSE            GPLv3 text included in the applet ZIP
        ├── lib/
        │   ├── gemmiferaClipboard.js  Meta.Selection watcher, classifier, writers
        │   └── gemmiferaHistory.js    store, index, files, queue, async I/O
        └── po/
            ├── gemmifera@SirafimsBrain.pot
            └── ru.po          English source is the fallback
```

Rules for the upstream package:

- Copy only `gemmifera@SirafimsBrain/` into a fork of
  `linuxmint/cinnamon-spices-applets`; never copy monorepo files
  (`AGENTS.md`, root `README.md`, `scripts/`, local release documents) or
  `__doc.md`.
- No `.mo` files in git, no `__pycache__/`, no compiled binaries, no
  minified code, no network access, no external commands.

## 3. Module loading

Cinnamon 6.6 passes `metadata.path` to `main()`. `applet.js` loads the two
helper modules from `<metadata.path>/lib` by temporarily adding that
directory to `imports.searchPath` and removing it again in the same
function (`_loadLib`). The global search path is left exactly as it was.
Therefore the modules are cached by the Cinnamon module loader only for
the current load; the applet keeps references in module-local variables and
does not mutate any global Cinnamon state. Cinnamon 6.6 does not export
`imports.ui.extension.getCurrentExtension`, so this explicit path plus
restore is the compatible approach.

## 4. Clipboard capture (`lib/gemmiferaClipboard.js`)

`ClipboardWatcher` connects to `global.display.get_selection()` (Muffin
`Meta.Selection`) and listens for `owner-changed` on the clipboard
selection. On each change it reads `get_mimetypes()`, classifies the offer
and starts one `transfer_async()` read. Reads are bounded by a generation
counter so an older transfer never overwrites newer content.

Classification order in `_classifyMimes()` (normalized base MIME, one kind
only):

1. secret hint (`x-kde-passwordmanagerHint` and similar) - skipped when
   "Exclude secrets" is on;
2. `x-special/gnome-copied-files` - copied files (always stored/restored as
   `copy`, never as `cut`);
3. raster image from the installed gdk-pixbuf loaders (PNG, JPEG, WebP,
   BMP, TIFF, GIF candidates) - checked before `text/uri-list` because
   browsers offer both for copied images;
4. `text/uri-list` - links/file lists;
5. `text/plain*` / `UTF8_STRING` - text;
6. opt-in self-contained formats (`text/html`, `application/xhtml+xml`,
   `image/svg+xml`, `application/json`, `text/csv`, `text/calendar`);
7. otherwise ignored with one log line per distinct MIME set.

Size limits: text, file lists and opaque payloads 4 MiB; images 32 MiB and
40 million pixels. Oversized items are skipped, never truncated. Text is
decoded as strict UTF-8 first, then windows-1252 for legacy X11 sources,
lossy UTF-8 only as last resort; stored bytes match the decoded string.

Writers use `St.Clipboard.set_content` through `writeContentBytes()` so
embedded NUL bytes in text and opaque data survive. `writeImageAsPng()`
restores PNG entries verbatim (no decode/encode round trip); other raster
formats are decoded and encoded asynchronously through gdk-pixbuf, with
`GdkPixbuf.Pixbuf.save_to_stream_finish()` reporting encode errors, and
fall back to the original bytes on failure. Restored images are always
offered as PNG when conversion succeeds.

## 5. History storage (`lib/gemmiferaHistory.js`)

Data directory: `GLib.get_user_data_dir()/gemmifera@SirafimsBrain`
(created with mode 0700, files mode 0600 via
`REPLACE_DESTINATION | PRIVATE`):

- `history.json` - index version 2: short previews, metadata, checksums;
  bounded to 100 entries and rejected on load if larger than 2 MiB;
- `texts/` - full text (`text-*.txt`), copied-file lists (`files-*.txt`),
  opaque payloads (`blob-*.bin`);
- `originals/` - immutable image bytes;
- `thumbnails/` - small 16:9 PNG previews (decode target 284x160).

All content I/O is asynchronous (GIO async reads/writes/deletes, idle
checksum chunks, idle-scheduled queue). There is no synchronous index
write: `flush()` starts the pending async write; `destroy()` starts the
last pending write and lets it finish while Cinnamon keeps running.
`GLib.mkdir_with_parents` is the only directory metadata operation, and
legacy cache cleanup uses async delete.

Entries are processed one at a time through a queue with SHA-256 duplicate
detection (duplicates are promoted to the top). Storage limits and pinning:

- configured limit 1-100 (default 10), applied to unpinned entries;
- at most `maxPinned() = max(1, limit - 1)` entries can be pinned, so a
  free slot always stays for a new copy (with limit 1 one entry can be
  pinned and the newest copy still enters);
- the newest entry at index 0 is never removed by `_trim()`, even when the
  history size is lowered below the number of pinned entries; the history
  can then temporarily hold pinned entries plus one newest copy;
- hard ceiling of 100 entries total including pinned; above it the oldest
  pinned entry is evicted with a log warning and a notification
  (`Pinned entry removed: history is full`);
- memory-only mode: payloads live on the entry (`text`, `bytes`,
  `previewBytes`), total payload budget 64 MiB with oldest unpinned entry
  eviction; if only pinned entries are left, the oldest pinned entry is
  evicted with a log warning and a notification (`Pinned entry removed:
  memory limit reached`); the newest entry is never evicted; the memory
  estimate is conservative (`_entryMemBytes` counts text at 2 bytes per
  code unit and ignores preview text); no files and no index are written,
  and the history is lost on Cinnamon exit.

Switching "Keep history only in memory" clears the history and switches
storage mode: turning it on deletes stored files and the index; turning it
off creates directories and loads the empty on-disk history again. This
keeps one storage path active and avoids live payload migration.

Memory-only image entries keep PNG preview bytes and are drawn with
`St.Icon` + `Gio.BytesIcon`, so no decoded pixbuf is cached per entry.

## 6. UI and menu lifecycle (`applet.js`)

- `IconApplet` with a popup history menu added through
  `this._menuManager.addMenu(this.menu)`; the standard right-click applet
  context menu is left untouched. Both menus share the applet actor as
  their source actor, which requires the race guard described in 6.1.
- One `St.ScrollView` with one `St.BoxLayout` is built in the constructor
  (`_buildMenuStructure()` is called once; an earlier duplicate call left
  an empty scroll view above the list).
- History rows are `PopupBaseMenuItem`s. Each row starts with a fixed
  16 px indicator slot (`St.Bin`, `span: 1`) holding a `gemmifera-pin`
  symbolic icon that is shown only for pinned rows; the slot keeps its
  width for unpinned rows so pinning in place does not shift the content.
  For a text, files or opaque row the row then has `label` with `span: 1`;
  for an image row it has `thumbBin` with `span: 0` plus `label` with
  `span: 1`. The icon action buttons (pin/unpin and delete) are placed in a
  horizontal `St.BoxLayout` (`gemmifera-actions`, 6 px spacing) inside an
  `St.Bin(x_align: END)` which is added **last** with
  `span: -1, align: END`. `PopupBaseMenuItem` lays children out left to
  right and gives a `span: -1` child all remaining width (clipping later
  children to zero width), so the `span: -1` child must always be last.
- Action buttons are icon-only (`_createActionButton`): a 16 px symbolic
  `St.Icon` inside `St.Button` with class `gemmifera-action-button`, an
  accessible name and a standard Cinnamon tooltip carrying the localized
  `Pin` / `Unpin` / `Delete` text. The icons are bundled SVGs in `icons/`
  (`gemmifera-pin-symbolic.svg`, `gemmifera-unpin-symbolic.svg`,
  `gemmifera-delete-symbolic.svg`) discovered through Cinnamon's applet
  `icons/` directory; `St.Icon` recolours them with the theme foreground
  colour and renders them from vector at any scale, including HiDPI.
- Pinned entries are shown first in the menu; only the display array is
  sorted (stable sort on a copy), the stored order is unchanged. A pinned
  row has the `gemmifera-pinned` style class (theme-independent neutral
  translucent left-to-right background tint), its left indicator icon is
  visible, and its pin button shows the unpin icon with the
  `gemmifera-action-pinned` class.
- Pin button checks the free slot limit (`pinnedCount() < maxPinned()`) and
  shows `No free slots left for pinned entries` when full; otherwise it
  toggles the flag and updates its icon, tooltip/accessible name, pinned
  style class, row style class and left indicator in place; it does not
  rebuild the open menu.
- Delete keeps the menu open (same as pin), hides the row in place and
  marks the menu dirty; the row is destroyed on the next rebuild, so no
  stale item stays clickable.
- Left click / hotkey toggle: `_toggleMenu()` closes the menu if open,
  otherwise rebuilds it while closed and opens it. It is serialized with
  `_toggleBusy` and a 250 ms debounce; a right-click within 300 ms of a
  toggle is swallowed in `_onButtonPressEvent()`. While the menu is open,
  any history or settings change only sets `_menuDirty`; the menu rebuilds
  on its next open, never under the pointer. The same rule applies to
  thumbnail-height changes.
- Successful restores are silent; failed restores, missing copied files and
  pinned-entry evictions show a notification. The clipboard watcher skips
  the applet's own clipboard write through `runOwnChange()`.
- Preview panel is an actor in `Main.uiGroup`, repositioned next to the
  active row, removed and destroyed in `on_applet_removed_from_panel()`.
  It uses the `menu popup-menu-content gemmifera-preview` theme classes;
  its geometry (padding/min-width/border-radius) is in `stylesheet.css`.
- Count badges are plain `St.Label`s over the panel icon (text-like entries
  top-left, images top-right), drawn with theme-independent inline style,
  font size scaled to the icon; colors from settings.
- Hotkey, watcher, preview, menu items, menu, settings and shared history
  store are all released in `on_applet_removed_from_panel()`.

### 6.1 Menu race on the panel icon: intentional use of menu manager internals

This is a deliberate exception to the general review guidance "do not touch
Cinnamon internals". It was restored in 1.0.1 after the review build
reproduced the race: right-click on the panel icon followed by mouse motion
opens the history menu on top of the applet context menu and Cinnamon can
block on the competing modal grabs. The exception is kept in `applet.js`
and is documented here so upstream reviewers can see why it exists and what
would replace it if Cinnamon changes.

Reproduced sequence: hover the icon, right-click to open the applet context
menu, the context menu opens and the history menu opens too / instead; the
same sequence hung Cinnamon until restart. Reproduced live in an RDP X11
session with XTest (pointer warp to the icon, button 3 press, small pointer
move while held, release). A plain right-click without motion does not
reproduce it; the motion (or the ordinary micro-motion and redundant
position updates of a real mouse/RDP client) is required. Stack trace of
the unwanted open:

```text
press button=3
context-menu open=true
context-menu open=false
history-menu open=true   stack: open() <- _changeMenu() <- _onMenuSourceEnter()
release button=3
```

Root cause: `Applet` gives each applet one `PopupMenuManager`
(`this._menuManager`), and both the history popup and the applet context
menu are registered with it (the context menu in the base constructor, the
history menu in `GemmiferaApplet`) with the **same source actor** (the
applet actor). `addMenu()` connects `enter-event` and `key-focus-in` on the
source actor to `_onMenuSourceEnter(menu)`. While any menu of that manager
holds the modal grab, entering the source calls `_changeMenu()` for the
entered menu: close the active menu, open the entered one. That is intended
for hover-switching between menus of *different* sources. With a shared
source, every pointer motion over the icon (motion between child actors
bubbles `enter-event` to the applet actor) runs both handlers: the active
menu's handler returns early, the other menu's handler switches to it.

A second path exists without motion: with the history menu open, a
right-click press is not consumed by the manager (the press is on the
active menu's source actor), reaches `Applet._onButtonPressEvent()` and
toggles the context menu open directly. `PopupMenu.open()` does not close
the previously active menu; only `_changeMenu()` does. Both menus are then
open over one grab, and closing the context menu afterwards drops the grab
under the still-open history menu. Two menus fighting over the modal grab
is the state that hangs Cinnamon.

There is no public Cinnamon xlet API to disable per-source hover switching
for one applet's menus while keeping normal menu open/close and the
standard right-click context menu. Both menus belong to the same applet
and have the same source, so switching between them by hover is never
wanted here. Therefore the applet applies, inside its own instance only:

1. After registering the history menu, the manager's source-actor
   `enter-event` and `key-focus-in` handlers are disconnected via
   `manager._signals.disconnect("enter-event", this.actor)` and the same
   for `key-focus-in`. This uses the manager's `SignalManager` instead of
   raw signal ids; grab handling, outside-click closing and press handling
   are untouched.
2. Independent second guard: `manager._changeMenu` on this applet's own
   manager instance is replaced with a no-op. A grep of the installed
   Cinnamon 6.6 `js/ui/` shows `_changeMenu()` has exactly one caller,
   `_onMenuSourceEnter()`, which resolves `this._changeMenu` at call time.
   If a future Cinnamon renames `_signals` or the disconnect throws, the
   hover-switch still cannot run. Each step has its own try/catch and logs
   a failure instead of aborting the constructor.
3. Mutual exclusion at open time: each menu's `open-state-changed` handler
   closes the other menu. The manager's handler (connected by `addMenu()`
   before ours) has already made the opening menu active and keeps the
   grab when the other menu is closed from ours, so switching menus does
   not flap the modal grab.
4. Secondary guards for rapid left/right/hotkey sequences: toggle
   serialization in `_toggleMenu()` (`_toggleBusy`, 250 ms debounce, close
   the context menu before opening history) and the 300 ms right-click
   swallow in `_onButtonPressEvent()`. `_lastToggleAt` starts at
   `-1000000`, so the very first right-click is never swallowed.

Regression analysis of every path that can open or close the two menus:

- **Left click** (`Applet._onButtonPressEvent` -> `on_applet_clicked` ->
  `_toggleMenu()`): if the context menu is open the base class closes it
  first; `_toggleMenu()` then rebuilds and opens the history menu. One grab.
- **Right click** (base class toggles `_applet_context_menu`): the manager
  handler makes the context menu active (grab stays held if the history
  menu was open), then our context `open-state-changed` handler closes the
  history menu; the history close runs with `menu != _activeMenu`, so the
  manager does not pop the grab. One menu, one grab.
- **Pointer movement, `enter-event` or `key-focus-in` over the icon while
  a menu is open**: the source-actor handlers are disconnected and
  `_changeMenu()` is a no-op, so no switching occurs; outside clicks are
  still closed by the manager's `_onEventCapture()`.
- **Hotkey** (`_toggleMenu()`): serialized by `_toggleBusy` and the 250 ms
  debounce; the context menu is closed before the history menu opens, and
  a right-click within 300 ms of a toggle is swallowed.
- **Applet removal while a menu is open**: `menu.destroy()` -> manager
  `removeMenu()` -> `_closeMenu()` closes the active menu and pops the
  grab; the open-state handler tolerates the already destroyed preview.
- **External open() of either menu**: each menu's open-state handler still
  closes the other one, so the open-state mutual exclusion does not depend
  on which code path opened the menu.

Residual risk, recorded honestly: steps 1 and 2 rely on two internals of
`PopupMenuManager` in the installed Cinnamon 6.6 (`_signals` and
`_changeMenu`, both verified in `js/ui/popupMenu.js`). If one of them
changes, the other still blocks the hover-switch; only if both disappear
would the old hover-switch behaviour return (with logged errors), while
the open-state mutual exclusion would still serialize menu opening. The
correct upstream fix would be in `PopupMenuManager._onMenuSourceEnter()`
(ignore `enter-event` when the entered menu's source actor is the same as
the active menu's); it is not applied here because this repository must
not patch the installed desktop.

Verified live in the RDP X11 session before 1.0.1 (XTest clicks on the real
panel icon, menu/grab state read back through LookingGlass `Eval`):
right-click with a move during the hold (the original repro) leaves only
the context menu open; moving the pointer around the icon afterwards does
not switch menus; left-click opens history and hovering does not switch to
the context menu; left-then-right switches cleanly history -> context ->
closed with exactly one grab at each step; right-then-left switches
context -> history; clicking "Settings..." opens the settings window with
both menus closed and the grab released. The restored guard was re-checked
on the 1.0.1 build; results are in section 10.

### 6.2 Theme handling

Cinnamon loads `stylesheet.css` from the applet directory into the active
Cinnamon theme (and reloads it on `theme-set`), so theme classes such as
`menu`, `popup-menu-content` and `popup-menu-item` and the inherited theme
text colour stay in effect. The applet rules define only layout and neutral
translucent grey overlays (`rgba(127, 127, 127, ...)`): action buttons have
a subtle translucent background and a stronger hover/pressed state, and a
pinned row gets a translucent neutral left-to-right background tint that
leaves the theme row background and hover highlight visible under it. No
light- or dark-only palette
colour is hardcoded; the row background itself is left to the theme so its
hover and active highlight stay unchanged. The bundled action icons are
symbolic SVGs recoloured with the theme foreground colour. Count badges
keep their own user-selected digit colours over a dark translucent backing
because they are drawn on top of the panel icon, independently of the menu
theme. Runtime theme switching updates colours and reloads the stylesheet;
the visual check on light and coloured Cinnamon themes remains a manual
step (only Mint-Y-Dark was checked on this computer).

## 7. Settings and localization

- `settings-schema.json` pages: Settings (history, thumbnails, shortcuts),
  Display (count colors), About (icon and description). All values are read
  through the xlet settings API; schema is never modified at runtime.
- `ClearHistory.py` writes a positive timestamp to `clear-history` after a
  confirmation dialog; the applet clears the history on change.
- Translatable strings come from `applet.js`, `ClearHistory.py`,
  `metadata.json` name/description and `settings-schema.json`
  descriptions/tooltips/titles/units. `po/` contains one
  `gemmifera@SirafimsBrain.pot` and the reviewed `ru.po`; other languages
  are provided by upstream translators. `.pot` is generated with the
  upstream `./cinnamon-spices-makepot` (local `cinnamon-xlet-makepot` is
  unavailable because `python3-polib` is missing); locally it was updated
  manually in the same format and verified with `msgfmt -c`.
- No `.mo` files are committed. For local testing compile `ru.po` into
  `~/.local/share/locale/ru/LC_MESSAGES/gemmifera@SirafimsBrain.mo`.

## 8. Privacy and limitations

- Secret hints from password managers are skipped by default; browser
  extensions usually do not set them.
- Persistent history writes clipboard content to disk in a private user
  directory until cleared; memory-only mode avoids disk writes entirely.
- Only raster image formats with an installed gdk-pixbuf loader are
  accepted; SVG is rejected by the header check.
- Restored entries offer one format each (text as
  `text/plain;charset=utf-8`, images as PNG, files as a copy file list);
  legacy clients that understand only `STRING` cannot paste restored
  text.
- Cinnamon 6.8 / Wayland is not tested and is not claimed for 1.0.1.

## 9. Review and release compliance summary

Checked against `linuxmint/cinnamon-spices-applets` README,
`validate-spice`, `.github/CONTRIBUTING.md` and
`.github/copilot-instructions.md`:

- documented exception: the applet's own `PopupMenuManager` is guarded
  with `_signals` and `_changeMenu` (section 6.1) to stop Cinnamon
  hanging on the shared-source menu race; both are guarded, logged and
  isolated to the applet instance. No other Cinnamon internal is touched;
- `imports.searchPath` is restored immediately after loading helper
  modules; no `appletMeta` access;
- no synchronous file I/O (no `replace_contents`, no `GLib.rmdir`);
  named event constants are used (`GLib.SOURCE_REMOVE`,
  `PRIORITY_DEFAULT_IDLE`);
- no niche live-memory migration code; mode switch clears history;
- hard limits for pinned entries and memory-only payloads;
- consistent menu rebuild policy (dirty flag, rebuild only while closed);
- theme-aware presentation: `stylesheet.css` uses standard theme classes,
  inherited theme colours and neutral translucent overlays; bundled
  symbolic SVG icons in `icons/` scale for HiDPI and are recoloured by
  `St.Icon`; no hardcoded theme palette;
- success notifications removed; MIME precedence documented and tested;
- reviewed translations only (`ru` + English fallback);
- package is self-contained: no network, no shell commands, no external
  libraries beyond Cinnamon/GIO/GdkPixbuf and python3+Gtk for the two
  settings widgets; GPLv3 license included; no `.mo`, no dev files, no
  root `icon.png`.

## 10. Validation and tests

Run from the repository root after changes:

```bash
python3 -m json.tool gemmifera@SirafimsBrain/info.json >/dev/null
python3 -m json.tool gemmifera@SirafimsBrain/files/gemmifera@SirafimsBrain/metadata.json >/dev/null
python3 -m json.tool gemmifera@SirafimsBrain/files/gemmifera@SirafimsBrain/settings-schema.json >/dev/null
node --check gemmifera@SirafimsBrain/files/gemmifera@SirafimsBrain/applet.js
node --check gemmifera@SirafimsBrain/files/gemmifera@SirafimsBrain/lib/gemmiferaClipboard.js
node --check gemmifera@SirafimsBrain/files/gemmifera@SirafimsBrain/lib/gemmiferaHistory.js
python3 -m py_compile gemmifera@SirafimsBrain/files/gemmifera@SirafimsBrain/ClearHistory.py gemmifera@SirafimsBrain/files/gemmifera@SirafimsBrain/AboutIcon.py
python3 -c 'import sys, xml.etree.ElementTree as ET; [ET.parse(p) for p in sys.argv[1:]]' gemmifera@SirafimsBrain/files/gemmifera@SirafimsBrain/icons/*.svg
msgfmt -c -o /dev/null gemmifera@SirafimsBrain/files/gemmifera@SirafimsBrain/po/ru.po
# remove __pycache__ created by py_compile
./validate-spice gemmifera@SirafimsBrain   # from cinnamon-spices-applets clone
```

Synthetic checks (2026-12-24, local cjs 6.6.9):

- classification: image beats `text/uri-list`, gnome-copied-files beats
  image, capture toggles respected, opaque opt-in, secret/service targets
  handled;
- pixbuf async `save_to_streamv_async` + `GdkPixbuf.Pixbuf.save_to_stream_finish`
  produce valid PNG bytes;
- history: memory-only count limit, 100-entry hard cap with all entries
  pinned, 64 MiB memory budget eviction, disk index written asynchronously
  and deleted when switching to memory-only;
- pin limits and protection (1.0.1): `maxPinned() = limit - 1`, pinning is
  rejected at the limit, a new copy still enters a fully pinned history,
  the newest entry survives a limit shrink below the pinned count, the
  100-entry ceiling evicts the oldest pinned entry and reports `full`, the
  64 MiB budget evicts unpinned entries first, then the oldest pinned
  entry, never the newest, and reports `memory`;
- live applet reload in Cinnamon 6.6.9/X11 (1.0.1): version `1.0.1`,
  `_signals` present, `_changeMenu` replaced with a no-op, `_onButtonPressEvent`
  override active, one scroll view child in the menu, no applet path left
  in `imports.searchPath`; `validate-spice` clean; JSON/JS/Python/`msgfmt -c`
  clean;
- live XTest interaction on Cinnamon 6.6.9/X11 with the 1.0.1 build (real
  panel icon, menu and modal-grab state read back through LookingGlass):
  - right button press + pointer move while held (original race repro)
    leaves only the context menu open (modal count 1); moving the pointer
    around the icon does not switch menus; Escape closes it (modal 0);
  - left click opens the history menu (modal 1); moving the pointer over
    the icon does not switch to the context menu;
  - row layout in the open menu: text rows have two children (label 672 px
    and an action bin 165 px wide with Pin 92 px and Delete 73 px buttons);
    the image row has three children (thumbnail 85 px, label, action bin)
    with both buttons visible and right-aligned; labels are translated to
    Russian; one scroll view only;
  - right click while history is open switches to context only (modal 1);
    left click while context is open switches to history only (modal 1);
    Escape closes everything (modal 0), no menu remained open or grabbed.
- 1.0.1 icon and theme check on Cinnamon 6.6.9/X11 against Mint-Y-Dark:
  - the three bundled SVG icons resolve from the applet `icons/` directory
    (Cinnamon icon theme search path) and are rendered by `St.Icon` as
    theme-coloured symbolic icons; `node --check` and XML parsing are clean;
  - in the open menu every row reserves a 16 px pin-indicator slot; the
    action buttons are 26x26 px icon buttons with 6 px spacing (pin icon
    and trash icon, Russian tooltips/accessible names `Закрепить` and
    `Удалить`); the long text row shows label 672 px and reduced action bin
    instead of glued text buttons;
  - pin state applied in place through the button's real `clicked` handler
    (history pin methods stubbed in memory, no history or clipboard data
    changed): row gets `gemmifera-pinned`, 14x14 pin indicator becomes
    visible at the left, pin button switches to the unpin icon with
    `gemmifera-action-pinned`, tooltip/accessible name becomes `Открепить`;
    a second click restores the unpinned row and all classes/icons;
  - logged warning for the local test only: the running Cinnamon process
    still had the pre-1.0.1 `gemmiferaHistory` module cached from before
    this edit, so the live session needs a Cinnamon restart before the
    manual pin/delete/limit checks. A fresh Cinnamon load takes the current
    library from `lib/`.

Manual theme check still required: view the menu on a light Cinnamon theme
(for example Mint-Y) and a coloured/dark theme to confirm the neutral
translucent buttons, pinned tint and symbolic icons stay readable and
that the theme's row hover highlight is unchanged.

Full manual verification on the real computer (menu click/hover, pin and
pin-limit notification, delete keeping the menu open, restore of
text/image/files/opaque, settings tabs, memory-only switch, applet
remove/reload, Russian/English locale) must be done on the final code
before creating the release tag; record results here. The previous
1.0.0 tag was prepared before the review cleanup; after the manual test
the 1.0.1 commit is cherry-picked to `main`, a new release commit and tag
`gemmifera@1.0.1` are created, and the old tag must not be moved silently.
