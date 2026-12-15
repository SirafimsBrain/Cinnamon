# Sabauda

Screenshot applet for the Cinnamon desktop (Linux Mint / LMDE):
quick full-screen, window and area captures from the panel, saved to
disk and optionally copied to the clipboard.

> **Status: under development.** This repository currently contains the
> spice scaffold (structure, metadata, non-functional applet stub).
> Capture modes are not implemented yet — see `__doc.md` in this
> directory for the technical plan (capture backends for X11 today and
> Wayland/Cinnamon 6.8, settings, known limitations).

## Requirements (planned)

- Cinnamon 6.6 or newer (developed against Cinnamon 6.6.9 on LMDE 7)
- X11 session fully supported; Wayland (Cinnamon 6.8+) support is a
  release goal and will be announced only after on-system testing
- No mandatory external tools: capture uses Cinnamon's own screenshot
  facilities, with `gnome-screenshot` (already on Mint/LMDE) only as a
  fallback on X11

## Development

Validate and locally install the dev copy with the upstream scripts
from `linuxmint/cinnamon-spices-applets`:

```bash
./validate-spice sabauda@SirafimsBrain
./test-spice     sabauda@SirafimsBrain    # installs as devtest-… for testing
./test-spice -r                           # remove devtest copies afterwards
```

Manual install: copy `files/sabauda@SirafimsBrain/` to
`~/.local/share/cinnamon/applets/sabauda@SirafimsBrain/`, restart
Cinnamon, then add "Sabauda" via System Settings → Applets.

## License

GPLv3 — see the `LICENSE` file in the repository root.
