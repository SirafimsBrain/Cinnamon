# Gemmifera - technical documentation

> Status: **persistent or memory-only history, pin/delete per entry,
> hardened storage, 16-language localization (0.5.1).** A native Cinnamon clipboard history applet. It
> monitors clipboard owner changes and reads clipboard data through
> Cinnamon/Muffin's `Meta.Selection`, keeps text and image entries in a
> history (persistent on disk by default, or in RAM only when the
> "Keep history only in memory" setting is enabled), writes a chosen entry
> back through `St.Clipboard`, renders 16:9 fitted thumbnails and a hover
> preview panel, marks the active menu entry with a Cinnamon menu dot, and
> shows the number of text and image entries over the panel icon. Settings
> are grouped into Settings, Display and About tabs, including a
> configurable history size, a confirmed "Clear history" button and count
> colours. Entries can be pinned (never rotated out) or deleted one by one
> from the menu. In disk mode full text originals, full-size image
> originals and thumbnails are stored in separate files with random UUID
> names; the index keeps short text previews only, and all file I/O, image
> decoding and hashing of large payloads are asynchronous so the Cinnamon
> main loop stays responsive. Password-manager secrets are skipped by
> default with a user setting to keep them. No external tools or
> third-party libraries are used.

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
| Version (`metadata.json:version`) | `0.5.1` (bump rules: see repo `AGENTS.md`) |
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
| Cinnamon/Muffin APIs | `Meta.Selection` with `owner-changed` signal, `get_mimetypes()`, `transfer_async()`/`transfer_finish()`; `Meta.Display.get_selection()`; `St.Clipboard`; `GdkPixbuf.Pixbuf.new_from_stream_at_scale_async()`/`new_from_stream_finish()`, `get_file_info_async()`/`get_file_info_finish()`; `Gio.File.replace_contents_bytes_async()`, `delete_async()`, `load_contents_async()`, `load_bytes_async()`; `Gio.FileEnumerator` `enumerate_children_async()`/`next_files_async()`/`close_async()`; `GLib.Checksum`; `St.TextureCache.load_image_from_file_async()`; `PopupBaseMenuItem.setShowDot()` |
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
  claiming Wayland support. Explicitly recorded 2026-12-23: all 0.4.1 work
  was developed and tested on Cinnamon 6.6.9/X11 only; 6.8/Wayland MIME and
  transfer behaviour remains an untested forward target, and a "clipboard
  monitor unavailable" fallback UI should be added if that session shows
  `Meta.Selection` differences.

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
- 0.2.1 findings (checked 2026-12-23 on the same machine):
  `St.Clipboard.set_text()` emits `Meta.Selection` `owner-changed`
  synchronously (a probe connected to `owner-changed` fired once during the
  `set_text()` call), so the own-write flag in `runOwnChange()` is valid.
  GJS finish functions observed: `load_contents_finish()` returns
  `[ok, contents, etag]`, `load_bytes_finish()` returns `[GLib.Bytes, etag]`,
  `GdkPixbuf.Pixbuf.get_file_info_finish()` returns `[format, width, height]`,
  and both stream loaders finish with the shared
  `GdkPixbuf.Pixbuf.new_from_stream_finish()` (there is no separate
  `..._at_scale_finish` binding). `GdkPixbuf.Pixbuf.get_file_info_async()`
  reads only the file header. Timing in a standalone `cjs` benchmark:
  SHA-256 of 14.7 MB took about 105 ms, `GLib.Bytes.new()` copied it in
  about 9.5 ms, and `GLib.Checksum.update()` on a 256 KiB slice took about
  1.7 ms (used for chunked hashing).
- Test-tool note: large copies made with `xclip` use the X11 INCR protocol;
  Muffin 6.6's `Meta.Selection.transfer_async()` returned no data for such
  >256 KiB `xclip` payloads, so stress tests used `St.Clipboard.set_content()`
  on a memory selection source, the same path Sabauda uses when it copies a
  screenshot. Small `xclip` copies and real application copies were captured
  normally.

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
            └── de, es, fr, ru, uk, pt, pt_BR, nl, it, zh_TW, hu, ja, ko, pl, cs (.po)
```

### 4.1 Modules and data flow

1. `lib/gemmiferaClipboard.js` (`ClipboardWatcher`) gets the `CLIPBOARD`
   `Meta.Selection` from `global.display`, connects to `owner-changed` and
   ignores primary/DND, ownerless and self-generated events. On every
   clipboard change it increments a generation counter (stale async reads
   are ignored), reads    `get_mimetypes()` and checks for secret hints first (when
   `exclude-secrets` is enabled): `x-kde-passwordManagerHint`,
   `application/x-kde-passwordManagerHint`, `org.nspasteboard.ConcealedType`,
   `org.nspasteboard.TransientType` and any MIME containing
   `ExcludeClipboardContentFromMonitorProcessing`. Matching content is not
   read and not stored. Otherwise the watcher chooses a whitelisted image
   MIME (`image/png`, `image/jpeg`, `image/webp`, `image/bmp`, `image/tiff`,
   `image/gif`; there is no `image/*` fallback, so SVG and unknown formats
   never reach the image loader) or a text MIME
   (`text/plain;charset=utf-8`, `UTF8_STRING`, `text/plain`). Data is read
   with `transfer_async()` into a resizable `Gio.MemoryOutputStream`; limits
   are 32 MiB for images and 4 MiB for text. The transfer requests limit + 1
   bytes and an item that reaches the extra byte is skipped with a log
   message instead of being stored truncated. Text bytes are passed to the
   history unchanged together with the decoded string. `runOwnChange()`
   wraps the applet's own `St.Clipboard` writes with a flag because
   `owner-changed` is emitted synchronously from `set_text()`/`set_content()`:
   that suppresses the self-generated event, so a restored entry is not
   read and re-checksummed again. `stop()` increments the generation to drop
   in-flight reads after applet removal. At startup the watcher also
   captures the current clipboard content.
2. `lib/gemmiferaHistory.js` (`History`) keeps the configured number of
   entries (default 10, maximum 100) in memory, newest first. Duplicate
   entries (identity is a SHA-256 checksum of the stored bytes) are promoted
   to the top instead of added again. One `History` object is shared by all
   applet objects in the Cinnamon process through `acquireHistory()` /
   `releaseHistory()` reference counting (the module is cached for the
   process lifetime, and an applet reload can briefly overlap two objects);
   a shared store prevents two writers from replacing or cleaning each
   other's files. Storage is persistent under
   `~/.local/share/gemmifera@SirafimsBrain/` (directories mode `0700`, all
   files created with `Gio.FileCreateFlags.PRIVATE`, mode `0600`):
   - `history.json` - index version 2: text entries store `textName`, a
     short `preview` (at most 160 characters), `length` and `checksum`;
     image entries store MIME, file names, original dimensions and checksum.
     It contains no full text and no image data, so an index for 100 entries
     stays within a few kilobytes;
   - `texts/` - full text originals (`text-<uuid>.txt`), stored verbatim as
     the clipboard UTF-8 bytes;
   - `originals/` - full-size clipboard image originals
     (`img-<uuid>.<ext>`), stored verbatim without re-encoding;
   - `thumbnails/` - small 16:9 fitted preview sources (`thumb-<uuid>.png`,
     fitted into 284x160, enough for the largest thumbnail and the 100 px
     preview).
   File ids are `GLib.uuid_string_random()` values (0.4.1), not timestamps:
   a `Date.now()` + per-session counter id could collide with a file left
   behind by a killed Cinnamon session that restarted quickly and silently
   overwrite it. Older files with timestamp ids keep working unchanged -
   only the safe-name validation applies to them. Every path built from a
   stored name is additionally verified with `_isUnderDir()` to stay inside
   its storage directory before it is read or deleted, and image paths are
   always rebuilt from the validated `fileName`/`previewName` -
   `entry.path` is never trusted for deletion. In memory-only mode
   (section 4.7) none of these files is created: entries keep `text`,
   `bytes`, `previewBytes` and `previewPixbuf` in RAM instead.
   On start the index size is queried first: an index larger than 2 MiB is
   ignored and logged instead of being read and parsed on the main loop. The
   index and the three directory listings are read asynchronously. Entries
   whose files are missing are dropped, files not referenced by any entry
   are removed, and the list is trimmed to the configured limit. Because the
   history is limited by count, loading stops after the configured number of
   valid records (at most 100) and the rest of an oversized index is
   ignored. File and record names are validated explicitly (`SAFE_NAME` and
   a `.`/`..` rejection), and all filename sets use `Object.create(null)` so
   names such as `constructor` cannot collide with prototype properties. A
   version 1 history (0.2.0, full text inline) is migrated automatically:
   each text is written to `texts/` and the index is rewritten as version 2.
   Index saves are debounced by 400 ms and written atomically with
   `Gio.File.replace_contents_bytes_async()`, which replaces the file
   through a temporary file and a rename; a save requested while another
   write is in flight is repeated after it finishes, and a pending async
   write is cancelled when the store is destroyed. `flush()` writes a
   pending index synchronously (the index is small) when the last applet
   object is removed, so the latest state is on disk before the object goes
   away. `destroy()` cancels the debounce timer, queued jobs and in-flight
   index writes, bumps the generation so late callbacks are ignored, and
   drops all listeners. Entries removed by rotation or clearing have their
   text, original and preview files deleted asynchronously. The legacy 0.1.0
   session cache in `~/.cache/gemmifera@SirafimsBrain/` is cleaned at
   startup.
3. `applet.js` (`GemmiferaApplet`) extends `Applet.IconApplet`. Left click
   or the keybinding rebuilds and toggles `Applet.AppletPopupMenu`. The
   history box is inside an `St.ScrollView` (`NEVER`/`AUTOMATIC` policy)
   so long lists scroll; its max height is calculated from the monitor
   height. Text items use `entry.preview` from the index (a one-line
   ellipsized preview; the full text is never loaded to build the menu).
   Image items use a fixed 16:9 `St.Bin` of `thumbnailHeight` x
   `round(height * 16 / 9)` and load the cached preview with
   `St.TextureCache.load_image_from_file_async(previewPath, width, height)`
   which fits the image proportionally inside the box. A handle check
   prevents stale callbacks after a menu rebuild. History changes while the
   menu is open only mark it dirty (`_menuDirty`); the list is rebuilt on
   the next open instead of destroying items under the pointer or an active
   grab.
4. Panel count badges: `_createBadges()` replaces the icon box child with a
   non-filling centred `St.Bin` containing a square `St.Widget` with a
   `Clutter.FixedLayout`. The original `St.Icon` is placed at `(0, 0)`, and
   two non-reactive `St.Label` actors draw the text count at the top left
   and the image count at the top right. `_updateBadges()` recounts entries
   on every history change and on colour settings changes, hides a label
   when its count is zero, sets the configured colour (validated hex or
   `rgb()`/`rgba()`), bold font and a semi-transparent dark backing for
   legibility over any icon. The font size targets half the icon height
   (`round(iconSize * 0.5)`, 12 px for the 24 px panel icon) and is reduced
   in 1 px steps (minimum 8 px) only while both labels side by side would
   exceed the icon width; positions are calculated after the final font
   size, so the counts never overlap. `on_panel_height_changed()` and
   `on_panel_icon_size_changed(size)` update the square size, position and
   font after a panel resize or an icon size change.
5. Active entry marker: each `PopupBaseMenuItem` toggles Cinnamon's standard
   menu dot with `menuItem.setShowDot(active)` on its `active-changed`
   signal (hover or keyboard focus). The dot sits to the left of the item
   and is never read by `_restoreEntry()` or stored in the history.
6. Restoring an entry: text is read asynchronously with
   `History.readText()` (`load_contents_async()` on `texts/<textName>`), then
   `Clipboard.writeText()` calls `St.Clipboard.set_text()` inside
   `runOwnChange()`. Images are read asynchronously with
   `Clipboard.readFileAsync()` (`load_bytes_async()` on
   `originals/<fileName>`), then `Clipboard.writeImageBytes()` calls
   `St.Clipboard.set_content()` with the original MIME type and bytes inside
   `runOwnChange()`. The entry is promoted when the write happens and the
   self-generated `owner-changed` event is suppressed, so there is no second
   read or checksum. Read errors are logged and the menu is already closed.
   `on_applet_removed_from_panel()` also destroys the applet popup menu (it
   is added to `Main.uiGroup`), stops the watcher, destroys the preview
   actor and releases the shared history store.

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
  readable on light and dark icon areas. The font size targets half the
  icon height (12 px on the 24 px panel icon) and is reduced in 1 px steps
  (minimum 8 px) until both labels fit side by side; in the live session
  counts 2/2 rendered at 12 px and counts 13/2 at 11 px (label widths
  14 + 8 px on a 24 px icon).

### 4.3 Main-thread safety and asynchronous I/O (0.2.1)

Cinnamon JS runs in the same main loop as the compositor, so synchronous
work in an applet handler freezes the whole desktop. Version 0.2.0 performed
`GdkPixbuf.Pixbuf.new_from_stream()` (full-size decode) and
`scale_simple()` on the main thread, wrote image originals and the complete
index synchronously, read originals synchronously on restore, deleted files
synchronously, ran whitespace regexes over multi-megabyte texts for every
menu rebuild, and all of that ran inside the synchronous `owner-changed`
emission stack when Sabauda (or Gemmifera itself) wrote a screenshot to the
clipboard. Version 0.2.1 changes:

- image originals are written verbatim asynchronously with
  `replace_contents_bytes_async()` and never decoded at full resolution;
  the preview is decoded directly at thumbnail size with
  `GdkPixbuf.Pixbuf.new_from_stream_at_scale_async()` and finished with
  `new_from_stream_finish()` (the shared finish function for both stream
  loaders); original dimensions and format come from
  `GdkPixbuf.Pixbuf.get_file_info_async()`, which reads only the header,
  and the decode starts only after the format, dimension and pixel-count
  checks pass;
- text previews are built from the first 1024 characters only and stored
  in the index; menu rebuilds and index saves never touch full texts;
- full texts live in `texts/`, image originals in `originals/`, previews in
  `thumbnails/`; the index is version 2 and only keeps previews/metadata;
- index saves are debounced (400 ms), async and atomic through
  `replace_contents_bytes_async()`; an in-flight save triggers one more
  save when it finishes;
- restore reads (`load_contents_async`, `load_bytes_async`) and all deletes
  (`delete_async`) are asynchronous; reads for stale generations are dropped;
- startup loads the index, lists the storage directories and migrates
  version 1 texts asynchronously; orphan cleanup runs asynchronously;
- clipboard items are processed one at a time from a queue, so duplicate
  detection and arrival order stay correct while jobs finish out of order;
  each job has a monotonic `order` number and `_insertEntry()` inserts it at
  the matching position;
- SHA-256 is computed in 256 KiB chunks scheduled from
  `GLib.PRIORITY_DEFAULT_IDLE` callbacks via `new GLib.Checksum()` for
  payloads larger than one chunk (14.7 MB took about 105 ms un-chunked,
  about 1.7 ms per chunk when chunked);
- the self-write flag (`runOwnChange`) suppresses the synchronous
  `owner-changed` event caused by restoring an entry;
- `on_applet_removed_from_panel()` sets `_destroyed`, stops the watcher
  (invalidating in-flight reads), flushes the pending index, and history
  jobs ignore late callbacks from a cleared generation.

Measured in the live Cinnamon 6.6.9/X11 session (20 ms main-loop tick
timer, maximum gap while copying through `St.Clipboard.set_content`):
2560x1440 PNG of 14.7 MB - 119 ms before chunked hashing, 27.5 ms after;
3.25 MB text - 39 ms (includes UTF-8 decode and buffer copies);
`_rebuildMenu()` with a 2.48-million-character text entry in the history -
6-11 ms; index for 8 entries with full history - 2.2 KB. Residual
main-thread costs are the clipboard buffer copies (a few ms per megabyte),
the chunked hashing (about 2 ms per chunk) and
`St.Clipboard.set_text()`/`set_content()` on restore; image decoding is
done asynchronously by gdk-pixbuf inside the Cinnamon process, so the full
image is no longer decoded synchronously on the main loop.

### 4.4 Settings, tabs and keybinding

`settings-schema.json` uses a `layout` with three pages:

- **Settings** (page-general): History (`history-size`, `exclude-secrets`,
  `memory-only`, `clear-history`), Thumbnails (`thumbnail-height`) and
  Shortcuts (`key-toggle`).
- **Display** (page-display): "Counts on the panel icon"
  (`count-text-color`, `count-image-color`).
- **About** (page-about): `about-icon` (`AboutIcon.py` + `about.png`),
  `about-description` and `about-version` labels, matching the Sabauda
  About tab pattern.

Keys:

| Key | Type | Default | Purpose |
|---|---|---|---|
| `history-size` | spinbutton | `10` | maximum number of history entries, range 1-100; lowering it trims and deletes the oldest entries and their image files immediately |
| `exclude-secrets` | checkbox | `true` | when enabled, clipboard content whose MIME list contains a secret hint (`x-kde-passwordManagerHint`, `application/x-kde-passwordManagerHint`, `org.nspasteboard.ConcealedType`, `org.nspasteboard.TransientType`, or `ExcludeClipboardContentFromMonitorProcessing`) is neither read nor stored; the running watcher is updated immediately when the setting changes. Disable it to keep secrets in the history |
| `memory-only` | checkbox | `false` | when enabled, the history is kept only in RAM: no index, texts, originals or thumbnails are written to disk and all entries are lost when the Cinnamon process ends. Turning it on converts the current entries to memory and deletes their files plus `history.json`; turning it off writes the in-memory payloads back to disk (see section 4.7). The default keeps the persistent on-disk history |
| `clear-history` | custom | `0` | `ClearHistory.py`: button "Clear history" opens a warning `Gtk.MessageDialog` "Are you sure you want to clear the history?"; on Yes it writes a positive timestamp to the key through `JSONSettingsHandler.set_value()`, which updates the running applet via `org.Cinnamon.updateSetting`; zero/empty values (schema reset) are ignored by the applet |
| `thumbnail-height` | spinbutton | `64` | thumbnail height in pixels, 24-160, step 8; changing it while the menu is open rebuilds the history |
| `key-toggle` | keybinding | `<Super><Alt>v` | registered with `Main.keybindingManager.addXletHotKey(this, "gemmifera-toggle", ...)`; re-registered on setting changes and removed together with the applet |
| `count-text-color` | colorchooser | `#ffffff` | colour of the text-entry count at the top left of the panel icon |
| `count-image-color` | colorchooser | `#ffffff` | colour of the image-entry count at the top right of the panel icon |
| `about-icon` | custom | `""` | `AboutIcon.py` shows `about.png` |
| `about-description`, `about-version` | label | - | About tab text (Version 0.5.1) |

The custom widget receives the already translated `description` and
`tooltip` from `xlet-settings`; the confirmation dialog text is translated
inside `ClearHistory.py` with the spice gettext domain.

### 4.5 Localization

- Gettext domain is the UUID. `applet.js` binds the domain in `main()` and
  translates UI strings with `_()`; settings strings are extracted from
  `settings-schema.json`. `ClearHistory.py` loads the same UUID catalog for
  its confirmation dialog. Translations live only in
  `files/gemmifera@SirafimsBrain/po/`: the `.pot` template and one `.po`
  per shipped locale.
- Shipped locales (0.5.1), chosen from the most common localization
  languages across the `cinnamon-spices-applets` repository: English
  (source strings, the fallback when no catalog matches - there is no
  `en.po`), German (`de`), Spanish (`es`), French (`fr`), Russian (`ru`),
  Ukrainian (`uk`), Portuguese (`pt`) **and** Brazilian Portuguese
  (`pt_BR`, regional vocabulary differs: remover/excluir, guardado/salvo,
  rato/mouse), Dutch (`nl`), Italian (`it`), Traditional Chinese
  (`zh_TW`), Hungarian (`hu`), Japanese (`ja`), Korean (`ko`), Polish
  (`pl`) and Czech (`cs`). Every locale carries a translation of every
  msgid in the `.pot` (no fuzzy or empty entries); all files pass
  `msgfmt -c`. Plural-Forms headers are set per language even though the
  applet currently has no plural msgids.
- Module files use unique `gemmifera*` names because all applets share one
  `imports.searchPath` in the Cinnamon process: generic names such as
  `imports.lib.clipboard` can resolve to another applet's cached module
  (this was observed with Sabauda's `lib/` already loaded). The applet adds
  its own `lib` directory to `imports.searchPath` and imports
  `gemmiferaClipboard` / `gemmiferaHistory`.
- `cinnamon-xlet-makepot` is unavailable on the development machine because
  the Python `polib` module is missing, so the `.pot` is maintained
  manually and validated with `msgfmt -c` and `validate-spice`.

### 4.6 Hardening (0.3.1)

- Secret filtering: `ClipboardWatcher` checks the MIME list before reading
  any data and skips content with password-manager hints while the
  `exclude-secrets` setting is enabled (default `true`). The setting is
  applied to the running watcher immediately.
- Private storage: every stored file is created with
  `Gio.FileCreateFlags.PRIVATE` (mode `0600`) in directories created with
  mode `0700`.
- Bounded queue and memory: `addText()` builds the preview and length when
  the item is enqueued, so the queue keeps one byte payload and not a second
  copy of a large string. The pending queue is capped at 20 jobs; items
  beyond that are skipped with a log message.
- Safe names and dictionaries: `_isSafeName()` rejects `.` and `..` in
  addition to the character whitelist, and all filename sets
  (`originals`, `thumbnails`, `texts`, keep sets, `_activeFiles`) use
  `Object.create(null)` so names like `constructor` or `toString` cannot
  collide with prototype properties.
- Bounded index loading: the index file size is checked before reading
  (over 2 MiB is ignored) and record processing stops at the configured
  entry limit, which matches the count-based history design (maximum 100
  entries).
- Image input checks: the `image/*` fallback was removed, the file header
  is checked for SVG and dimensions before the preview decode starts, and
  images over 40 million pixels are rejected.
- Cleanup: chunked `GLib.Checksum` objects are freed, cancellation checks
  stop chunked hashing and migration after `destroy()`, and the shared
  store cancels a pending index write before the synchronous final flush.

### 4.7 Memory-only mode, pin and per-entry delete (0.4.1)

- `memory-only` setting (checkbox, default `false` = persistent disk mode).
  `History.setMemoryOnly()` switches at runtime and converts the current
  entries one at a time in the background, guarded by a storage generation
  counter so a flip during conversion aborts the remaining steps instead of
  mixing the two sides:
  - disk -> memory: each entry's payload is loaded into RAM (`text` for
    text entries; original `bytes`, `previewBytes` and the decoded
    `previewPixbuf` for images), then its file names are dropped. When all
    entries are converted the three storage directories are cleaned and
    `history.json` is deleted. No index save is ever scheduled in this
    mode (`_scheduleSave()`/`flush()` are no-ops).
  - memory -> disk: `_persistEntryAsync()` writes each payload with a fresh
    UUID name and attaches `textName`/`fileName`/`previewName`/`path`/
    `previewPath`; on failure the payload stays in memory so the entry keeps
    working. Index saves resume afterwards.
  Entries added while a mode flip is in flight are normalised at finish
  time (a disk add finishing in memory mode deletes its just-written files
  and keeps the payloads; a memory add finishing in disk mode persists
  itself in the background). Per entry, reads branch on the payload that is
  actually present (`readText()`, `readImageBytes()`), so mixed entries
  during conversion stay readable throughout.
- Memory-only images never touch a file: the header is probed with a
  `GdkPixbuf.PixbufLoader` fed in 256 KiB idle chunks (`get_pixbuf()`
  returns null until `close()` on the installed gdk-pixbuf, so dimensions
  are taken after the last chunk; the SVG and 40-megapixel checks run
  before the preview decode exactly like the disk path). Menu thumbnails
  and the hover preview for such entries are drawn from `previewPixbuf`
  with `Clutter.Image.set_bytes()` in `_actorFromPixbuf()` - this St build
  has no `TextureCache.load_image_from_bytes` API, only the file variant.
- Pin: `History.setPinned()`/`togglePinned()` set `entry.pinned`. `_trim()`
  always removes the oldest non-pinned entry, so pinned entries survive
  rotation and lowering the history size; if every entry is pinned the
  history stays above the limit until the user unpins or deletes entries.
  The flag is an optional `pinned: true` field in index version 2 records
  (written only when set, ignored by older builds).
- Delete one entry: `History.removeEntry()` splices the entry out, unlinks
  its files (rebuilt from safe names) or drops its in-memory payloads, and
  notifies listeners. Both actions are `St.Button`s ("Pin"/"Unpin",
  "Delete") inside each menu item; the buttons handle their own press
  events, so they do not restore the entry underneath. Pin rebuilds the
  open menu to refresh the label; Delete closes the menu.
- Restore race hardening: `_restoreEntry()` checks `History.contains()`
  before starting and again after every async read, before `promote()`;
  `readText()` returns null and `readImageBytes()` reports an error for an
  entry that rotation, a clear or a delete already removed (the open menu
  is only marked dirty in that case, so stale items can still be clicked).
  Success and failure are reported with `Main.notify()` ("Clipboard entry
  restored" / "Could not restore clipboard entry") in addition to logging.
- Orphan cleanup: after a failed text/image write, `_cleanOrphanFilesAsync()`
  removes files no current entry references (files still being written by
  queued jobs stay protected through `_activeFiles`).
- Text bytes from the clipboard are decoded with `TextDecoder("utf-8")`
  when available (both `gemmiferaClipboard.js` and `gemmiferaHistory.js`)
  instead of bare `ByteArray.toString`, so non-UTF-8 legacy payloads
  degrade to replacement characters rather than runtime-dependent garbage.
  The stored bytes/restore path are unchanged.

## 5. Limitations and design decisions

- History persists between Cinnamon sessions under
  `~/.local/share/gemmifera@SirafimsBrain/` (`history.json`, `texts/`,
  `originals/`, `thumbnails/`). Text clipboard content and image files
  therefore remain on disk in a private (mode `0700`) user directory with
  files created as mode `0600` until rotated out or cleared. Applet removal
  no longer deletes history. The `memory-only` setting (default off) keeps
  the same history in RAM only instead: nothing is written to disk, turning
  it on deletes the stored files and index, and all entries are lost when
  Cinnamon exits. There is no at-rest encryption in disk mode; the private
  directory permissions plus the memory-only option are the whole
  protection, so treat the data directory like unsynced shell history.
- `history.json` (version 2) stores text previews and image metadata only;
  full texts, image originals and thumbnails are separate files in separate
  directories. Text bytes and image originals are copied from the clipboard
  without re-encoding; previews are fitted PNG files generated with
  `GdkPixbuf`. Version 1 indexes are migrated automatically on startup.
- Image decoding and PNG encoding of the small preview are done
  asynchronously by gdk-pixbuf inside the Cinnamon process; the remaining
  main-thread work is limited to small buffer copies, chunked hashing and
  clipboard writes.
- Image clipboard data is capped at 32 MiB and text at 4 MiB per entry.
  Items that reach the limit (read limit + 1 bytes) are skipped with a log
  message and are never stored truncated.
- Only the whitelisted raster image MIME types are accepted; SVG and
  unknown `image/*` formats are ignored. Before decoding, the header is
  checked: SVG formats are rejected and images over 40 million pixels
  (for example a compressed image bomb) are skipped.
- Secrets marked by password managers are ignored while `exclude-secrets`
  is enabled (the default). The filter relies on MIME hints set by the
  source application; browser extensions usually do not set them, so the
  option does not see secrets copied from browsers.
  **Recorded follow-up (not implemented in 0.4.1, separate task):**
  stronger secret handling was recommended by a 2026-12-23 code review -
  an optional rule such as "never store text shorter than N characters" or
  matching a user regex, an explicit UI warning that browser passwords
  usually carry no secret MIME hint, and optionally `libsecret`-backed
  encryption at rest. Deliberately out of scope here; the available
  mitigations today are `exclude-secrets` (MIME hints only) and
  `memory-only` (nothing on disk).
- The restore path writes one MIME type only because
  `St.Clipboard.set_content` creates a memory selection source with one
  MIME type; multi-format clipboard entries (for example text + HTML) are
  not restored as multi-format. `Meta.Selection` does not report the source
  application, so filtering by source application is not possible.
- The applet declares `max-instances: 1`; the shared `History` store with
  reference counting also keeps a reloading applet object and a new one
  from writing the same files at the same time.
- Only the `CLIPBOARD` selection is tracked; `PRIMARY` and DND are ignored.
- Unsupported clipboard formats (files, rich HTML-only content, etc.) are
  ignored. If a source offers both text and image, the image is preferred.
- Preview width is the fixed 16:9 width derived from the 100 px height
  (178 px); the requirement explicitly allows a fixed width when automatic
  per-image width would add too much code.
- History size is configurable (default 10, maximum 100 entries total, not
  per type). When the limit is reached the oldest entries are removed and
  their image originals and previews are deleted. Pinned entries are exempt
  from rotation and can push the history above the configured limit; one
  entry can also be removed at any time with the Delete button in its menu
  row.
- Left-click/right-click race on the panel icon (owner observation,
  2026-12-23; not reproduced during the 0.4.1 work): Cinnamon's base
  `Applet._onButtonPressEvent` handles button 1 by calling
  `on_applet_clicked()` and button 3 by toggling the applet context menu,
  in the same event dispatch, while both menus share the `PopupMenuManager`
  pointer grab. Rapid or overlapping left+right clicks can therefore race
  two menu toggles and were reported to hang Cinnamon. Gemmifera now
  serializes its own toggles (busy flag, 250 ms debounce, the context menu
  is closed with `close(true)` before the history menu opens, and
  right-clicks within 300 ms of a Gemmifera toggle are swallowed), but the
  base-class dispatch itself is outside the applet: if a hang still
  reproduces on Cinnamon 6.6/X11, the next step is a live reproduction with
  slow-motion clicking and a `journalctl`/glass.log capture, not more
  guessing in the applet. The hotkey path shares `_toggleMenu()` and the
  same protection.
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
side, instance 16), and every `po/*.po` is compiled into
`~/.local/share/locale/<lang>/LC_MESSAGES/gemmifera@SirafimsBrain.mo`.
Cinnamon is restarted with `org.Cinnamon.RestartCinnamon true` after
changes to JS, settings or translations.

Checks on the final sources:

| Check | Result |
|---|---|
| upstream `validate-spice gemmifera@SirafimsBrain` | `No errors found. Everything looks good.` (exit 0) |
| `node --check` on `applet.js`, `lib/gemmiferaClipboard.js`, `lib/gemmiferaHistory.js` | passed |
| `python3 -m py_compile` on `AboutIcon.py`, `ClearHistory.py` | passed |
| `msgfmt -c` on every `po/*.po` (0.5.1: de, es, fr, ru, uk, pt, pt_BR, nl, it, zh_TW, hu, ja, ko, pl, cs); `python3 -m json.tool` on metadata and schema | valid, no fuzzy/empty entries |
| compiled-catalog spot checks (0.5.1) | `gettext` lookup in the compiled `de`/`ja`/`pt_BR` catalogs returned the translated "Clipboard history" strings |
| `xlet-settings applet gemmifera@SirafimsBrain` (tabs Settings, Display, About) | opens with all tabs and widgets, no stderr errors |
| Cinnamon restart and applet load | no Gemmifera/TypeError errors in `~/.xsession-errors` |
| standalone `cjs` tests of `History` with an isolated `XDG_DATA_HOME` (0.2.1) | 21/21 checks passed: v1 migration, index v2 previews only, chunked SHA-256 equals full SHA-256, duplicate dedup, queue order, verbatim text/image bytes, 284x160 preview, limit trim, reload, clear |
| standalone `cjs` tests of `History` and `ClipboardWatcher` (0.3.1) | 13/13 History checks and 7/7 ClipboardWatcher checks passed: shared store and ref count, synchronous flush on destroy, file mode `0600`, SVG rejection, bad index names, >2 MiB index ignored, secret hint skipped, option off keeps secret, no `image/*` fallback, oversized text skipped |
| standalone `cjs` tests of `History` (0.4.1) | 28/28 checks passed: UUID names, pin/trim, removeEntry, disk<->memory-only conversions, memory-only image add through `PixbufLoader` (details in the live results below) |

Live test results in Cinnamon 6.6.9 / X11 (2026-12-23, 0.5.1):

- Localization (0.5.1): all 15 shipped catalogs (de, es, fr, ru, uk, pt,
  pt_BR, nl, it, zh_TW, hu, ja, ko, pl, cs) compiled into
  `~/.local/share/locale/<lang>/LC_MESSAGES/`; Cinnamon restarted and the
  applet loaded with no Gemmifera errors. Catalog spot checks returned the
  translated strings for de/ja/pt_BR/zh_TW/ru and the English fallback for
  `en`. Native-speaker review of the new translations is still advisable;
  they were produced from the English source strings for this release.

Live test results in Cinnamon 6.6.9 / X11 (2026-12-23, 0.4.1):

- Restart load: dev symlink installed, `ru.po` recompiled, Cinnamon
  restarted via `org.Cinnamon.RestartCinnamon`; the applet loaded and
  logged `clipboard monitoring started through Meta.Selection` with no
  Gemmifera errors in `~/.xsession-errors`. The user settings file gained
  `memory-only` with the schema default `false` (existing user values,
  including `exclude-secrets`, untouched).
- Standalone `cjs` tests of `History` with an isolated `XDG_DATA_HOME`
  (0.4.1): 28/28 checks passed - UUID file names for texts/images/thumbnails,
  verbatim image bytes, pin surviving trim while the oldest unpinned entry
  is removed, `removeEntry()`/`contains()` and null reads for removed
  entries, disk -> memory conversion (payloads in RAM, `history.json`
  deleted, no new index on add), memory -> disk conversion (UUID names
  assigned, index rewritten, text round-trip), and a memory-only image add
  (dimensions probed through `PixbufLoader`, preview pixbuf and bytes kept,
  no file names).
- Not yet verified live: memory-only/pin/delete button behaviour in the
  open menu, the left/right-click race (see section 5), and Cinnamon
  6.8/Wayland. The user's own `exclude-secrets` value is currently `false`,
  so the empty-menu secret hint was not visible in this load.

Live test results in Cinnamon 6.6.9 / X11 (2026-12-23, 0.3.1):

- Restart load: settings upgraded for `exclude-secrets`, applet loaded in
  14 ms with no errors in `~/.xsession-errors`; runtime state showed
  `excludeSecrets = true`, watcher `_excludeSecrets = true`, one shared
  history listener, limit 10 and the store not destroyed. The settings
  window with the new checkbox was not opened visually.

Live test results in Cinnamon 6.6.9 / X11 (2026-12-23, 0.2.1):

- Migration and startup: the existing version 1 index (4 text entries,
  including the 6.9 KB prompt text) was migrated on restart to version 2;
  `texts/` received 4 files, `history.json` shrank to 11 text previews only
  and the applet loaded in 14 ms with no errors in `~/.xsession-errors`.
- Main-loop responsiveness: a 20 ms tick timer measured the maximum gap
  while copying through `St.Clipboard.set_content` (memory selection source,
  the Sabauda path). A 2560x1440 PNG of 14.7 MB: `set_content()` returned in
  9-20 ms and the maximum main-loop gap was 119 ms before chunked hashing
  and 27.5 ms after; the history got the image 2560x1440, the original file
  kept the exact 14,773,224 bytes and the preview was 127 KB / 284x160.
  A 3.25 MB text: `set_content()` returned in 4.2 ms and the maximum gap was
  39 ms; the stored text file was 3,255,015 bytes verbatim, the index stayed
  at 2.2 KB and `_rebuildMenu()` took 6-11 ms with the 2.48-million-character
  entry in the history.
- Restore: restoring the 3.25 MB text put exactly 3,255,015 bytes on the
  clipboard (`BIG-TEXT-START ...`); restoring an image put bytes whose
  SHA-256 matched the stored original (`ab2071cc...`); in both cases the
  watcher generation stayed unchanged, so the self-generated `owner-changed`
  event was suppressed and the entry was not re-read; the restored image
  moved to the top of the history.
- Panel count font: at count 2/2 the label style was 12 px (half of the
  24 px icon); at 13 texts / 2 images the font shrank to 11 px with label
  widths 14 + 8 px, positions 0 and 16, no overlap; opening the menu through
  `_toggleMenu()` took 41 ms and the menu opened.
- Clear history and settings: `clear-history` positive timestamp (the exact
  settings-file path used by `updateSetting`) emptied the history, removed
  all `texts/`, `originals/` and `thumbnails/` files, hid both badges and
  logged `Gemmifera: clipboard history cleared from settings`; resetting the
  key to 0 did not clear anything. Settings were restored to `history-size`
  10, `clear-history` 0, `thumbnail-height` 48 and white count colours.
  `screenshot.png` remains the real 0.2.0 capture; the only visible 0.2.1
  difference is the larger count-digit font on the panel icon.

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
