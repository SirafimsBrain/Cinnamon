# Sabauda

Screenshot applet for the Cinnamon desktop (Linux Mint / LMDE):
quick full-screen, single-monitor and selected-area captures from the panel,
saved to disk and copied to the clipboard.

> **Status: under development (0.14.2).** Basic capture works on
> Cinnamon 6.6 / X11: full screen, monitor selection and area modes, optional
> save to disk, clipboard copy, notifications, delay and capture settings. The
> native annotation editor has a floating, movable icon toolbar with a
> thickness control, a color palette with recent colors, blur tools
> (rectangle, ellipse, brush), smooth freehand strokes, in-place text
> editing with font and size selectors, selectable, resizable and editable
> annotation objects, per-object shadows and a configurable floating panel
> font and shadow; it opens automatically after a capture by default. UI strings are localized into Russian, German and Traditional
> Chinese, with English as the source and fallback language. See `__doc.md`
> in this directory for the technical details and known limitations.

## Features

- Full screen, monitor selection and selected area capture from the panel menu
- Screenshots optionally saved to a configurable directory and file name
  pattern (the default follows the user's localized Pictures folder) in a
  chosen file format (PNG by default, also JPEG, WebP, BMP and TIFF);
  saving is off by default, clipboard copy is on by default
- Save as button on the floating annotation toolbar (before the green Save
  checkmark): opens a file dialog where the user chooses the folder, the file
  name and the image format; the Save as dialog uses the configured save
  directory, file name pattern and default file format as initial values
- Screenshot copied to the clipboard as an image
- Optional desktop notifications, delay, mouse pointer and flash
- Built-in annotation editor: pointer, rectangle, ellipse, arrow, straight
  line, freehand line, highlighter, text, blur tools (rectangle, ellipse,
  brush) and crop, with undo and redo (crop included). Cropping keeps objects
  that lie completely inside the selected area and removes the others
- Floating annotation toolbar with icon buttons, a thickness input (1-64 px)
  with large plus/minus buttons, the last four chosen colours, a colour
  palette button (grayscale, 16 classic web colours, lighter and darker
  half-tone rows, HTML/RGB custom color; remembered between sessions), a
  `1:1` actual size button that shows the screenshot at real size without
  stretching, and a drag handle; it opens with the editor after each capture
  (enabled by default) and can be moved anywhere on the monitor with the mouse
- Text tool: text is entered and edited directly in the object on the
  canvas (click with the text tool; double-click or Enter a selected text
  object with the pointer tool). The text tool icon and its searchable font
  list and font size list form a separate block after a vertical separator;
  the font family and size are remembered in the applet settings; the
  default is the Cinnamon system base font
- Per-object shadows: the shadow button on the toolbar opens settings for
  the selected object (enabled, color, X/Y offset, blur, opacity); each
  object stores its own shadow, and new objects get the current defaults.
  Shadows are rendered with a smooth blurred edge (no banding) and follow
  the exact shape, including the arrow head
- Panel settings in the Annotation panel tab: font family and size of the
  floating annotation panel (defaults follow the Cinnamon system font) and a
  configurable panel shadow (enabled, color, opacity, blur, X/Y offset); the
  section was moved out of Basic settings so that page fits laptop screens
- Original size switch in Basic settings → Capture (off by default): opens
  the annotation editor at the original screenshot size (1:1)
- Freehand strokes are drawn as smooth curves; arrow and line endpoints
  can be dragged, rectangles, ellipses and blur areas resize with handles,
  the mouse wheel changes the thickness of the selected object, and the
  pointer tool only selects objects on the canvas
- Annotation object list: type icon, color dot, text preview for text
  objects and a shadow badge when the object has a shadow; the delete
  button sits at the right edge of each row. Objects can be selected,
  dragged, deleted and recolored, and text objects can be edited
- Tabbed settings window: Basic settings, Annotations, Annotation panel,
  Tools, Shortcuts and About. The Tools tab has an enable switch for every
  tool including crop; the Shortcuts tab has an editable key combination for
  every tool (the pointer tool is always enabled and uses `Alt+Super+Z` by
  default), and a shortcut row is shown only while its tool is enabled. The
  longest tab has 12 rows, so the window fits small laptop screens; if it
  ever exceeds the screen, Cinnamon's settings tool switches to a 800x600
  window with a vertical scrollbar

- Localized interface: English (default fallback), Russian, German and
  Traditional Chinese, following the user's Cinnamon locale

## Requirements

- Cinnamon 6.6 or newer (developed against Cinnamon 6.6.9 on LMDE 7)
- X11 session supported; Wayland (Cinnamon 6.8+) support is a release target
  and will be announced only after on-system testing
- No external tools or additional libraries required: capture uses Cinnamon's
  own screenshot service, clipboard copy uses Cinnamon's `St.Clipboard`,
  the annotation editor uses the Cairo and Pango libraries that Cinnamon
  already ships, and the Save as dialog runs with `python3` + PyGObject
  Gtk 3.0, which Cinnamon already depends on (for `xlet-settings`)
- Optional features are checked at startup; if a library is missing, only
  that feature is disabled with an explanation — the capture applet keeps
  running

## Development

Validate the spice with the upstream script from
`linuxmint/cinnamon-spices-applets`:

```bash
./validate-spice sabauda@SirafimsBrain
```

Install the applet from this dev checkout into the current Cinnamon session:

```bash
scripts/install-dev.sh
```

The script links `files/sabauda@SirafimsBrain` into
`~/.local/share/cinnamon/applets/sabauda@SirafimsBrain`, compiles every
`po/*.po` into `~/.local/share/locale/<lang>/LC_MESSAGES/sabauda@SirafimsBrain.mo`
for local testing, enables the applet on panel 1 and reloads it. After a
change to `lib/`, restart Cinnamon (`org.Cinnamon.RestartCinnamon true`) so
the cached modules and translations are reloaded.

## License

GPLv3 — see the `LICENSE` file in the repository root.
