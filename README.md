# Cinnamon

Personal monorepository of [Cinnamon](https://github.com/linuxmint/Cinnamon)
spices (applets, extensions and themes) for Linux Mint / LMDE, by
[SirafimsBrain](https://github.com/SirafimsBrain). Each spice lives in a
directory named after its UUID (`<name>@SirafimsBrain`) following the
official [Cinnamon Spices](https://github.com/linuxmint/cinnamon-spices-applets)
structure (`UUID/files/UUID/`), so every spice can be validated with the
upstream `validate-spice` script and installed through System Settings
or manually.

Baseline development target: **LMDE 7 + Cinnamon 6.6.9 (X11)**, with
forward compatibility for **Cinnamon 6.8 + Wayland** designed in from
the start (session-independent backends, feature detection).

## Spices in this repository

| Spice | Type | Description | Documentation |
|---|---|---|---|
| [Sabauda](sabauda@SirafimsBrain/README.md) | Applet | Desktop screenshots from the panel with a built-in annotation editor | [README](sabauda@SirafimsBrain/README.md) |
| [Gemmifera](gemmifera@SirafimsBrain/README.md) | Applet | Clipboard history manager with persistent history, image thumbnails, hover previews and panel count badges | [README](gemmifera@SirafimsBrain/README.md) |

User-facing documentation lives in each spice's `README.md`.

## License

GPLv3 — see [LICENSE](LICENSE).
