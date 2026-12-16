# Sabauda

Screenshot applet for the Cinnamon desktop (Linux Mint / LMDE):
quick full-screen, window and area captures from the panel, saved to
disk and copied to the clipboard.

> **Status: under development (0.3.0).** Basic capture works on
> Cinnamon 6.6 / X11: full screen, window and area modes, save to disk,
> clipboard copy, notifications, delay and capture settings. See
> `__doc.md` in this directory for the technical details and known
> limitations.

## Features

- Full screen, active window and selected area capture from the panel menu
- Screenshots saved as PNG to a configurable directory and file name pattern
- Screenshot copied to the clipboard as an image
- Optional desktop notifications, delay, mouse pointer, window frame and flash

## Requirements

- Cinnamon 6.6 or newer (developed against Cinnamon 6.6.9 on LMDE 7)
- X11 session supported; Wayland (Cinnamon 6.8+) support is a release target
  and will be announced only after on-system testing
- No external tools required: capture uses Cinnamon's own screenshot service
  and clipboard copy uses Cinnamon's `St.Clipboard`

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
`~/.local/share/cinnamon/applets/sabauda@SirafimsBrain`, enables it on
panel 1 and reloads it. After a change to `lib/`, restart Cinnamon
(`org.Cinnamon.RestartCinnamon true`) so the cached modules are reloaded.

## License

GPLv3 — see the `LICENSE` file in the repository root.
