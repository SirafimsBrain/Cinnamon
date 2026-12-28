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

## Verdict

- Installation/load on Linux Mint 27 / Cinnamon 6.8.7 (X11): **PASS**
- Overall Cinnamon 6.8 compatibility of gemmifera 1.1.10: **PARTIAL** — pending the manual functional test above, after which the next task will be issued.
