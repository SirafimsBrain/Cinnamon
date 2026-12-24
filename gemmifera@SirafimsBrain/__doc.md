# Gemmifera - technical documentation

Internal technical reference for the `gemmifera@SirafimsBrain` Cinnamon
applet. User-facing documentation is in `README.md`. This file is not part
of the applet package and is not sent to Cinnamon Spices.

## 1. Identity and scope

- UUID: `gemmifera@SirafimsBrain`
- Name: Gemmifera
- Version: 1.0.0 (release)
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
detection (duplicates are promoted to the top). Storage limits:

- configured limit 1-100 (default 10), applied to unpinned entries;
- hard ceiling of 100 entries total including pinned; above it the oldest
  pinned entry is evicted with a log warning;
- memory-only mode: payloads live on the entry (`text`, `bytes`,
  `previewBytes`), total payload budget 64 MiB with oldest-entry eviction,
  no files and no index are written, and the history is lost on Cinnamon
  exit.

Switching "Keep history only in memory" clears the history and switches
storage mode: turning it on deletes stored files and the index; turning it
off creates directories and loads the empty on-disk history again. This
keeps one storage path active and avoids live payload migration.

Memory-only image entries keep PNG preview bytes and are drawn with
`St.Icon` + `Gio.BytesIcon`, so no decoded pixbuf is cached per entry.

## 6. UI and menu lifecycle (`applet.js`)

- `IconApplet` with a popup history menu added through
  `this._menuManager.addMenu(this.menu)`; the standard right-click applet
  context menu is left untouched.
- The applet does not override Cinnamon core classes, functions or internal
  signal handlers; it uses only public applet APIs (`Applet.IconApplet`,
  `AppletPopupMenu`, settings API, keybinding manager).
- Left click / hotkey toggle: `_toggleMenu()` closes the menu if open,
  otherwise rebuilds it while closed and opens it. While the menu is open,
  any history or settings change only sets `_menuDirty`; the menu rebuilds
  on its next open, never under the pointer. The same rule applies to pin
  and thumbnail-height changes.
- Pin button updates its label in place in the open menu.
- Successful restores are silent; only failed restores (and missing copied
  files) show a notification. The clipboard watcher skips the applet's own
  clipboard write through `runOwnChange()`.
- Preview panel is an actor in `Main.uiGroup`, repositioned next to the
  active row, removed and destroyed in `on_applet_removed_from_panel()`.
- Count badges are plain `St.Label`s over the panel icon (text-like entries
  top-left, images top-right), drawn with theme-independent inline style,
  font size scaled to the icon; colors from settings.
- Hotkey, watcher, preview, menu items, menu, settings and shared history
  store are all released in `on_applet_removed_from_panel()`.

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
- Cinnamon 6.8 / Wayland is not tested and is not claimed for 1.0.0.

## 9. Review and release compliance summary

Checked against `linuxmint/cinnamon-spices-applets` README,
`validate-spice`, `.github/CONTRIBUTING.md` and
`.github/copilot-instructions.md`:

- no overriding of Cinnamon internal signal handlers, classes or
  functions (`_changeMenu`, `_signals`, menu source handlers are not
  touched);
- `imports.searchPath` is restored immediately after loading helper
  modules; no `appletMeta` access;
- no synchronous file I/O (no `replace_contents`, no `GLib.rmdir`);
  named event constants are used (`GLib.SOURCE_REMOVE`,
  `PRIORITY_DEFAULT_IDLE`);
- no niche live-memory migration code; mode switch clears history;
- hard limits for pinned entries and memory-only payloads;
- consistent menu rebuild policy (dirty flag, rebuild only while closed);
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
- live applet reload in Cinnamon 6.6.9/X11: version `1.0.0`, no
  `_changeMenu` override, no `_onButtonPressEvent` override, no
  `_toggleBusy`, `imports.searchPath` has no applet path added by the new
  load; `validate-spice` clean; JSON/JS/Python/`msgfmt -c` clean;
- live XTest interaction on Cinnamon 6.6.9/X11 with the review build:
  left click opens the history menu and a second left click closes it
  (modal count 1 -> 0), right click opens the standard context menu and
  Escape closes it (modal count 1 -> 0), no menu remained open or grabbed.

Full manual verification on the real computer (menu click/hover, restore
of text/image/files/opaque, settings tabs, memory-only switch, applet
remove/reload, Russian/English locale) must be done on the final code
before creating the release tag; record results here. The previous
1.0.0 tag was prepared before this review cleanup, so a new release commit
and tag must be produced after the manual test.
