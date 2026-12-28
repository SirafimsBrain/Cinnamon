# Testing and results — gemmifera@SirafimsBrain on Linux Mint 27 / Cinnamon 6.8

## Test case

| Item | Value |
|---|---|
| Date | 2026-12-28, 17:48 EET (15:48 UTC) |
| Applet | `gemmifera@SirafimsBrain` 1.1.10 |
| Installer agent | kilo agent `d20a02ea-a5a0-4996-9149-33882e7272db` on the VM, via Paseo daemon host `mint27` (`srv_H0_TKO9w0yK6`, Paseo 0.23.0, standalone) |
| Test stand | Virtual machine `mint27`, 192.168.122.46 (libvirt, host `desktop`) |
| Platform | Linux Mint 27 (Adrien), Ubuntu resolute; Cinnamon 6.8.7; X11 session (`loginctl` seat0: `Type=x11`, `Desktop=cinnamon`, active); cjs/SpiderMonkey 140.3 |
| Source tree | `/home/sirafim/git/Cinnamon` on the VM, branch `main`, commit `58c42a32ce89e7ffff3846c7851762bdea4b665b`, clean working tree, no fetch/commit/push by the installer agent |
| Declared compatibility in tested `metadata.json` | `"cinnamon-version": ["6.6"]` only (left untouched for this test) |

## Installation results (installer agent report)

| Step | Result |
|---|---|
| File tree of `files/gemmifera@SirafimsBrain/` (applet.js, 2× `lib/*.js`, 2× `.py`, metadata/settings-schema JSON, icons, stylesheet, LICENSE, `po/`) | PASS |
| `metadata.json` / `settings-schema.json` JSON validity | PASS |
| JS syntax (`node --check` on all 3 JS files; `cjs -c` is a command runner, not a file checker) | PASS |
| `msgfmt -c po/ru.po` | PASS |
| Executable bits on `AboutIcon.py`, `ClearHistory.py` (`-rwxrwxr-x`) | PASS |
| `icon.png` square (256×256) | PASS |
| Upstream `validate-spice` | N/A — not installed on the VM, not cloned for this test |
| Install: remove old copy, copy `files/gemmifera@SirafimsBrain/` → `~/.local/share/cinnamon/applets/gemmifera@SirafimsBrain/`, `diff -r` vs source | PASS, no differences |
| Activation: X11 restart via `cinnamon --replace`; panel addition via `gsettings set org.cinnamon enabled-applets` preserving all 18 pre-existing entries, appended `panel1:right:15:gemmifera@SirafimsBrain:18` | PASS |
| Load in Cinnamon 6.8.7 despite `cinnamon-version: ["6.6"]` | Accepted, no warning or refusal in the logs |
| Screenshot | Saved on the VM at `/tmp/kilo/screenshot.png` (1280×800) — see analysis caveat below |

Relevant log lines (VM, 17:48:32–17:48:38 EET):

```text
Installing settings for gemmifera@SirafimsBrain
Settings successfully installed for gemmifera@SirafimsBrain
Gemmifera: clipboard monitoring started through Meta.Selection
Loaded applet gemmifera@SirafimsBrain in 22 ms
Loaded applet gemmifera@SirafimsBrain in 13 ms   (after cinnamon --replace)
```

No gemmifera errors and no settings-schema errors after load.

## Independent verification (host side, after the agent finished)

- `diff -r` between the VM repo copy and `~/.local/share/cinnamon/applets/gemmifera@SirafimsBrain/` on `mint27`: clean.
- `gsettings get org.cinnamon enabled-applets` on the VM: 19 entries, including `panel1:right:15:gemmifera@SirafimsBrain:18`.
- The quoted log lines are present in `~/.xsession-errors` on the VM (17:48:32–17:48:32 EET, 22 ms load) and in the agent's `/tmp/kilo/cinnamon-replace.log` (13 ms load). `~/.cinnamon/glass.log` does not exist on this 6.8 VM — Cinnamon log output goes to `.xsession-errors` here.
- Graphical session confirmed independently: Xorg on tty7/seat0, `loginctl show-session 2` → `Type=x11`.
- The screenshot `/tmp/kilo/screenshot.png` exists (1280×800, 17997 bytes) but is essentially black — it does not visually confirm the panel icon. The gsettings entry and the load log lines are the actual evidence of activation.

## Analysis

1. **Installation verdict: PASS** for the tested scope — applet 1.1.10 from `main` @ `58c42a3` installs by manual copy, loads under Cinnamon 6.8.7 on X11, installs its settings schema, and starts clipboard monitoring (`Meta.Selection`) without errors.
2. **The 6.6-only `cinnamon-version` did not block a manual-copy install/load on 6.8.7.** Caveat: this test bypassed the System Settings / Spices store install path, so it does not prove the GUI install path accepts the applet, and by itself it does not justify adding `"6.8"` to `cinnamon-version` — that requires the completed functional test below and an actually-tested-version decision per project rules.
3. **Not tested yet (pending manual test by the user):** panel icon visibility; applet menu opening and items; settings dialog opening and saving; clipboard capture of text/image/file entries and previews; pin/unpin/delete and clear-history helpers (`AboutIcon.py`/`ClearHistory.py`); localization rendering; persistence across logout/reboot (only an in-session `cinnamon --replace` restart was exercised); Wayland session under 6.8 (this stand is X11).
4. **Method notes:** `validate-spice` was unavailable on the VM; JS was syntax-checked with `node --check` (the successful load in Cinnamon itself is stronger evidence); the almost-black screenshot is not usable as visual proof.

## Manual-test addendum — localization, 2026-12-28 17:53–17:55 EET

After a VM reboot the user opened the applet settings and saw mixed
localization: tabs and some labels in Russian, but settings descriptions
and the `History` section title in English, and hybrids such as
`Thumbnail height (пикселей)`.

Checked on the host side:

- `po/ru.po` itself is complete: all `settings-schema.json`
  description/tooltip/title strings and all JS `_()` strings present in
  the `.pot` have Russian translations (the only empty `msgstr` is the
  file header).
- The cause was the test installation method, not the translations: the
  applet was installed by manual copy, so no compiled catalog existed —
  `~/.local/share/locale/**/gemmifera@SirafimsBrain.mo` was absent, only
  `po/ru.po` inside the applet folder.
- Cinnamon 6.8 does not compile `.po` files on manual copy. The settings
  UI (`xlet-settings.py:translate`) and the applet runtime look up the
  domain `gemmifera@SirafimsBrain` in `~/.local/share/locale` (fallback
  `/usr/share/locale`). The `.mo` is produced only by the Spices
  installer: `cinnamon/harvester.py` (~line 696) runs
  `msgfmt -c po/<lang>.po -o ~/.local/share/locale/<lang>/LC_MESSAGES/<uuid>.mo`
  during a System Settings installation.
- The Russian fragments visible before compilation came from Cinnamon's
  own `cinnamon` gettext domain (settings window chrome, the `pixels`
  unit → `пикселей`, `не назначено`), not from the applet domain; hence
  hybrids like `Thumbnail height (пикселей)`.

Fix applied on the test stand only (same command Harvester uses):
`msgfmt -c ru.po -o ~/.local/share/locale/ru/LC_MESSAGES/gemmifera@SirafimsBrain.mo`.
Python `gettext` lookup against that catalog then returns e.g.
`History → История`, `Capture text → Захватывать текст`,
`Thumbnail height → Высота миниатюр`. Reopening the settings window
after this (and, for the applet's own menu strings, a Cinnamon restart)
is pending visual confirmation by the user.

No source or translation changes were needed in the repository. Note for
future manual installs: either install via System Settings, or compile
`.po` → `.mo` into `~/.local/share/locale/<lang>/LC_MESSAGES/` as above.

## Manual test — copying a file, 2026-12-28 17:58–17:59 EET

The user copied `test.txt` (2 bytes, content `1\n`) in Nemo from
`~/Документы/` and pasted it into `~/Загрузки/`. Screenshots at 17:58 and
17:59 show the applet menu and the new history entry. Host-side analysis
of the applet storage and logs on the VM:

- **Capture: correct.** `~/.local/share/gemmifera@SirafimsBrain/history.json`
  (updated 17:59) gained a newest, first entry
  `kind: "files"`, `mime: "x-special/gnome-copied-files"`, `length: 1`,
  `preview: "test.txt"`, with the clipboard payload stored verbatim in
  `texts/files-857a6ddf-….txt`:
  `copy\nfile:///home/sirafim/%D0%94%D0%BE%D0%BA%D1%83%D0%BC%D0%B5%D0%BD%D1%82%D1%8B/test.txt`.
  The pasted copy `~/Загрузки/test.txt` exists with identical content.
- **Menu rendering: correct.** The entry is displayed at the top of the
  history as `1 files: test.txt` — the `"%d files: %s"` template
  (`applet.js:606`) with `length` 1 and the file basename preview.
- **Panel badges: correct, 3/1 → 4/1.** In the 17:58 screenshot the icon
  badges read 3 (top-left) and 1 (bottom-right); after the file copy
  (17:59) they read 4 and 1. By design (`applet.js:372-374`) text, files
  and opaque entries share the top-left badge and images use the
  bottom-right one, so the files entry correctly incremented the
  text-like count from 3 to 4 while the image count stayed 1.
- **Corroborating entries from the same manual session:** history holds
  5 entries (3 text, 1 files, 1 image). The image entry matches the
  17:58 screenshot (`PNG 526 × 339` with thumbnail and hover preview):
  `originals/img-….png` (148395 bytes) and a generated
  `thumbnails/thumb-….png` (27031 bytes) are stored, dimensions
  526×339 recorded in `history.json`. One text entry is pinned.
- **No gemmifera errors.** After the 17:51 reboot the applet loaded in
  56 ms with `clipboard monitoring started through Meta.Selection`; no
  JS errors from gemmifera appear in `~/.xsession-errors`.
- **JS errors at copy times are not gemmifera's.** At 17:56:33,
  17:56:59, 17:57:05, 17:57:39 and 17:59:26 the log shows
  `TypeError: parent.make_directory_with_parents_async is not a function`
  with a stack trace in
  `spicy-clipboard-applet@Twilight0/applet.js` (`_saveHistory` →
  `_addToHistory` → `_monitorClipboard`). That second clipboard applet
  is also loaded on this stand (since 17:51:52) and reacts to the same
  clipboard changes. This is a test-stand impurity, not a gemmifera
  defect — but for clean future results the stand should have only one
  clipboard applet active, since two history applets can also race on
  restore-to-clipboard.
- **Localization nuance at 17:59:** the menu label still read
  `1 files: test.txt` in English although `ru.po` contains
  `"%d files: %s" → "%d файл(ов): %s"`. The Cinnamon process had been
  started at 17:51, before the `.mo` was compiled at 17:54; the applet's
  own gettext domain therefore had not picked the catalog up yet (the
  settings window, a new process, already showed Russian). A Cinnamon
  restart (Alt+F2 → `r`) should localize the applet menu as well. In a
  System Settings install the `.mo` exists before the applet first
  starts, so this is a test-sequence artifact, not a shipped defect.

Verdict for this manual test: file-copy capture, storage, menu entry
and badge counting all behaved as designed under Cinnamon 6.8.7/X11.
Restore-from-history for the files entry (clicking it to re-copy the
file URI list) was not exercised in this pass.

## Verdict

- Installation/load on Linux Mint 27 / Cinnamon 6.8.7 (X11): **PASS**
- Overall Cinnamon 6.8 compatibility of gemmifera 1.1.10: **PARTIAL** — pending the manual functional test above, after which the next task will be issued.
