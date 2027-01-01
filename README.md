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

| Spice | Type | Description | Docs |
|---|---|---|---|
| [Sabauda](sabauda@SirafimsBrain/README.md) | Applet | Desktop screenshots from the panel with a built-in annotation editor | [README](sabauda@SirafimsBrain/README.md) · [technical doc](sabauda@SirafimsBrain/__doc.md) |
| [Gemmifera](gemmifera@SirafimsBrain/README.md) | Applet | Clipboard history manager with persistent history, image thumbnails, hover previews and panel count badges | [README](gemmifera@SirafimsBrain/README.md) · [technical doc](gemmifera@SirafimsBrain/__doc.md) |
| [Energia](energia@SirafimsBrain/README.md) | Applet | Power applet with full Power Manager functionality and optional TLP 1.10+ control | [README](energia@SirafimsBrain/README.md) · [technical doc](energia@SirafimsBrain/__doc.md) |

## Development quickstart

```bash
# with the upstream cinnamon-spices-applets scripts cloned alongside:
./validate-spice sabauda@SirafimsBrain   # structure/validation check
./test-spice     sabauda@SirafimsBrain   # install a devtest copy locally
./test-spice -r                          # clean devtest copies
```

Technical details, interfaces and open questions for each spice live in
its `__doc.md` next to the code; user-facing descriptions in its
`README.md`. Project rules (structure, versioning, tagging) are in
`AGENTS.md`.

## License

GPLv3 — see [LICENSE](LICENSE).
