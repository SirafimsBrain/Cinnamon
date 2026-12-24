# Gemmifera

Clipboard history applet for the Cinnamon desktop (Linux Mint / LMDE).
Gemmifera watches the clipboard, keeps a history of copied text,
images, copied files/links and (opt-in) other formats (persistent across
Cinnamon sessions by default, or in memory
only if you enable that option), and lets you put any entry back on the
clipboard with one click.

> **Version 1.0.1.** Developed and tested on Cinnamon 6.6.9 / X11
> (LMDE 7). Cinnamon 6.8 / Wayland compatibility is designed in through
> Cinnamon's own selection API, but has not been tested on a 6.8 system
> and is not claimed for this release.

## Features

- Tracks clipboard changes natively through Cinnamon/Muffin `Meta.Selection`
- Left click on the panel icon opens the clipboard history
- Left click opens the clipboard history menu; right click opens the
  standard Cinnamon applet menu
- Click an entry to put it back on the clipboard; it becomes the first entry
  in the history immediately
- Text entries, image entries, copied files/links entries and (with the
  opt-in setting) other-format entries are kept; duplicates move to the top
  instead of repeating
- Copied files (from Nemo or other file managers) and link lists are
  restored as files/links again, always as a copy - never as the remembered
  cut - and missing files are reported and skipped instead of failing
- Restored images are put back as PNG (the stored original stays untouched),
  so targets that accept only PNG work with jpeg/webp/tiff copies too
- Optional capture of other self-contained formats (HTML, SVG, JSON, CSV)
  kept verbatim and restored under the same format; application-private
  formats are ignored because they are meaningless after the source app
  closes
- Persistent history: the index (`history.json`, with short text previews
  and image metadata only) is kept in
  `~/.local/share/gemmifera@SirafimsBrain/` and restored when Cinnamon
  starts again
- Full-size text originals are stored in `texts/`, full-size image originals
  in `originals/` and their small 16:9 preview files in `thumbnails/`, in the
  same data directory; rotating the history or clearing it removes the
  matching files. History files from 0.2.0 are converted automatically on
  first start
- Storage work is asynchronous: file reads and writes, deletions, image
  decoding and checksums of large clipboard payloads do not block the
  Cinnamon main loop, so copying or restoring large images and texts does
  not freeze the desktop. Original image bytes are stored untouched and
  images are decoded directly at thumbnail size; only known raster image
  formats are accepted, image dimensions and pixel count are checked from
  the header before decoding, and oversized clipboard items are skipped
  instead of being stored truncated
- Stored files are created readable only by the current user (mode 0600)
  inside a private (mode 0700) data directory
- Secrets marked by password managers (MIME hints such as
  `x-kde-passwordManagerHint` with value `secret`) are ignored by default
  and can be allowed with the "Exclude secrets from history" setting
- Optional memory-only mode ("Keep history only in memory" setting, off by
  default): entries are then kept in RAM only, nothing is written to disk,
  and the history is lost when Cinnamon closes. Switching this option
  clears the clipboard history, including pinned entries, so one storage
  mode is active at a time.
  Memory-only history has a 64 MiB payload budget and evicts the oldest
  entries when it is reached
- Each entry can be pinned so normal rotation never removes it, or deleted
  individually from the menu; the action buttons on the right of each row
  are icon buttons (a pin, an unpin pin with a slash and a trash can) with
  tooltips. Pinned entries are listed first in the menu and are marked by a
  pin icon at the left of the row and a subtle tinted background, so their
  state is visible at a glance. At most history size - 1
  entries can be pinned (at least one free slot stays for new copies), so
  a fully pinned history still accepts new copies and the newest copy is
  never rotated out. Pinned entries are removed only by the hard ceiling
  of 100 entries or the memory-only budget, and both show a notification
  when that happens. A failed restore shows a notification; a successful
  restore is silent
- History size is configurable in the applet settings (default 10 entries,
  maximum 100); the oldest unpinned entries are removed when the limit is
  reached. The on-disk index never holds more than 100 entries and rejects
  an oversized index file
- "Clear history" button in the settings with a confirmation dialog ("Are
  you sure you want to clear the history? Pinned entries are removed
  too."); it removes all history entries, including pinned entries, stored
  originals and thumbnails
- Image entries show 16:9 thumbnails with the image fitted inside; the
  thumbnail height is set in the applet settings (default 64 pixels,
  range 24-160 pixels)
- Hovering an image entry opens a preview panel to the right of the entry
  (left when the menu is at the screen edge): 16:9 area, 100 pixels high and
  178 pixels wide, with the image fitted inside
- The active entry in the open history menu is marked with a Cinnamon menu
  dot on the left; the dot is a separate visual element and never becomes
  part of the copied or stored clipboard text
- The panel icon shows the number of entries at the top left (text, copied
  files and other captured formats) and the number of image entries at the
  top right; these counts are drawn with
  standard Cinnamon widgets, and the digit colour for each count is chosen
  on the Display tab of the settings. The digit font size targets half the
  icon height and shrinks only when both counts would overlap on a small
  icon
- Tabbed settings window: Settings (history, thumbnails, shortcuts),
  Display (count colours) and About (application icon and description)
- Configurable keyboard shortcut to open or close the history
- Uses the active Cinnamon theme for the menu, entries, preview panel and
  action buttons; the bundled symbolic SVG action icons scale with the
  interface (including HiDPI) and take the theme text colour, and the
  applet styles use neutral translucent overlays so light, dark and
  coloured Cinnamon themes stay readable
- Localized interface: English (source and fallback) and Russian; other
  languages can be added by translators in the official Cinnamon Spices
  repository

## Settings

- **History size** - maximum number of entries kept in the clipboard
  history (default 10, range 1-100).
- **Exclude secrets from history** - when enabled (default), clipboard
  content marked as secret by password managers is not saved. Turn it off
  if you want secret items in the history.
- **Capture text / images / copied files and links** - per-type capture
  toggles (on by default); turn one off to stop storing that type.
- **Capture other formats (HTML, SVG, JSON, CSV)** - off by default; when
  enabled, those formats are stored verbatim and restored as-is.
- **Keep history only in memory** - when enabled, nothing is written to
  disk: the history lives in RAM (up to a 64 MiB payload budget) and is lost
  when Cinnamon closes. Switching this option clears the clipboard history,
  including pinned entries, and removes the previously stored history
  files. Off by default (history is stored on disk).
- **Clear history** - button that asks for confirmation and removes all
  history entries, including pinned entries, image originals and
  thumbnails.
- **Thumbnail height** - height of image thumbnails in the history, in
  pixels. Width follows the 16:9 aspect ratio.
- **Open clipboard history** - key combination that opens or closes the
  history menu (default `Alt+Super+V`).
- **Text count color** / **Image count color** (Display tab) - colour of the
  numbers shown at the top left and top right of the panel icon.
- **About** tab - icon and description.

## Requirements

- Cinnamon 6.6, tested on Cinnamon 6.6.9 with LMDE 7 in an X11 session.
  Cinnamon 6.8 / Wayland is not tested and is not claimed for 1.0.1.
- No external tools or third-party libraries are required. Everything
  used is part of a standard Cinnamon installation: Cinnamon/Muffin's
  `Meta.Selection`, `St.Clipboard`, `GdkPixbuf`, GIO/GLib, and `python3` +
  PyGObject Gtk 3.0 for the Clear history button and About icon settings
  widgets.
- The clipboard code uses Cinnamon's session-independent selection API;
  only X11 has been tested so far.

## Limitations

- History persists between Cinnamon sessions in
  `~/.local/share/gemmifera@SirafimsBrain/`; text originals, image
  originals and thumbnails are stored in separate subdirectories and are
  deleted when their entry is rotated out or the history is cleared.
  Clipboard content is therefore stored on disk (in a private user
  directory, files mode 0600) until it is cleared, or never stored when
  memory-only mode is enabled.
- Accepted image formats are limited to raster formats with an installed
  gdk-pixbuf loader (PNG, JPEG, WebP, BMP, TIFF and GIF are the candidates).
  SVG and formats without a loader are ignored instead of being stored and
  lost later while decoding the preview.
- Secret filtering depends on the MIME hints set by the source
  application. Password managers set them; browser extensions usually do
  not. Disable "Exclude secrets from history" to keep secrets in the
  history.
- Clipboard items larger than 4 MiB (text, file lists, other formats) or
  32 MiB (image) are skipped
  with a log message; they are never stored truncated. Images with more
  than 40 million pixels are rejected.
- The history keeps the configured number of entries (default 10, maximum
  100), with a hard ceiling of 100 entries including pinned entries. At
  most history size - 1 entries can be pinned, and the newest copy is
  never removed by rotation; pinned entries do not survive "Clear
  history" or switching the memory-only option.
  Clipboard items that offer only unsupported formats (including
  application-private formats) are ignored and logged once per format set.
  Restored entries are offered in a single format (text as
  `text/plain;charset=utf-8`, images as PNG, files as a copy file list);
  clients that only understand the legacy `STRING` text format cannot
  paste restored text. Copied images are preferred over `text/uri-list`
  when a source offers both, because browsers offer both for copied images.

## License

GPLv3 - see the `LICENSE` file included in the applet package.
