# Gemmifera - technical documentation

> Status: **persistent or memory-only history, pin/delete per entry,
> hardened storage, clipboard content-type handling for text, images,
> copied files/links and opt-in opaque formats, 16-language localization,
> single-menu mutual exclusion with a guarded hover-switch block (1.0.0
> release).**
> A native Cinnamon clipboard history applet. It
> monitors clipboard owner changes and reads clipboard data through
> Cinnamon/Muffin's `Meta.Selection`, classifies each change (secret hint,
> copied files, raster image, text, opaque format) with normalized MIME
> comparison, keeps entries in a
> history (persistent on disk by default, or in RAM only when the
> "Keep history only in memory" setting is enabled), writes a chosen entry
> back through `St.Clipboard` (text as stored bytes, files always as
> "copy", images always offered as PNG), renders 16:9 fitted thumbnails and a hover
> preview panel, marks the active menu entry with a Cinnamon menu dot, and
> shows the number of text and image entries over the panel icon. Settings
> are grouped into Settings, Display and About tabs, including a
> configurable history size, per-type capture toggles, a confirmed "Clear history" button and count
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
tracks changes in the `CLIPBOARD` selection, keeps the recent text, image,
copied-files/links and (opt-in) other-format entries in a persistent
history, and lets the user restore any entry from a left-click popup menu.
Sixteen-by-nine image thumbnails are shown in the
list and a larger preview panel opens to the right of an image entry on
hover. The non-image entry count (text, files, other formats) is drawn at
the top-left and the image entry count at the top-right corner of the panel
icon. The history menu and the applet context menu are mutually exclusive
and keep exactly one modal grab, so they cannot fight over the grab and
hang Cinnamon (section 4.9). The active menu item gets a standard
Cinnamon menu dot on its left. It targets Cinnamon 6.6 on LMDE 7 and is
written for forward migration to Cinnamon 6.8 on both X11 and Wayland.

## 2. Identity

| Item | Value |
|---|---|
| UUID (directory names everywhere) | `gemmifera@SirafimsBrain` |
| Display name (`metadata.json:name`) | `Gemmifera` |
| Author (`info.json:author`, GitHub user) | `SirafimsBrain` |
| Version (`metadata.json:version`) | `1.0.0` (release; bump rules: see repo `AGENTS.md`) |
| License | GPLv3 (repo root `LICENSE`; a copy is shipped in `files/gemmifera@SirafimsBrain/LICENSE`) |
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

- The 1.0.0 release declares `"cinnamon-version": ["6.6"]` in
  `metadata.json`, because only Cinnamon 6.6/X11 has been tested. Cinnamon
  6.8 has not been tested yet; it is the forward-compatibility target and
  will be added to `cinnamon-version` only after testing in a 6.8 session
  (including Wayland).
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
   are ignored), reads    `get_mimetypes()` and classifies the list with
   `_classifyMimes()` (section 4.8): secret hints
   (`x-kde-passwordManagerHint`, `application/x-kde-passwordManagerHint`,
   `org.nspasteboard.ConcealedType`, `org.nspasteboard.TransientType` and any
   MIME containing `ExcludeClipboardContentFromMonitorProcessing`, checked
   first when `exclude-secrets` is enabled; matching content is not read and
   not stored), then copied files (`x-special/gnome-copied-files`, then
   `text/uri-list`), then a raster image MIME, then text, then - only with
   the opt-in `capture-other` setting - an opaque MIME (`text/html`,
   `application/xhtml+xml`, `image/svg+xml`, `application/json`,
   `text/csv`, `text/calendar`). Classification compares the normalized base
   MIME (before `;`, trimmed, lower-cased, so `text/plain; charset=utf-8` and
   `TEXT/PLAIN` match) while `transfer_async()` always receives the original
   string from `get_mimetypes()`. The image candidate list (`image/png`,
   `image/jpeg`, `image/webp`, `image/bmp`, `image/tiff`, `image/gif`) is
   intersected with the MIME types the installed `GdkPixbuf` loaders really
   provide (`Pixbuf.get_formats()`), so formats without a loader on this
   system are never accepted only to be lost at preview decode; there is no
   `image/*` fallback, so SVG reaches the loader only as opaque bytes, never
   as a decoded preview. Service targets (`TARGETS`, `TIMESTAMP`,
   `MULTIPLE`, `SAVE_TARGETS`, `DELETE`, `INSERT_PROPERTY`,
   `INSERT_SELECTION`) never classify as content, and unsupported content is
   logged once per distinct MIME set instead of disappearing silently. Data
   is read with `transfer_async()` into a resizable `Gio.MemoryOutputStream`;
   limits are 32 MiB for images and 4 MiB for text, file lists and opaque
   payloads. The transfer requests limit + 1 bytes and an item that reaches
   the extra byte is skipped with a log message instead of being stored
   truncated. Text is decoded strictly as UTF-8 first, then as windows-1252
   for legacy single-byte sources (the stored bytes are then replaced by
   their UTF-8 re-encoding, so they always match the decoded string), and
   whitespace-only text is not stored. A `cut` copied-files payload is kept
   as an entry but normalized to `copy` at capture time. `runOwnChange()`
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
     the clipboard UTF-8 bytes; since 0.6.1 also copied-file lists
     (`files-<uuid>.txt`, normalized to `copy` with one URI per line) and
     opaque payloads (`blob-<uuid>.bin`, bytes verbatim under their stored
     MIME, never decoded or rendered). Their index records use the same
     `textName`/`preview`/`length`/`checksum` fields (`length` is the URI
     count for files and the byte count for opaque entries) and add the
     stored `mime`; index version stays 2 and older builds simply skip the
     unknown record kinds;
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
   and the image count at the top right (since 0.6.1 the top-left count
   covers every non-image entry - text, files and opaque - because the
   icon has room for only two counts). `_updateBadges()` recounts entries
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
6. Restoring an entry: text payload bytes are read asynchronously with
   `History.readTextBytes()` (`load_bytes_async()` on `texts/<textName>`),
   then `Clipboard.writeTextBytes()` calls
   `St.Clipboard.set_content("text/plain;charset=utf-8", ...)` inside
   `runOwnChange()` - the stored bytes, including any embedded NUL, survive
   what `set_text()` would cut at `strlen`. Files entries are read with
   `History.readFiles()`, `file://` URIs are checked with
   `Gio.File.query_info_async()` first (missing files are reported with a
   notification and skipped, and the restore aborts when none exist), and
   the survivors are written back always as `copy` with
   `Clipboard.writeFiles()`. Opaque entries are read with
   `History.readOpaqueBytes()` and written back verbatim under their stored
   MIME. Images are read asynchronously with `History.readImageBytes()`
   (`load_bytes_async()` on `originals/<fileName>`) and then
   `Clipboard.writeImageAsPng()` offers them as `image/png`: the pixbuf is
   decoded with `new_from_stream_async()` and re-encoded with
   `save_to_streamv_async(stream, "png", ...)` (in this cjs build there is
   no `save_to_streamv_finish`, so the encoded bytes are collected by
   closing and stealing the memory stream - verified live 2026-12-24); on
   any conversion failure the original bytes and MIME are offered instead.
   The stored image original itself always stays verbatim. The entry is
   promoted when the write happens and the self-generated `owner-changed`
   event is suppressed, so there is no second read or checksum. Read errors
   are logged and the menu is already closed.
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
  `capture-text`, `capture-images`, `capture-files`, `capture-other`,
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
| `capture-text` | checkbox | `true` | when disabled, text clipboard content is classified but not stored; the running watcher is updated immediately (0.6.1) |
| `capture-images` | checkbox | `true` | when disabled, image clipboard content is not stored; the running watcher is updated immediately (0.6.1) |
| `capture-files` | checkbox | `true` | when disabled, copied files (`x-special/gnome-copied-files`) and `text/uri-list` content is not stored; the running watcher is updated immediately (0.6.1) |
| `capture-other` | checkbox | `false` | opt-in opaque capture (0.6.1): enables storing self-contained formats verbatim (`text/html`, `application/xhtml+xml`, `image/svg+xml`, `application/json`, `text/csv`, `text/calendar`) and restoring them under the same MIME; they are never decoded or rendered. Application-private formats stay ignored |
| `memory-only` | checkbox | `false` | when enabled, the history is kept only in RAM: no index, texts, originals or thumbnails are written to disk and all entries are lost when the Cinnamon process ends. Turning it on converts the current entries to memory and deletes their files plus `history.json`; turning it off writes the in-memory payloads back to disk (see section 4.7). The default keeps the persistent on-disk history |
| `clear-history` | custom | `0` | `ClearHistory.py`: button "Clear history" opens a warning `Gtk.MessageDialog` "Are you sure you want to clear the history?"; on Yes it writes a positive timestamp to the key through `JSONSettingsHandler.set_value()`, which updates the running applet via `org.Cinnamon.updateSetting`; zero/empty values (schema reset) are ignored by the applet |
| `thumbnail-height` | spinbutton | `64` | thumbnail height in pixels, 24-160, step 8; changing it while the menu is open rebuilds the history |
| `key-toggle` | keybinding | `<Super><Alt>v` | registered with `Main.keybindingManager.addXletHotKey(this, "gemmifera-toggle", ...)`; re-registered on setting changes and removed together with the applet |
| `count-text-color` | colorchooser | `#ffffff` | colour of the non-image entry count (text, files, other formats) at the top left of the panel icon |
| `count-image-color` | colorchooser | `#ffffff` | colour of the image-entry count at the top right of the panel icon |
| `about-icon` | custom | `""` | `AboutIcon.py` shows `about.png` |
| `about-description`, `about-version` | label | - | About tab text (Version 1.0.0) |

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

### 4.8 Clipboard content types: behaviour, review findings and 0.6.1 changes

On 2026-12-24 an external review of the 0.5.1 code (`lib/gemmiferaClipboard.js`
`_capture()`) listed how copied content of other types behaves: files copied
in Nemo were stored as plain text (the `x-special/gnome-copied-files` MIME was
ignored, so pasting back produced paths, not files), `cut` semantics were
lost, bare `text/uri-list` was ignored, formatted text kept only its plain
form, HTML-only and SVG content was ignored (SVG with a text alternative
stored the XML as text), every non-whitelisted raster format was accepted
even without an installed loader (webp on a minimal system), restored images
kept their original MIME (jpeg/tiff offers are rejected by many targets),
restored text went through `St.Clipboard.set_text()` and was cut at an
embedded NUL, restored text was not offered as plain `text/plain`/`STRING`
(only `text/plain;charset=utf-8`/`UTF8_STRING` - a `St.Clipboard`/Muffin
platform limitation, documented in section 5), whitespace-only text produced
empty menu rows, legacy `STRING` payloads decoded as lossy UTF-8, unsupported
types vanished without a log line, and previews could carry control/bidi
characters. The panel badges counted every non-text entry as an image.

The following was implemented in 0.6.1 (all with standard Cinnamon/Muffin,
GdkPixbuf and GIO APIs only; no new dependencies):

- **One classifier** (`_classifyMimes()` in `gemmiferaClipboard.js`), order:
  secret hint -> copied files / uri-list -> raster image -> text -> opaque
  (opt-in) -> unsupported (logged once per MIME set). Classification uses the
  normalized base MIME; `transfer_async()` keeps the original string.
  Service targets never become content.
- **Copied files and links** (`capture-files`, default on): Nemo `copy` and
  `cut` payloads and bare `text/uri-list` are stored as a `files` entry
  (URI list in `texts/files-<uuid>.txt`, preview = first display name or the
  full first link). Restoring always writes `copy` - a remembered `cut`
  never moves files later - after an async existence check of every
  `file://` URI (missing ones are notified as "%d files are no longer
  available" and skipped; non-file links are kept unchecked). Menu label:
  "%d files: %s".
- **Images**: the accepted MIME list is dynamic - candidates intersected
  with `GdkPixbuf.Pixbuf.get_formats()` on this system. The stored original
  stays verbatim (existing project decision), but restoring offers
  `image/png` (async decode + `save_to_streamv_async`; this cjs build has no
  `save_to_streamv_finish`, see section 4.1 point 6), falling back to the
  original MIME on conversion failure.
- **Text**: strict UTF-8 decode with windows-1252 fallback for legacy
  single-byte payloads (stored bytes are then the UTF-8 re-encoding, so
  storage and decoded string cannot diverge), whitespace-only text is
  skipped, previews strip C0/C1 controls and bidi overrides
  (U+202A-U+202E, U+2066-U+2069, U+200E/U+200F, BOM) before display (the
  stored payload is untouched, and previews are plain `St.Label` text,
  never markup), and restoring writes the stored bytes with
  `set_content("text/plain;charset=utf-8", ...)` instead of `set_text()`.
- **Opaque formats** (`capture-other`, default off): `text/html`,
  `application/xhtml+xml`, `image/svg+xml`, `application/json`, `text/csv`
  and `text/calendar` are stored verbatim (`texts/blob-<uuid>.bin`) and
  restored under the same MIME, never decoded or rendered. The menu label is
  "<mime> — <sanitized preview sample>". Application-private formats
  (`application/x-libreoffice-*`, `application/x-qt-image`, GIMP tiles, ...)
  stay ignored: they describe the source process state and are meaningless
  after it closes. Rich text that also offers plain text still stores the
  plain text by default (image > files > text > opaque order); enabling
  `capture-other` does not change that precedence, it only rescues content
  that would otherwise be dropped entirely.
- **Capture toggles** `capture-text` / `capture-images` / `capture-files`
  (default on) and `capture-other` (default off) in the History settings
  section, applied to the running watcher immediately. Panel badges: the
  top-left count now covers all non-image entries; the top-right count
  covers only images.
- **Bug found by the new tests**: orphan cleanup could delete a file that a
  job had just written while the index was still loading, because the keep
  set was a snapshot taken before the async directory listing. Entries
  added during load (reproduced with a `files` entry in the standalone
  tests) lost their payload file. `_cleanDirectoryAsync()` now re-checks,
  at delete time, whether any current entry still references the name.

Deliberately **not** implemented in 0.6.1, recorded here instead of being
left half-done:

- **`PRIMARY` selection tracking** (review item 8): `Meta.Selection` exposes
  it, but mouse-selection events arrive in floods. If it is ever added it
  needs its own default-off toggle, throttling and a separate short
  history so selections cannot evict the main clipboard history. The
  watcher still connects only to `SELECTION_CLIPBOARD`.
- **Multi-format restore** (review item 9): `St.Clipboard` offers exactly
  one MIME per restore. Offering several at once would need a custom
  `Meta.SelectionSourceMemory` subclass (public API, the same one
  `St.Clipboard` uses internally) handed to `selection.set_owner()`, and
  subclassing GObject vfuncs from cjs is unverified on 6.6 and untested on
  6.8/Wayland. Not prototyped in 0.6.1; treat restored entries as
  single-format (section 5).
- **Secrets beyond MIME hints**: deferred by project decision on 2026-12-24
  until the main clipboard-type work is finished (this release). The
  existing `exclude-secrets` hint filter is unchanged; the stronger
  follow-ups recorded in section 5 (length/regex rules, UI warning about
  browser passwords, encryption at rest) stay open and must not be worked
  on ahead of them.
- **Skip notifications**: oversize and unsupported content is logged (once
  per unsupported MIME set) but not notified, to avoid popup spam from
  rapidly changing clipboards in an RDP/X11 session; the per-type capture
  toggles cover the "do not store this" need. Revisit only with a
  throttled, opt-in notification setting.

### 4.9 Menu race on the panel icon: root cause and fix (2026-12-24)

Reported sequence: hover the applet icon, right-click to open the applet
context menu ("Settings..."), the context menu opens and the history menu
immediately opens instead/on top; on another machine the same sequence
hung Cinnamon until it was restarted.

Reproduced live in the RDP X11 session by simulating the click with XTest
(pointer warp to the icon at the panel, button 3 press, small pointer move
while held, release). A plain right-click without motion did **not**
reproduce it; the move (or, with a real mouse/RDP client, ordinary
micro-motion and redundant absolute-position updates) is essential. With
temporary logging the sequence was:

```text
press button=3
context-menu open=true
context-menu open=false
history-menu open=true   stack: open() <- _changeMenu() <- _onMenuSourceEnter()
release button=3
```

Root cause: `Applet` gives each applet one `PopupMenuManager`
(`this._menuManager`), and both the history popup and the applet context
menu are registered with it (`addMenu()` in the base constructor for the
context menu, in `GemmiferaApplet` for the history menu) with the **same
source actor** (the applet actor). When a menu is added, the manager
connects `enter-event` and `key-focus-in` on the source actor to
`_onMenuSourceEnter(menu)`, which - while any menu of that manager holds
the modal grab - calls `_changeMenu()` for the entered menu: close the
active menu, open the entered one. That is intended for hover-switching
between menus of *different* sources. With a shared source, every
re-entry of the pointer into the icon (moving between its child actors
bubbles `enter-event` to the applet actor) runs both handlers: the active
menu's handler returns early, the other menu's handler switches to it.

A second path existed without any motion: with the history menu open, a
right-click press is not consumed by the manager (the press is *on* the
active menu's source actor), reaches `Applet._onButtonPressEvent()`, and
toggles the context menu open directly - `PopupMenu.open()` does not
close the previously active menu, only `_changeMenu()` does. Both menus
were then open over one grab; closing the context menu afterwards dropped
the grab (`grabbed=false`) under the still-open history menu. Two menus
fighting over the modal grab is the state reported to hang Cinnamon on
the other machine.

Fix, all inside `applet.js` (no Cinnamon/Muffin change):

1. After registering the history menu, the manager's source-actor
   `enter-event` and `key-focus-in` handlers are disconnected
   (`manager._signals.disconnect("enter-event", this.actor)` and the
   same for `key-focus-in`). This uses the manager's chosen
   `SignalManager` instead of raw signal ids; the grab, captured-event
   outside-click closing and press handling are untouched.
2. Independent second guard (0.6.2): `manager._changeMenu` on this
   applet's own manager instance is replaced with a no-op. A grep of the
   installed Cinnamon 6.6 `js/ui/` shows `_changeMenu()` has exactly one
   caller, `_onMenuSourceEnter()` (the only hover-switch path), and the
   bound `_onMenuSourceEnter` handler resolves `this._changeMenu` at call
   time. Therefore, even if a future Cinnamon renames the internal
   `SignalManager` store (or the disconnect throws and is logged), the
   hover-switch still cannot run. Each step has its own try/catch and
   logs a failure instead of aborting the constructor.
3. Mutual exclusion at open time: each menu's `open-state-changed`
   handler closes the other menu. The manager's handler (connected by
   `addMenu()` before ours) has already made the opening menu the active
   one and keeps the grab when the other menu is closed from ours, so
   switching menus does not flap the modal grab.
4. The toggle serialization in `_toggleMenu()` (busy flag, 250 ms
   debounce, close context before opening history) and the 300 ms
   right-click swallow in `_onButtonPressEvent()` stay as secondary
   guards for rapid left/right/hotkey sequences. `_lastToggleAt` starts at
   `-1000000`, so the very first right-click is never swallowed.

Regression analysis of every path that can open or close the two menus
(0.6.2):

- **Left click** (`Applet._onButtonPressEvent` -> `on_applet_clicked` ->
  `_toggleMenu()`): if the context menu is open the base class closes it
  first (manager pops its modal grab); `_toggleMenu()` then rebuilds and
  opens the history menu (manager pushes one modal grab). One grab.
- **Right click** (base class toggles `_applet_context_menu`): the manager
  handler makes the context menu active (grab stays held if the history
  menu was open), then our context `open-state-changed` handler closes the
  history menu; the history close runs with `menu != _activeMenu`, so the
  manager does not pop the grab. One menu, one grab.
- **Pointer movement, `enter-event` or `key-focus-in` over the icon while
  a menu is open**: the two source-actor handlers are disconnected and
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

Verified live after the fix in the RDP session (XTest clicks on the real
panel icon, menu/grab state read back through LookingGlass `Eval`;
Cinnamon stayed responsive throughout, no restart needed): right-click
with a move during the hold (the original repro) leaves only the context
menu open; moving the pointer around the icon afterwards does not switch
menus; left-click opens history and hovering does not switch to the
context menu; left-then-right switches cleanly history -> context ->
closed with exactly one grab at each step; right-then-left switches
context -> history; clicking "Settings..." in the context menu opens the
settings window with both menus closed and the grab released
(screenshot). Temporary logging used for the diagnosis was removed.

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
- Image clipboard data is capped at 32 MiB and text, copied-file lists and
  opaque payloads at 4 MiB per entry.
  Items that reach the limit (read limit + 1 bytes) are skipped with a log
  message and are never stored truncated.
- Only raster image MIME types with an installed gdk-pixbuf loader are
  accepted: the candidate list (PNG, JPEG, WebP, BMP, TIFF, GIF) is
  intersected at runtime with `GdkPixbuf.Pixbuf.get_formats()` (falling
  back to the candidate list only when loader information is unavailable).
  SVG and unknown `image/*` formats are ignored. Before decoding, the
  header is checked: SVG formats are rejected and images over 40 million
  pixels (for example a compressed image bomb) are skipped.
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
  `memory-only` (nothing on disk). **Deferred again by project decision on
  2026-12-24:** all secret work stays postponed until the main
  clipboard-type work is complete (0.6.1, section 4.8); do not start it
  ahead of that.
- The restore path writes one MIME type only because
  `St.Clipboard.set_content` creates a memory selection source with one
  MIME type; multi-format clipboard entries (for example text + HTML) are
  not restored as multi-format (custom multi-MIME source deferred, see
  section 4.8). Restored text is offered as `text/plain;charset=utf-8` (and
  `UTF8_STRING` added by Muffin), not as plain `text/plain`/`STRING`, so
  clients that understand only `STRING` cannot paste it; that is a
  `St.Clipboard` platform limitation, not an applet bug. Restored images are
  offered as `image/png` even when the stored original is jpeg/webp/tiff.
  `Meta.Selection` does not report the source application, so filtering by
  source application is not possible.
- The applet declares `max-instances: 1`; the shared `History` store with
  reference counting also keeps a reloading applet object and a new one
  from writing the same files at the same time.
- Only the `CLIPBOARD` selection is tracked; `PRIMARY` and DND are ignored
  (PRIMARY deferred with rationale in section 4.8).
- Clipboard formats outside the classifier (application-private formats such
  as `application/x-libreoffice-*` or `application/x-qt-image`, and - unless
  the opt-in `capture-other` setting is on - HTML/SVG/JSON/CSV content) are
  ignored with one log line per distinct MIME set. If a source offers both
  text and image, the image is preferred; copied files are preferred over
  both.
- Preview width is the fixed 16:9 width derived from the 100 px height
  (178 px); the requirement explicitly allows a fixed width when automatic
  per-image width would add too much code.
- History size is configurable (default 10, maximum 100 entries total, not
  per type). When the limit is reached the oldest entries are removed and
  their image originals and previews are deleted. Pinned entries are exempt
  from rotation and can push the history above the configured limit; one
  entry can also be removed at any time with the Delete button in its menu
  row.
- Left/right-click race on the panel icon: **root-caused and fixed
  2026-12-24, see section 4.9.** The 2026-12-23 observation (right-click
  opens the context menu, then the history menu opens on its own; on
  another machine this hung Cinnamon until restart) was reproduced live in
  the RDP session and traced to `PopupMenuManager._onMenuSourceEnter()`
  hover-switching between the applet's two same-source menus, plus a
  second path where a right-click while the history menu was open left
  both menus open over one modal grab. The toggle serialization added in
  0.4.1 (busy flag, 250 ms debounce, right-click swallow window) is kept
  as a secondary guard but was not the fix. In 0.6.2 an independent
  `_changeMenu` guard on this applet's manager instance was added, so the
  hover-switch cannot return if Cinnamon's internal signal store changes
  (section 4.9).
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
| upstream `validate-spice gemmifera@SirafimsBrain` | `No errors found. Everything looks good.` (exit 0); re-run on 0.6.2 sources with the script fetched from upstream into `/tmp` (no local checkout) |
| `node --check` on `applet.js`, `lib/gemmiferaClipboard.js`, `lib/gemmiferaHistory.js` | passed (0.6.2 re-check: all three passed) |
| `python3 -m py_compile` on `AboutIcon.py`, `ClearHistory.py` | passed |
| `msgfmt -c` on every `po/*.po` (0.5.1: de, es, fr, ru, uk, pt, pt_BR, nl, it, zh_TW, hu, ja, ko, pl, cs); `python3 -m json.tool` on metadata and schema | valid, no fuzzy/empty entries |
| compiled-catalog spot checks (0.5.1) | `gettext` lookup in the compiled `de`/`ja`/`pt_BR` catalogs returned the translated "Clipboard history" strings |
| `xlet-settings applet gemmifera@SirafimsBrain` (tabs Settings, Display, About) | opens with all tabs and widgets, no stderr errors |
| Cinnamon restart and applet load | no Gemmifera/TypeError errors in `~/.xsession-errors` |
| standalone `cjs` tests of `History` with an isolated `XDG_DATA_HOME` (0.2.1) | 21/21 checks passed: v1 migration, index v2 previews only, chunked SHA-256 equals full SHA-256, duplicate dedup, queue order, verbatim text/image bytes, 284x160 preview, limit trim, reload, clear |
| standalone `cjs` tests of `History` and `ClipboardWatcher` (0.3.1) | 13/13 History checks and 7/7 ClipboardWatcher checks passed: shared store and ref count, synchronous flush on destroy, file mode `0600`, SVG rejection, bad index names, >2 MiB index ignored, secret hint skipped, option off keeps secret, no `image/*` fallback, oversized text skipped |
| standalone `cjs` tests of `History` (0.4.1) | 28/28 checks passed: UUID names, pin/trim, removeEntry, disk<->memory-only conversions, memory-only image add through `PixbufLoader` (details in the live results below) |
| standalone `cjs` tests of the 0.6.1 classifier + `History` files/opaque paths | 30/30 checks passed: secret/files/image/text/opaque/unsupported classification (incl. `TEXT/PLAIN; charset=utf-8`, service-only lists, files-off fallback), cut->copy normalization, uri-list parsing, disk round-trips for text bytes with embedded NUL, files and opaque entries, whitespace-only and non-whitelisted opaque rejection, bidi-stripped preview, dedup, disk<->memory conversions for the new kinds. Run outside Cinnamon with `GI_TYPELIB_PATH=/usr/lib/x86_64-linux-gnu/muffin:/usr/lib/x86_64-linux-gnu/cinnamon` and an isolated `XDG_DATA_HOME` (plain `cjs` cannot load the `Meta` typelib). The first run exposed the load-time orphan-cleanup race fixed in section 4.8 (28/30 with the two failures being wrong test expectations - entry count and space-replaced bidi preview) |
| live menu regression in Cinnamon 6.6.9/X11 (0.6.2) | 10-step XTest click/hover matrix plus LookingGlass state checks passed: every step had exactly one menu open (or none) and `Main.modalCount` 0 when closed / 1 when open, `enter-event`/`key-focus-in` handlers on the applet actor 0/0, `_changeMenu` replaced, applet version `0.6.2`, Cinnamon responsive throughout |
| live clipboard capture/restore in the RDP X11 session (0.6.1) | text capture via Gtk; files capture/restore via `x-special/gnome-copied-files` (exact `copy` payload read back through Gtk); bare `text/uri-list` capture; PNG image capture; HTML ignored with one log line while `capture-other` is off, captured and restored verbatim after enabling it through `org.Cinnamon.updateSetting`; JPEG entry restored as PNG (PNG signature, 24x16 IHDR, original jpeg file kept verbatim); files restore with one missing URI restored only the existing file; menu and settings window screenshotted in the RDP session (new rows/labels and all four capture toggles render localized). Details below |

Live test results in Cinnamon 6.6.9 / X11 (`DISPLAY=:0`, 4480x1440 X screen, 2026-12-24, 0.6.2):

- Install and load: `files/gemmifera@SirafimsBrain` symlink kept in
  `~/.local/share/cinnamon/applets/`, all 15 `po/*.po` recompiled with
  `msgfmt -c` into `~/.local/share/locale/<lang>/LC_MESSAGES/` (compiled `ru`
  catalog returns `Версия 0.6.2`), applet enabled on panel 1, Cinnamon
  restarted with `org.Cinnamon.RestartCinnamon true`. Log showed settings
  upgraded, applet loaded in 9 ms and `Gemmifera: clipboard monitoring
  started through Meta.Selection`; no Gemmifera errors or TypeErrors in
  `~/.xsession-errors`.
- State probes through `org.Cinnamon.Eval` on the live applet object:
  version `0.6.2`, `_menuManager._signals.getSignals("enter-event",
  actor).length === 0` and the same for `key-focus-in`, and
  `_menuManager._changeMenu` replaced by the no-op guard.
- XTest matrix on the real panel icon (coordinates from the applet actor):
  right-click with a 3 px pointer move during the hold opened only the
  context menu (history closed, grabbed, modalCount 1); hovering the icon
  afterwards kept the context menu open; left click switched to the history
  menu only (context closed, modalCount 1); hovering kept the history menu
  open; right-click with move over the open history menu switched to the
  context menu only (modalCount 1); right-click closed it (both closed,
  grabbed false, modalCount 0); left click immediately followed by
  right-click (under the 300 ms swallow window) left the history menu open
  with the context menu suppressed (modalCount 1); right-click after the
  debounce opened the context menu normally; right-click closed it. Every
  state read succeeded, so Cinnamon stayed responsive through the whole
  matrix.
- Eval-driven sequence (direct `_toggleMenu()` and context-menu `toggle()`):
  history open -> simulated `_onMenuSourceEnter(context)` while history was
  open left history as the active open menu (the `_changeMenu` guard
  blocked the switch) -> context open while history was open closed history
  and kept modalCount 1 -> closing context left both menus closed and
  modalCount 0.
- Not re-tested in 0.6.2: clipboard capture/restore paths (JS code of
  `lib/gemmiferaClipboard.js` and `lib/gemmiferaHistory.js` unchanged since
  0.6.1), settings window visuals, and Cinnamon 6.8/Wayland.

Live test results in Cinnamon 6.6.9 / X11 over RDP (`DISPLAY=:10`, xrdp session; 2026-12-24, 0.6.1):

- Install and load: `files/gemmifera@SirafimsBrain` symlinked into
  `~/.local/share/cinnamon/applets/`, all 15 catalogs recompiled, applet
  enabled on panel 1 (right, instance 16 in `enabled-applets`), Cinnamon
  restarted with `org.Cinnamon.RestartCinnamon true`; the applet loaded
  (176 ms) with settings upgraded for the new `capture-*` keys and no
  Gemmifera errors in `~/.xsession-errors`. Upstream `validate-spice
  gemmifera@SirafimsBrain` (single script fetched from
  `linuxmint/cinnamon-spices-applets` and run from the repo root, as no
  local checkout exists on this machine): `No errors found. Everything
  looks good.`
- Test method notes for this remote session: there is no `xdotool`/`xclip`
  on the machine and `sudo` needs a password, so clipboard owners were
  created with a small Gtk 3 python helper (`set_text`, `set_image`) and,
  for custom MIME types that Gtk 3 python cannot offer (`set_uris` and
  `set_with_data` are absent from its binding), through LookingGlass
  `org.Cinnamon.LookingGlass.Eval` calling `St.Clipboard.set_content()`
  in the Cinnamon process; restores were invoked on the live applet object
  (found by walking `global.stage` for the actor `_applet` backlink) and
  verified by reading the resulting clipboard back with Gtk
  (`wait_for_contents()`). Enabling `capture-other` at runtime used
  `org.Cinnamon.updateSetting` (for this applet the settings-manager
  instance key is the UUID string itself, not the numeric instance id);
  editing the settings JSON alone does not reach the running applet.
- Capture: text (`live-text-061`), copied files (history entry
  `files`/`x-special/gnome-copied-files`, preview `live-a.txt`, length 2,
  `texts/files-<uuid>.txt` containing the exact `copy` payload), bare
  `text/uri-list` (link + file), PNG image 12x12 and JPEG image 24x16
  (original stored verbatim as `.jpg`) all entered the history. HTML with
  `capture-other` off produced exactly one log line
  (`clipboard content type is not stored (text/html)`) and no entry; after
  enabling the setting the same payload was stored as an opaque entry and
  the settings window showed all four capture toggles (screenshot).
- Restore: text came back byte-identical through `set_content`; the files
  entry restored the exact `copy\nfile:///...` payload readable by Gtk;
  the opaque HTML entry restored verbatim under `text/html`; the JPEG
  entry promoted to the top and put a PNG (signature check, IHDR 24x16) on
  the clipboard with no `image/jpeg` offer, while the stored original
  stayed the jpeg file; a files entry with one existing and one missing
  URI restored only the existing file (the missing one is reported by
  notification in the UI path).
- Menu/settings screenshots (RDP session): the open menu showed the new
  localized rows ("2 файл(ов): live-a.txt", "text/html — <b>live-html-063</b>",
  image rows with thumbnails) and the settings window showed the four new
  capture checkboxes in Russian. One anomaly was observed and left open,
  outside the 0.6.1 changes (menu positioning code untouched): in the RDP
  screenshot the popup extending from the right-side panel icon was
  clipped at the right screen edge, which looks like an RDP/monitor
  geometry mismatch (`:10` Xorg) rather than applet layout; it needs a
  check with a real pointer click after the next session geometry change.
- API probes on this installation (recorded for future work): the system
  gdk-pixbuf provides png/jpeg/webp/bmp/tiff/gif loaders; cjs
  `Pixbuf.save_to_streamv_async(stream, type, keys, values, cancellable,
  callback)` takes the stream first and this build exposes no
  `save_to_streamv_finish` (bytes are collected by closing the stream);
  `TextDecoder("windows-1252")` works in SpiderMonkey 128.
- Panel-icon menu race (section 4.9): reproduced with XTest
  right-click-plus-move (context menu replaced by the history menu via
  `PopupMenuManager._onMenuSourceEnter()/_changeMenu()`, stack-traced),
  fixed by disconnecting the manager's source-enter handlers for this
  applet actor and enforcing mutual exclusion in both menus'
  `open-state-changed` handlers. Post-fix XTest matrix on the live panel
  icon all passed with Cinnamon responsive throughout: right-click with
  move during hold, hover jiggle over the icon with either menu open,
  left->right->right and right->left switching (exactly one menu and one
  grab at each step), and context-menu "Settings..." opening the settings
  window (screenshot). Temporary diagnostic logging was removed before
  the final restart.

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
