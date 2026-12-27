# Gemmifera - technical documentation

Internal technical reference for the `gemmifera@SirafimsBrain` Cinnamon
applet. User-facing documentation is in `README.md`. This file is not part
of the applet package and is not sent to Cinnamon Spices.

## 1. Identity and scope

- UUID: `gemmifera@SirafimsBrain`
- Name: Gemmifera
- Version: 1.1.10 (reviewer cosmetics: unused `gemmifera-text` and
  `gemmifera-action-icon` style classes removed, dimensions label dimmed via
  actor opacity, README states the Cinnamon 6.6+ requirement).
  Version 1.1.9 was the publication review: refreshed screenshot, README
  facts and dependency emphasis, Russian translation wording and punctuation.
  Version 1.1.8 made plain text capture prefer explicit UTF-8 targets such
  as `UTF8_STRING` and `text/plain;charset=utf-8` over bare `text/plain`.
  Version 1.1.7 moved the optional `\uXXXX` conversion to display and
  restore while storage stays verbatim. Version 1.0.6 made
  counts on the panel icon toggleable from the Display tab (default on) and
  image rows show the image format name such as PNG or JPEG with the
  dimensions instead of the translated word "Image".
  Version 1.0.5 cleaned up the menu: no active-entry dot column, no leading
  type icons on text/files/opaque rows, literal `\uXXXX` escapes decoded in
  copied text and previews. Version 1.0.4 fixed a Cinnamon crash when
  checksumming large clipboard payloads; 1.0.3 was a visual cleanup of the
  history menu on top of 1.0.2.
  Version 1.0.2 fixed review defects B1-B7, removed the `_changeMenu`
  override and proposed the upstream fix in `linuxmint/cinnamon#14306` /
  PR #14307. Version 1.0.1 was a development review build only: it was never
  tagged or published, and its fixes are included in 1.0.2.
- License: GPL-3.0 (`info.json` and `files/<UUID>/LICENSE`)
- Type: Cinnamon applet, `max-instances: 1`
- Tested target: LMDE 7, Cinnamon 6.6.9, X11
- Cinnamon 6.8 / Wayland: designed through Cinnamon's session-independent
  selection API, not tested, not claimed in `metadata.json`
  (`cinnamon-version: ["6.6"]`)

Gemmifera watches the clipboard, keeps a bounded history of text, images,
copied files/links and (opt-in) self-contained formats, shows the history in
a popup menu and restores a chosen entry to the clipboard. When enabled,
two count badges on the panel icon show the number of text-like and image
entries.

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
5. `text/plain*` / `UTF8_STRING` - text; `_findTextMime()` prefers an
   explicit UTF-8 target (`UTF8_STRING` or `text/plain;charset=utf-8`)
   regardless of the order returned by `get_mimetypes()`, and falls back to
   bare `text/plain` only when no UTF-8 target exists;
6. opt-in self-contained formats (`text/html`, `application/xhtml+xml`,
   `image/svg+xml`, `application/json`, `text/csv`, `text/calendar`);
7. otherwise ignored with one log line per distinct MIME set.

Size limits: text, file lists and opaque payloads 4 MiB; images 32 MiB and
40 million pixels. Oversized items are skipped, never truncated. Text is
decoded as strict UTF-8 first, then windows-1252 for legacy X11 sources,
lossy UTF-8 only as last resort; stored bytes match the decoded string.
Text is always stored verbatim: literal JSON-style `\uXXXX` escapes
(common on some websites) stay in storage byte for byte. When the opt-in
`decode-unicode-escapes` setting is enabled, text previews are decoded for
display and restored text is decoded when written to the clipboard
(surrogate pairs combined, escaped `\\` kept); disabling the setting shows
and restores the original text again. Stored entries are never modified.
`writeTextBytes(bytes, watcher, callback, decodeEscapes)` applies the
conversion only to the clipboard offer and writes the original bytes when
no escape is present.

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
write: index writes are debounced and asynchronous; `destroy()` starts the
last pending index write and lets it finish while Cinnamon keeps running.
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
- on load, the pin limit is enforced again: if the index (edited by hand or
  left by an older/higher `history-size`) holds more pinned entries than
  `maxPinned()`, the oldest excess `pinned` flags are cleared with one
  warning, the index is marked dirty, and normal trimming removes the
  excess unpinned entries, so the invariant also holds after a restart;
- lowering `history-size` always saves and notifies when the limit value
  changes, even when `_trim()` has nothing to remove because all entries
  except the newest are pinned;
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
  an empty scroll view above the list). The scroll view has no fixed
  max-height: `PopupMenu.setMaxHeight()` bounds the menu actor from the
  monitor and panel height, and the scroll view uses `y_expand`/`y_fill`
  so it fills that height and scrolls only when the rows exceed it.
- History rows are `PopupBaseMenuItem`s. Only image rows have a leading
  fixed-width `St.Bin` (`span: 0`) of width `round(thumbnailHeight * 16 / 9)`
  with the full thumbnail height, which loads the image thumbnail. Text,
  files and opaque rows have no leading icon slot and start directly with
  their label (`span: 1`, `x_expand: true`, `max-width: 22em`,
  ellipsized); this bounded width keeps the menu compact
  instead of letting a single long URL or paragraph stretch it across the
  screen. `setShowDot()` is not called on any row, so the menu shows no
  active-entry dot column. Image rows show the image format name from
  `_imageFormatLabel(entry.mime)` (`PNG`, `JPEG`, `WEBP`, `BMP`, `TIFF`, `GIF`,
  other `image/*` subtypes uppercased without `x-`, fallback `IMG`) and the
  dimensions with one `%s %d x %d` template and the `gemmifera-meta` style
  class (`font-size: 0.9em`, inherited theme colour, actor `opacity: 191`
  set in `applet.js` because St CSS has no opacity property); the word
  "Image" is not shown, so no extra translation is needed. The icon
  action buttons (pin/unpin and delete) are placed in a horizontal
  `St.BoxLayout` (`gemmifera-actions`, 4 px spacing) inside an
  `St.Bin(x_align: END)` which is added **last** with
  `span: -1, align: END`. `PopupBaseMenuItem` lays children out left to
  right and gives a `span: -1` child all remaining width (clipping later
  children to zero width), so the `span: -1` child must always be last.
- Action buttons are icon-only (`_createActionButton`): a 16 px symbolic
  `St.Icon` inside `St.Button` with class `gemmifera-action-button`, an
  accessible name and a standard Cinnamon tooltip carrying the localized
  `Pin` / `Unpin` / `Delete` text. In `stylesheet.css` the button is
  transparent with a transparent border at rest and shows a neutral
  translucent overlay only on hover/press (and a subtle tint while pinned),
  so a long menu does not display two boxed buttons per row. Tooltips are
  created lazily on the first
  hover (`notify::hover`), so a 100-entry menu does not allocate 200
  `Gio.Settings` instances on every rebuild; an existing tooltip text is
  updated in place when the pin state changes. The icons are bundled SVGs in
  `icons/` (`gemmifera-pin-symbolic.svg`, `gemmifera-unpin-symbolic.svg`,
  `gemmifera-delete-symbolic.svg`) discovered through Cinnamon's applet
  `icons/` directory; `St.Icon` recolours them with the theme foreground
  colour and renders them from vector at any scale, including HiDPI.
- Pinned entries are shown first in the menu; only the display array is
  sorted (stable sort on a copy), the stored order is unchanged. A pinned
  row has the `gemmifera-pinned` style class (theme-independent neutral
  translucent left-to-right background tint), and its pin button shows the
  slashed unpin icon with the `gemmifera-action-pinned` class. The former
  duplicate left pin indicator was removed in 1.0.3.
- Pin button checks the free slot limit (`pinnedCount() < maxPinned()`) and
  shows `No free slots left for pinned entries` when full; otherwise it
  toggles the flag and updates its icon, tooltip/accessible name, pinned
  style class and row style class in place; it does not rebuild the open menu.
- Delete keeps the menu open (same as pin), removes the row from `_items`
  immediately and destroys its actor in an idle callback (after the
  button's signal handler returns), so the row leaves `_itemsBox`/
  `getColumnWidths()` and no stale item stays clickable while the menu is
  not rebuilt under the pointer.
- Left click / hotkey toggle: `_toggleMenu()` closes the menu if open,
  otherwise rebuilds it while closed and opens it. It is serialized with
  `_toggleBusy` and a 250 ms debounce. In `_onButtonPressEvent()`, a
  right-click while the history menu is open closes the history menu
  synchronously with `close(false)` (no animation, grab released) before
  the base class opens the standard context menu; other button events pass
  through unchanged. While the menu is open, any history or settings change
  only sets `_menuDirty`; the menu rebuilds on its next open, never under
  the pointer. The same rule applies to thumbnail-height changes.
- Successful restores are silent; failed restores, missing copied files and
  pinned-entry evictions show a notification. The clipboard watcher skips
  the applet's own clipboard write through `runOwnChange()`.
- Preview panel is an actor in `Main.uiGroup`, repositioned next to the
  active row, removed and destroyed in `on_applet_removed_from_panel()`.
  It uses the `menu popup-menu-content gemmifera-preview` theme classes;
  its geometry (padding/min-width/border-radius) is in `stylesheet.css`.
- Count badges are plain `St.Label`s over the panel icon (text-like entries
  top-left, images top-right), drawn with theme-independent inline style,
  font size scaled to the icon; colors from settings. The `show-counts`
  checkbox (Display tab, default on) hides both labels when off; both
  `_updateBadges()` and the bind callback check it.
- Hotkey, watcher, preview, menu items, menu, settings and shared history
  store are all released in `on_applet_removed_from_panel()`.

### 6.1 Menu race on the panel icon: minimal workaround plus upstream fix

The race was reproduced in 1.0.1 after the review build: right-click on the
panel icon followed by mouse motion opens the history menu on top of the
applet context menu and Cinnamon can block on the competing modal grabs.

Upstream report and fix: the defect is in `PopupMenuManager._onMenuSourceEnter()`
(`js/ui/popupMenu.js`, master and 6.6), which is the only caller of
`_changeMenu()`. Filed as
[linuxmint/cinnamon#14306](https://github.com/linuxmint/cinnamon/issues/14306)
with the stack trace and proposed diff; PR
[linuxmint/cinnamon#14307](https://github.com/linuxmint/cinnamon/pull/14307)
adds a guard to ignore `enter-event` / `key-focus-in` when the entered menu
shares `sourceActor` with the active menu. The upstream PR covers the
hover-switch path; applet-side items 2-3 below still handle direct
right-click presses and mutual exclusion, and are not part of the core defect.

Rejected alternatives (verified against upstream `js/ui/popupMenu.js`):

- `new PopupMenu.PopupMenuManager(this, false)` (`shouldGrab = false`):
  `_onOpenMenuState()` returns before `_grab()`, so the manager never connects
  `captured-event` / `enter-event` on `global.stage` and clicking outside no
  longer dismisses the menu. Not usable.
- `removeMenu(contextMenu)` while opening our menu: `removeMenu()` calls
  `_signals.disconnect(null, menu.sourceActor)`, which removes the handlers of
  **both** menus because they share the source actor; it also closes the
  active menu and calls `destroy()` if `_menus` becomes empty. On re-add the
  context menu is left without manager grab handling. Not usable.
- Different `sourceActor` for the two menus: `enter-event` bubbles to the
  parent actor and `sourceActor` is also used by `_activeMenuContains()` and
  `_shouldBlockEvent()`, so this does not give reliable separation.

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

1. After registering the history menu, only the two source-actor handlers on
   this applet's own manager are disconnected via
   `manager._signals.disconnect("enter-event", this.actor)` and the same for
   `key-focus-in`. This uses the manager's `SignalManager` instead of raw
   signal ids; grab handling, outside-click closing and press handling are
   untouched. **No core function is overridden and nothing needs to be
   restored on applet removal** (the manager is created per applet in
   `Applet._init` and is destroyed with it). The 1.0.1 `_changeMenu` no-op
   override was removed in 1.0.2 after live testing showed this step alone
   blocks the race; keeping no override also satisfies the upstream review
   rule against overriding core functions.
2. Mutual exclusion at open time: each menu's `open-state-changed` handler
   closes the other menu. The manager's handler (connected by `addMenu()`
   before ours) has already made the opening menu active and keeps the
   grab when the other menu is closed from ours, so switching menus does
   not flap the modal grab.
3. Guards for rapid left/right/hotkey sequences: toggle serialization in
   `_toggleMenu()` (`_toggleBusy`, 250 ms debounce, close the context menu
   before opening history), and synchronous `this.menu.close(false)` in
   `_onButtonPressEvent()` when button 3 arrives while the history menu is
   open. The synchronous close sets `isOpen = false` and releases the grab
   before the base class opens the context menu, so only one menu holds the
   grab; no timed right-click swallow window is needed.

Regression analysis of every path that can open or close the two menus:

- **Left click** (`Applet._onButtonPressEvent` -> `on_applet_clicked` ->
  `_toggleMenu()`): if the context menu is open the base class closes it
  first; `_toggleMenu()` then rebuilds and opens the history menu. One grab.
- **Right click** (base class toggles `_applet_context_menu`): if the
  history menu is open, our `_onButtonPressEvent()` closes it synchronously
  with `close(false)` first; the base class then toggles the context menu,
  and the manager handler makes it active. One menu, one grab.
- **Pointer movement, `enter-event` or `key-focus-in` over the icon while
  a menu is open**: the source-actor handlers are disconnected, so no
  switching occurs; outside clicks are still closed by the manager's
  `_onEventCapture()`.
- **Hotkey** (`_toggleMenu()`): serialized by `_toggleBusy` and the 250 ms
  debounce; the context menu is closed before the history menu opens, and
  a right-click while the history menu is open closes it synchronously
  before the context menu opens.
- **Applet removal while a menu is open**: `menu.destroy()` -> manager
  `removeMenu()` -> `_closeMenu()` closes the active menu and pops the
  grab; the open-state handler tolerates the already destroyed preview.
- **External open() of either menu**: each menu's open-state handler still
  closes the other one, so the open-state mutual exclusion does not depend
  on which code path opened the menu.

Residual risk, recorded honestly: step 1 relies on one internal of
`PopupMenuManager` in the installed Cinnamon 6.6 (`_signals`, verified in
`js/ui/popupMenu.js`). If it changes or disappears, the hover-switch can
return (with a logged error), while the open-state mutual exclusion (step 2)
and synchronous right-click close (step 3) still serialize menu opening.
Once #14307 is merged and shipped in a Cinnamon version declared by this
applet, step 1 can be removed entirely.

Verified live in the RDP X11 session before 1.0.1 (XTest clicks on the real
panel icon, menu/grab state read back through LookingGlass `Eval`):
right-click with a move during the hold (the original repro) leaves only
the context menu open; moving the pointer around the icon afterwards does
not switch menus; left-click opens history and hovering does not switch to
the context menu; left-then-right switches cleanly history -> context ->
closed with exactly one grab at each step; right-then-left switches
context -> history; clicking "Settings..." opens the settings window with
both menus closed and the grab released. The restored 1.0.1 guard was
re-checked on that build; results are in section 10.

In 1.0.2 the `_changeMenu` override was removed and the disconnect-only
build was reloaded live via `enabled-applets` (Cinnamon 6.6.9/X11, real
panel icon at (3984, 1417), XTest): the original right-click + move-while-held
+ move-after-release sequence left only the applet context menu open
("About / Configure / Remove 'Gemmifera'") with Cinnamon responsive; the
left-click -> right-click -> left-click switching sequence ended with the
history menu open and the context menu closed, with no freeze and no
Gemmifera errors in `~/.xsession-errors`.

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
  Display (count toggle and count colors), About (icon and description). All values are read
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
- Cinnamon 6.8 / Wayland is not tested and is not claimed for 1.0.6.

## 9. Review and release compliance summary

Checked against `linuxmint/cinnamon-spices-applets` README,
`validate-spice`, `.github/CONTRIBUTING.md` and
`.github/copilot-instructions.md`:

- documented minimal workaround: only `disconnect()` on the applet's own
  `PopupMenuManager._signals` (section 6.1) stops the shared-source menu
  race; no core function is overridden, the call is guarded and logged,
  and the upstream defect is reported in #14306 with fix PR #14307;
  no other Cinnamon internal is touched;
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

## 10. Publication review (2026-12-27, 1.1.9)

- Structure check against upstream `linuxmint/cinnamon-spices-applets`:
  `validate-spice gemmifera@SirafimsBrain` reports no errors; the dev-only
  `__doc.md` stays only in `dev` and is removed from `main`.
- `screenshot.png` replaced with the live 642x269 screenshot of the menu
  (mixed text/image rows, hover preview, panel icon with badges).
- README reviewed against the code: clarified that `\uXXXX` conversion
  applies on display and restore while stored entries stay verbatim;
  corrected the pin-limit wording (pin flags are cleared on load of the
  index, not at runtime when the limit is lowered); removed the stale "row
  marker" wording; added an explicit statement that the applet is
  implemented 100% with standard Cinnamon 6.6 components and has no
  third-party dependencies, external tools, daemons or downloads.
- Russian translation reviewed: fixed grammar of the unavailable-files
  message, units (`элементов`, `пикс.`), `Преобразование`, `Показывать
  количество записей на иконке`, and the `\uXXXX` tooltip wording.
- No source translatable strings changed, so the 53-msgid template set stays
  the same; headers updated to 1.1.9.
- Remaining: live visual check of the final build in Cinnamon is still a
  manual step; structural, syntax, translation and `validate-spice` checks
  passed.

### Post-review cosmetics (1.1.10)

- `gemmifera-text` (history labels) and `gemmifera-action-icon` (symbolic
  action icons) had no CSS rules; the unused class names were removed from
  `applet.js` so every style hook has rules.
- `src/st/st-theme-node.c` in Cinnamon has no `opacity` property (the
  Cinnamon default theme's `opacity` lines are ignored the same way), so
  `.gemmifera-meta` now sets only `font-size: 0.9em`, and the dimensions
  label gets Clutter actor `opacity: 191` (0.75 * 255) in `applet.js`,
  keeping the theme-inherited colour.
- README states the Cinnamon 6.6+ requirement explicitly: `cinnamon-version:
  ["6.6"]` means 6.6 and newer, and Linux Mint 22-22.2 ship older Cinnamon
  versions and do not get the applet.
- Version bumped to 1.1.10 (bugfix/visual polish, no new functionality);
  `.pot`/`ru.po` headers updated, template msgids unchanged (53).
- No code behavior changed beyond the metadata label dimming fix.

## 11. Validation and tests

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
- pin limits and protection (1.0.1): `maxPinned() = max(1, limit - 1)`, pinning is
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
- Review fixes (2026-12-25) on Cinnamon 6.6.9:
  - synthetic cjs history checks: `setLimit()` saves, notifies and returns
    true when the limit value changes even if `_trim()` removes nothing;
    loading an index with 20 pinned entries at limit 10 clears the oldest
    11 pinned flags with one warning, rewrites the index to 10 entries / 9
    pinned, and a new copy evicts only the oldest unpinned entry while
    pinned entries stay; `destroy()` clears the pinned-eviction callback;
  - dead fields (`_counter`, `_storageGeneration`, `_converting`) and
    unused `flush()`/`readText()` methods removed; queue overflow logs a
    warning; `_cssColor` accepts only 6-digit `#rrggbb`; `_rebuildMenu()`
    checks `_history`; Delete removes the row from `_items` immediately and
    from `_itemsBox` after the idle destroy;
  - live applet reload on Cinnamon 6.6.9 with 100 fake text rows in memory
    (history and clipboard untouched): menu actor max-height was 1154 px on
    a 1200 px monitor, the scroll view was 1116 px and the menu opened; all
    200 action buttons had `_tooltip === null` before hover and one hover
    created one Tooltip; after Delete the menu stayed open, `_items` went
    from 3 to 2 immediately and `_itemsBox` from 3 to 2 after the idle
    callback; the actual menu was restored to 10 rows and the disk index
    stayed at 10 entries / 0 pinned;
  - `validate-spice` clean (`No errors found. Everything looks good.`),
    JSON/JS/Python/SVG/`msgfmt -c` and `git diff --check` clean;
  - right-click switching, tooltip appearance and full manual GUI/theme
    checks on the final build remain manual steps.
- Workaround reduction (2026-12-25, 1.0.2) on Cinnamon 6.6.9/X11:
  - removed the `manager._changeMenu` no-op override from `applet.js`;
    kept only `manager._signals.disconnect("enter-event"/"key-focus-in",
    this.actor)` on the applet's own manager;
  - live applet reload via `enabled-applets`; `node --check applet.js` clean;
    XTest reproduction of the original right-click + micro-motion sequence
    left only the context menu open, and left -> right -> left switching
    left only the history menu open; no freeze, no errors in
    `~/.xsession-errors`;
  - upstream issue
    [linuxmint/cinnamon#14306](https://github.com/linuxmint/cinnamon/issues/14306)
    and PR
    [linuxmint/cinnamon#14307](https://github.com/linuxmint/cinnamon/pull/14307)
    filed with the stack trace and the 4-line guard for
    `PopupMenuManager._onMenuSourceEnter()`; rejected alternatives recorded
    in section 6.1.
- Visual cleanup (2026-12-25, 1.0.3) on Cinnamon 6.6.9/X11:
  - `.gemmifera-action-button` is now transparent at rest (transparent
    border, hover/press/pinned overlays only); removed the duplicate left
    pin indicator, added a fixed-width 16:9 icon slot on every row with a
    centred theme symbolic type icon for text/files/opaque rows, kept full
    thumbnail height on image rows only, reduced label `max-width` from
    36em to 22em, added `.gemmifera-meta` for the image dimensions label
    and reduced `.gemmifera-preview` padding from 4px to 3px;
  - measured on the live menu before/after through LookingGlass `Eval`:
    width 871 px -> 677 px, all label left edges aligned at x=137, text
    rows stayed 40 px and image rows 62 px; hover tooltip and button
    overlay, pin/unpin in place (no duplicate left pin) and unpin back to
    0 pinned verified with XTest; no applet errors;
  - `node --check`, `git diff --check` and `validate-spice` clean; no new
    translated strings, so `po/` needed no updates.
- Optional `\uXXXX` conversion and review minors (2026-12-26, 1.1.6) on
  Cinnamon 6.6.9/X11:
  - reviewing the `\uXXXX` decoding added in 1.0.5 flagged it as a payload
    corruption: converting escapes at capture time breaks the clipboard
    round trip byte for byte (`const s = "\u0410";` was stored and restored
    as `const s = "А";`, passwords containing `\u`+hex changed). Captured
    text is now stored verbatim by default, and the menu preview shows the
    stored entry as captured (the display-side decode in `_addEntryItem()`
    was removed, so the conversion also cannot run twice);
  - the conversion is kept as an opt-in setting instead: `decode-unicode-escapes`
    (Display tab, section "Transformation" below "Counts on the panel icon",
    default off), bound in `applet.js` and passed to `ClipboardWatcher` as
    `decodeUnicodeEscapes` with `setDecodeUnicodeEscapes()` for later
    changes. When enabled, the watcher converts literal `\uXXXX` escapes
    (surrogate pairs combined, `\\` kept) at capture time, so stored bytes
    and preview agree; entries captured while enabled stay converted and
    switching the option never rewrites existing entries. The setting
    tooltip states that restored text then differs from what was copied;
  - `_decodeUnicodeEscapes()` no longer decodes lone surrogates: an
    unpaired surrogate escape (`\uD800`–`\uDFFF`) stays literal instead of producing
    an unpaired surrogate that `ByteArray.fromString()` would corrupt to
    U+FFFD or throw on;
  - `_availableImageMimes()` is cached at module level again (the gdk-pixbuf
    loader set cannot change within a session), so `_classifyMimes()` no
    longer re-enumerates all loaders on every clipboard change;
  - size-limit skips (text/files/image/opaque) now log via
    `global.logWarning` instead of `global.logError`: exceeding a limit is
    expected behaviour, not an applet error;
  - removed the uncalled `writeText()` and `readFileAsync()` from
    `gemmiferaClipboard.js`;
  - the hover-switch race workaround comment now cites the concrete
    upstream issue linuxmint/cinnamon#14306 and PR #14307 instead of
    "proposed upstream";
  - the 250 ms toggle debounce in `_toggleMenu()` is kept unchanged: it
    only guards re-entrant/too-fast toggles (hotkey repeat, helper calls);
    the right-click path is already resolved synchronously in
    `_onButtonPressEvent()`. Narrowing it without a live double-press test
    would trade a known-safe guard for an untested one;
  - live visual check partly done on the real session (2026-12-26,
    Cinnamon 6.6.9/X11, dual monitor): menu opened by the Super+Alt+V
    hotkey, mixed text/image rows render aligned (thumbnails in the
    leading slot, `PNG <w> x <h>` labels, pin/trash buttons), keyboard
    Down navigation shows a visible active-row highlight and the image
    hover preview appears; no Gemmifera errors in `~/.xsession-errors`
    after reload. Still unchecked by the agent: ScrollView height with
    1 and with 100 entries (including a vertical panel), highlighting
    in a light theme, and remove/re-add of the applet;
  - `screenshot.png` refreshed from that live session (real menu with
    mixed rows and panel badges, 1280x720);
  - `node --check`, JSON validation, decoder round-trip harness,
    `msgfmt -c ru.po` and `git diff --check` clean (run before commit);
    upstream `validate-spice` passes on a clean copy (only `info.json`,
    `README.md`, `screenshot.png`, `files/`); official
    `cinnamon-spices-makepot` was run on this system, but the installed
    `cinnamon-xlet-makepot` (6.6) drops the `ClearHistory.py` dialog
    string, so the complete manually maintained `.pot` (53 msgids, same
    set as `ru.po`) is kept instead of the regenerated 52-msgid template.
- Prefer explicit UTF-8 text targets (2026-12-26, 1.1.8):
  - Firefox on some pages offers several text targets at once: `UTF8_STRING`
    and `text/plain;charset=utf-8` with the real UTF-8 text, but bare
    `text/plain` with literal `\uXXXX` sequences. `_classifyMimes()` used
    `_findMime()` with base MIME matching, so the order of `get_mimetypes()`
    could pick bare `text/plain` first and store the escaped text;
  - added `_findTextMime()`: explicit UTF-8 targets win over bare
    `text/plain` regardless of target order; bare `text/plain` remains the
    fallback when no UTF-8 target exists;
  - verified from the live X11 clipboard: `UTF8_STRING` and
    `text/plain;charset=utf-8` held the correct UTF-8 bytes while
    `text/plain` held `\uXXXX`; no new translatable strings;
  - `node --check`, JSON validation, `msgfmt -c ru.po`, pot/po parity and
    `git diff --check` clean; live applet check after reload is still
    required.
- Move `\uXXXX` conversion from capture to display/restore (2026-12-26, 1.1.7):
  - storing converted text irreversibly changed entries, broke dedup
    checksums and could not be reverted by turning the option off;
  - `ClipboardWatcher` now always stores text verbatim (no
    `decodeUnicodeEscapes` option or `setDecodeUnicodeEscapes()`);
  - `writeTextBytes(..., decodeEscapes)` decodes escapes only when writing
    restored text to the clipboard, and `_addEntryItem()` decodes text
    previews for display when the setting is on; stored entries stay as
    copied and turning the option off restores the original view;
  - `_onDecodeUnicodeEscapesChanged()` only marks the menu dirty and hides
    any open preview; the setting tooltip in schema, `.pot` and `ru.po` now
    says that stored entries are not changed;
  - `node --check`, JSON validation, `msgfmt -c ru.po`, pot/po parity and
    `git diff --check` clean; live check on the real desktop is still
    required.
- Count toggle and image format label (2026-12-26, 1.0.6) on Cinnamon 6.6.9/X11:
  - added `show-counts` (Display tab, default on, label "Show item counts on
    the icon"); when off, `_updateBadges()` hides both badge labels;
  - image rows show `PNG 640 x 480` style text via `_imageFormatLabel()` and
    the `%s %d x %d` template; the `Image %d x %d` string was replaced in the
    code, pot and ru.po, so the extra Russian word "Изображение" is gone;
    the About description now says the counts are optional;
  - `node --check`, JSON validation, `msgfmt -c ru.po`, `git diff --check`
    clean; live visual check on the real desktop is still required.
- Menu cleanup (2026-12-26, 1.0.5) on Cinnamon 6.6.9/X11:
  - removed `setShowDot()` from active rows, so the active-entry dot
    column is gone;
  - removed the leading icon slot and symbolic type icons for text, files
    and opaque rows; only image rows keep a leading thumbnail;
  - added `decodeUnicodeEscapes()` to `gemmiferaClipboard.js`: literal
    `\uXXXX` escapes in copied text are decoded (surrogate pairs combined,
    escaped `\\` kept) before storage, and stored previews are decoded on
    display; no new translated strings;
  - `node --check`, JSON validation, `msgfmt -c ru.po`,
    `git diff --check` clean; live visual check on the real desktop is
    still required.
- Crash fix (2026-12-26, 1.0.4) on Cinnamon 6.6.9/X11:
  - a Sabauda screenshot copied to the clipboard made Cinnamon abort with
    `double free or corruption (!prev)` (core backtrace: `BoxedInstance`
    destructor in `libcjs` freeing a `GChecksum` during GC). Cause: the
    chunked SHA-256 path in `_checksumBytesAsync()` called
    `checksum.free()` on a boxed `GLib.Checksum` that GJS owns and frees
    itself; payloads larger than 256 KiB (screenshots, images) hit this
    path whenever the clipboard changed;
  - fix: removed `checksum.free()` and the `freeChecksum()` helper; the
    function only drops its reference and lets GJS free the boxed value.
    No visible strings changed, `po/` headers updated to 1.0.4;
  - `node --check` for all JS files, JSON validation, `msgfmt -c ru.po`
    and `git diff --check` clean; live verification after a Cinnamon
    restart is still required.

Manual theme check still required: view the menu on a light Cinnamon theme
(for example Mint-Y) and a coloured/dark theme to confirm the neutral
translucent buttons, pinned tint and symbolic icons stay readable and
that the theme's row hover highlight is unchanged.

Full manual verification on the real computer (menu click/hover, pin and
pin-limit notification, delete keeping the menu open, right-click while
the history menu is open, restore of text/image/files/opaque, settings
tabs, memory-only switch, applet remove/reload, Russian/English locale)
must be done on the final code before creating the release tag; record
results here. Include the review-fix scenarios: set the history size from
10 to 3 with 9 pinned entries (the limit is saved and the excess pin flags
are cleared), and start Cinnamon with an index holding 20 pinned entries
at limit 10 (11 oldest pinned flags are cleared with one warning and the
index is rewritten). After the manual test the gemmifera commits are
cherry-picked from `dev` to `main`, a release commit and annotated tag
`gemmifera@1.0.3` are created on `main`, and the old tag
`gemmifera@1.0.0` must not be moved silently. Version 1.0.1 was a
development review build only: it was never tagged or published, and its
fixes are part of 1.0.2.
