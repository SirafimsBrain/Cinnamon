# Alternative Energy Manager (`energia@SirafimsBrain`) — technical documentation

Internal developer document for the `dev` branch (not part of the published
spice). The applet is a new implementation: it repeats the functionality of the
stock Cinnamon 6.6 `power@cinnamon.org` applet when TLP is not installed, and
adds TLP 1.10+ control when TLP is available.

## 1. Identity and target

| Item | Value |
| --- | --- |
| UUID | `energia@SirafimsBrain` |
| Display name | Alternative Energy Manager |
| Version | 0.1.1 |
| Type | Cinnamon applet, `max-instances: 1` |
| License | GPL-3.0 (`info.json`, `files/<UUID>/LICENSE`) |
| Target | LMDE 7, Linux Mint Cinnamon 6.6.9, X11 |
| `cinnamon-version` | `["6.6"]` (Cinnamon 6.8 / Wayland not tested) |
| TLP requirement | 1.10 or newer (tested with 1.10.2 from LMDE 7 repositories) |

No extra package is required for the standard power functions. TLP control
requires the `tlp` package (>= 1.10) from LMDE 7 repositories, together with
`tlp-pd` (started by the TLP service). `pkexec` (package `pkexec`, installed by
default) is used for privileged actions. The Python helper uses only the
Python 3 standard library. No third-party JavaScript or Python libraries are
needed and nothing is downloaded at runtime.

## 2. Package layout

```text
energia@SirafimsBrain/
├── info.json                  author + SPDX license
├── screenshot.png             real applet screenshot (Cinnamon Spices)
├── README.md                  user documentation (English)
├── __doc.md                   this document (dev only)
└── files/
    └── energia@SirafimsBrain/
        ├── metadata.json      uuid, name, description, version, author, url,
        │                      max-instances, cinnamon-version (ASCII values)
        ├── applet.js          applet UI, standard power logic, TLP menu
        ├── stylesheet.css     info/effective-value style classes
        ├── icon.png           256x256 applet icon (rendered from SVG)
        ├── settings-schema.json
        ├── icons/             51 SVG status/action icons (SPDX comment in each)
        ├── lib/
        │   ├── energiaTlp.js  TLP detection, state/probe parsing, cache, helper runner
        │   └── tlpHelper.py   whitelisted privileged helper (via pkexec)
        ├── po/
        │   ├── energia@SirafimsBrain.pot
        │   └── ru.po
        └── LICENSE            GPL-3.0 text
```

There is no `__pycache__`, `.mo` or other build artifact in `files/<UUID>/`.
The icons carry their own SPDX header in each SVG comment.

## 3. Architecture

### 3.1 `applet.js`

`EnergiaApplet extends Applet.TextIconApplet`.

- **Panel icon overlay**: `_createIconOverlay()` replaces the child of
  `_applet_icon_box` with an `St.Bin` containing an `St.Widget` with
  `Clutter.FixedLayout`. Inside are `_applet_icon`, `_iconPercentLabel` and
  `_iconProfileLabel`. The labels are non-reactive. This follows the badge
  overlay pattern used by the Gemmifera and Sabauda applets in this repository.
  `_updateIconOverlay()` measures the optional percentage text (after setting
  the text and showing the label, because a hidden empty `St.Label` reports a
  width of 1 px), shrinks the font from `0.62 * iconSize` down to
  `MIN_ICON_FONT_SIZE` (7 px) if needed, and centers it. The profile letter is
  drawn at `(0, 0)` with colors from `PROFILE_COLORS`.
- **Icon selection**: `_setPanelIcon()` loads `icons/<name>` through
  `Gio.icon_new_for_string`; `_batteryIconForState()` selects a bucket (10%
  steps) and charging/full/unknown variants; `_createDeviceIcon()` selects
  menu device icons (with a theme icon fallback for device kinds without a
  custom icon).
- **Standard power logic**: `_setupPowerProxy()` watches
  `org.cinnamon.SettingsDaemon.Power` with `Gio.bus_watch_name` and creates the
  D-Bus proxy with `Interfaces.getDBusProxyAsync` (same mechanism as stock).
  `_devicesChanged()` calls `GetPrimaryDeviceRemote` and `GetDevicesRemote`,
  skips `LINE_POWER` and `UNKNOWN` devices, builds `DeviceItem` rows in
  `_devicesSection`, and updates the panel through `_showDeviceInPanel()` or
  `_showSummaryInPanel()` (including stock-compatible numbered summaries when
  several precise batteries exist). `_getDeviceStatus()` implements the same
  charging/discharging/full/empty/not-charging strings and plural handling as
  stock. `BrightnessSlider` implements the screen and keyboard D-Bus sliders
  (`org.cinnamon.SettingsDaemon.Power.Screen` / `.Keyboard`), step snapping,
  scroll and middle-click behavior. `DeviceItem` shows kind/vendor/model or a
  `device-aliases` alias, percentage and status. Power settings opens with
  `addSettingsAction(_("Power Settings"), "power")`.
- **Power profiles**: `_setupProfilesProxy()` asynchronously tries
  `net.hadess.PowerProfiles` at `/net/hadess/PowerProfiles`, then
  `org.freedesktop.UPower.PowerProfiles` at
  `/org/freedesktop/UPower/PowerProfiles`. `_readProfileProperties()` unpacks
  `Profiles` with `recursiveUnpack()` (GJS 128 returns inner `a{sv}` values as
  `GLib.Variant` objects with `deepUnpack()`, so `recursiveUnpack()` is used
  and variant values are unwrapped defensively). Profiles are sorted as
  Power Saver, Balanced, Performance. Switching calls
  `org.freedesktop.DBus.Properties.Set` with
  `(interface, "ActiveProfile", variant string)`; this needs no root because
  `tlp-pd` allows the active user. Property changes update the menu, the TLP
  header, the icon overlay and the tooltip.
- **TLP menu**: `_setupTlp()` loads the helper library, gates on
  `useTlp`/TLP >= 1.10, reads the probe cache, refreshes live state and builds
  `_tlpSection`. `_refreshTlpState()` reads `/run/tlp/*`, `/etc/tlp.conf` and
  sysfs (in `lib/energiaTlp.js`), merges cached probe data with live sysfs
  values, and derives battery-care capabilities. `_buildTlpSection()` creates
  the header, mode submenu, battery care submenu, device management submenu,
  effective settings submenu and hardware scan action. `_runTlpAction()` calls
  the helper, updates the probe cache when returned, notifies success/failure
  and refreshes the TLP section.
- **Settings**: `Settings.AppletSettings` binds all keys; the display
  settings call `_devicesChanged()`/`_updateIconOverlay()`/`_setupTlp()` as
  appropriate.
- **Cleanup**: `on_applet_removed_from_panel()` unregisters systray
  replacements, unwatches the csd-power bus name, disconnects proxies/settings
  signals and calls `_settings.finalize()`.

### 3.2 `lib/energiaTlp.js`

Loaded with a temporary `imports.searchPath` entry in `_loadLib(metadata)`
(path removed after the import). Exposes:

- `compareVersions(a, b)` and `detect(appPath, callback)`: runs
  `/usr/sbin/tlp --version` and parses `TLP version X.Y.Z`; supported when
  `>= 1.10.0`.
- `readState(batteryName)`: reads `/run/tlp/run.conf` (fallback `/etc/tlp.conf`),
  `/run/tlp/last_pwr`, `/run/tlp/manual_mode`, the battery list from
  `/sys/class/power_supply/BAT*` (or the configured battery), and per-battery
  capabilities: `charge_control_start_threshold`,
  `charge_control_end_threshold`, `charge_types` (active value between brackets
  and Long_Life detection), `conservation_mode`. Also collects TLP config keys
  and effective settings.
- `parseProbe(statSystem, statBattery)`: parses `tlp-stat -s` and
  `tlp-stat -b` output. Detects battery plugin mode: `percent` (ThinkPad
  thresholds, `START_CHARGE_THRESH_BATn`/`STOP_CHARGE_THRESH_BATn` ranges),
  `binary` (`charge_types` or `conservation_mode`, Lenovo plugins), and
  `mode: "none"` when no care capability is present. Extracts version, TLP
  service state, `tlp-pd` state, profile/power source, battery ranges and
  sysfs values.
- `readProbeCache()` / `writeProbeCache(entry)`: JSON cache in
  `~/.cache/energia@SirafimsBrain/tlp-probe.json`. Writes are asynchronous via
  `Gio.File.replace_contents_bytes_async`; the cache is keyed to the applet
  version/format in the entry.
- `runHelper(appPath, action, args, callback)`: runs
  `pkexec python3 <applet>/lib/tlpHelper.py <action> [args...]` with
  `Gio.Subprocess`. `pkexec` and `python3` are resolved with
  `GLib.find_program_in_path` with `/usr/bin/...` fallbacks. stdout is parsed
  as the helper's JSON; `pkexec` exit 126 is reported as `cancelled`, 127 as
  `not-found`.

### 3.3 `lib/tlpHelper.py`

Runs as root through `pkexec`. Allowed actions:

| Action | Arguments | Executed command |
| --- | --- | --- |
| `probe` | none | `tlp-stat -s`, `tlp-stat -b` |
| `start`, `ac`, `bat`, `usb`, `bayoff` | none | `/usr/sbin/tlp <action>` |
| `setcharge` | `<start 0..100> <stop 0..100> <BATn>` | `/usr/sbin/tlp setcharge ...` |
| `fullcharge`, `chargeonce`, `discharge`, `recalibrate` | `<BATn>` | `/usr/sbin/tlp <action> <BATn>` |

Validation is strict: battery names must match `^BAT[0-9]$`, thresholds must
be one to three digits in 0..100, argument counts are exact, and unknown
actions are rejected with `{"ok": false, "exit": 2, "message": "Invalid action
or arguments"}`. Commands are passed as argument arrays to `subprocess.run`
with `LC_ALL=C` and no shell. ANSI escapes are stripped, timeouts are 60 s for
`tlp-stat` and 180 s for TLP commands. The helper always returns one JSON object
on stdout: `ok`, `exit`, `message`, `stdout`, `stderr`, and `probe` with
`stat_system`, `stat_battery`, `stat_error`, `stat_exit`. Every successful
action also returns a fresh probe snapshot, so the applet updates its cached
hardware capabilities after each privileged action. For `probe`, a non-zero
`tlp-stat` exit marks the payload as failed.

## 4. Standard feature parity with `power@cinnamon.org` (Cinnamon 6.6.9)

Verified by reading `/usr/share/cinnamon/applets/power@cinnamon.org/applet.js`
and exercising the applet live:

| Stock function | Implemented in Energia |
| --- | --- |
| Device list, primary device, ignoring line power/unknown | `_devicesChanged()`, `_devicesSection` |
| Device rows with kind/vendor/model/alias, percentage, status | `DeviceItem`, `_getDeviceStatus()` |
| Status strings with plural forms | `_getDeviceStatus()` |
| Panel label modes (`labelinfo`: nothing/percentage/time/percentage_time) | `_showDeviceInPanel()`, `_showSummaryInPanel()` |
| Multi-battery summary and numbering | `_showSummaryInPanel()` |
| Tooltip | `_applyTooltip()` / `_baseTooltip` |
| Panel icons and brightness-only fallback | `_setPanelIcon()`, `_devicesChanged()` |
| Brightness and keyboard backlight sliders with step snapping | `BrightnessSlider` |
| Scroll on panel icon changes brightness | `_onScrollEvent()` |
| Middle click toggles keyboard backlight | `_onButtonPressEvent()` |
| Power profiles with active dot | `_setupProfilesProxy()`, `_updateProfileMenu()` |
| Power Settings menu action | `menu.addSettingsAction(..., "power")` |
| Systray replacement (`power`, `battery`) | constructor + removal cleanup |
| Panel edit mode, vertical panel, panel height changes | `_onPanelEditModeChanged()`, `on_panel_height_changed()`, `setAllowedLayout(BOTH)` |

Differences from stock are intentional: custom bundled SVG icons instead of
theme `xsi-*` icons; profile rows carry bundled icons; the tooltip appends the
active TLP profile when TLP control is active; summary label percentage/time
is a single translatable template (`%d%% (%d:%02d)`) instead of concatenated
translated pieces; no-battery systems keep the applet enabled when TLP control
is active (to allow TLP actions) instead of disabling the applet.

## 5. TLP integration details

- **Detection**: `/usr/sbin/tlp --version`; version >= 1.10.0 required. If TLP
  is missing or older, `_tlpEnabled` is false; for older TLP a translated
  "too old" info row is shown only when `useTlp` is enabled.
- **Profiles**: selected over D-Bus from `tlp-pd` (tested with TLP 1.10.2,
  which exposes both `net.hadess.PowerProfiles` and
  `org.freedesktop.UPower.PowerProfiles`). The profile list, active profile and
  version are read from the proxy.
- **Automatic vs manual mode**: `/run/tlp/manual_mode` presence indicates
  manual mode. `tlp start` returns to automatic; `tlp ac`/`tlp bat` apply the
  configured AC/battery profile manually. `/run/tlp/last_pwr` supplies the
  profile/power source fallback. The TLP header shows profile and mode; the
  active menu item has an active dot.
- **Battery care capability logic**: probe cache mode and live sysfs are
  merged. If `charge_control_start_threshold`/`end_threshold` exist (or probe
  says `percent`), two 5%-step sliders are shown (`ThresholdSlider`), with
  validation that start < stop before calling `setcharge`. If `charge_types`
  or `conservation_mode` exists (probe says `binary`), a `PopupSwitchMenuItem`
  toggles Long Life / Conservation mode: `setcharge 0 1 <BATn>` on, `setcharge
  0 0 <BATn>` off (TLP 15-lenovo plugin maps `charge_types` stop value 1 to
  Long_Life). Otherwise an informational row states that battery care is not
  available. Full charge, charge once, discharge and recalibrate actions are
  always listed for the selected battery.
- **Battery selection**: `tlp-battery` setting; empty selects the first
  `/sys/class/power_supply/BAT*` (and probe battery) automatically.
- **Last-known hardware probe**: `/run/tlp` gives the current state; the cached
  probe gives capabilities not present in sysfs/run.conf. "Scan TLP hardware"
  refreshes the cache via root `tlp-stat -s -b`.
- **Effective settings**: read-only submenu built from selected keys of
  `/run/tlp/run.conf` (`EFFECTIVE_CONFIG_KEYS`).

## 6. Panel icon statuses and icon set

51 SVGs, 16x16 viewBox, fixed palette (gray `#bebebe`, red `#ed333b`, orange
`#ff7800`, green `#33d17a`, blue `#62a0ea`, yellow `#f6d32d`). Icons are
original SVGs generated for this applet; the SVG prototypes in
`/home/sirafim/temp/1` were used only as visual style reference.

| Group | Files | Usage |
| --- | --- | --- |
| Battery level | `energia-battery-000` ... `100` (10% steps) | Discharging/not charging panel icon, battery device row |
| Charging | `energia-battery-charging-000` ... `100` | Charging/pending-charge panel icon and device row |
| Special battery | `energia-battery-full`, `-ac`, `-unknown` | Fully charged panel icon, no-battery TLP/no-device state, unknown/panel-edit state |
| Brightness | `energia-display-brightness`, `energia-keyboard-brightness` | No-battery fallback panel icon and slider icons |
| Devices | `energia-device-battery`, `-ups`, `-display`, `-mouse`, `-keyboard`, `-headset`, `-phone`, `-tablet`, `-computer`, `-printer`, `-camera`, `-generic` | Menu device rows |
| TLP | `energia-tlp-ok`, `-error`, `-auto`, `-manual`, `-battery-care`, `-usb`, `-bay`, `-settings`, `-power-saver`, `-balanced`, `-performance` | Menu icons for TLP sections/actions and profiles |
| Misc | `energia-refresh` | Scan/recalibrate action |

Overlay layers on top of the panel icon: percentage digits (optional,
`show-icon-label`, color `icon-label-color`) and TLP profile letter (`S` green,
`B` blue, `P` orange, optional `show-tlp-profile`). Profile letter is omitted
when TLP control is disabled or no profile is known.

## 7. Settings schema

```text
layout1: pages [page-general, page-icon, page-tlp]
page-general (General)  -> section-display (Display):   labelinfo, showmulti
page-icon (Panel icon)  -> section-icon (Panel icon):   show-icon-label,
                                                        icon-label-color,
                                                        show-tlp-profile
page-tlp (TLP)          -> section-tlp (TLP):           use-tlp, tlp-battery
```

Defaults: `labelinfo="nothing"`, `showmulti=false`, `show-icon-label=false`,
`icon-label-color="#ffffff"`, `show-tlp-profile=true`, `use-tlp=true`,
`tlp-battery=""`. All UI strings are localized through `settings-schema.json`
description/options extraction into the POT.

## 8. Localization

- `main()` binds the UUID domain with `Gettext.bindtextdomain` and reassigns
  module-level `_` and `ngettext` to `Gettext.dgettext`/`Gettext.dngettext`
  (the same pattern as Gemmifera/Sabauda, because Cinnamon's runtime globals
  are read-only).
- `po/energia@SirafimsBrain.pot` contains 127 entries: all `_()`/`ngettext()`
  strings from `applet.js`, schema titles/descriptions/tooltips/options, and
  metadata name/description. Entries with printf directives are marked
  `#, javascript-format`.
- `po/ru.po` translates every entry with 3 Russian plural forms consistent
  with the header (`nplurals=3; plural=(n%10==1 && n%100!=11 ? 0 : n%10>=2 &&
  n%10<=4 && (n%100<12 || n%100>14) ? 1 : 2)`). `msgfmt -c` passes.
- Runtime translation was verified live with the compiled
  `~/.local/share/locale/ru/LC_MESSAGES/energia@SirafimsBrain.mo`; the menu,
  TLP submenus, profile names and notifications appear in Russian. Moving the
  `.mo` away during a session did not switch the already-running Cinnamon
  process to English because libc/Gettext caches catalogs per process; this is
  not an applet defect. English is the source/fallback.

## 9. Verification record

### 9.1 Static checks (passed)

- `node --check applet.js` and `node --check lib/energiaTlp.js`.
- `python3 -m py_compile lib/tlpHelper.py` (`__pycache__` removed afterwards).
- JSON parse of `metadata.json`, `info.json`, `settings-schema.json`.
- XML parse of all 51 SVG icons.
- `msgfmt -c -o /dev/null po/ru.po`.
- Unit tests with CJS: `readState()` on this machine (BAT0 `charge_types`
  binary mode, 71 config keys, `/run/tlp/last_pwr` = `1 0`), `parseProbe()`
  with ThinkPad percentage sample and Lenovo `charge_types` sample,
  `detect()` returning `{installed: true, version: "1.10.2", supported: true}`,
  version parse from `--- TLP 1.10.2 ---`.
- D-Bus proxy probe in CJS: `Profiles` JSON after `recursiveUnpack()` is
  `[{Profile:"power-saver",...},{Profile:"balanced",...},{Profile:"performance",...}]`.
- `tlpHelper.py` as non-root: invalid args rejected; `setcharge` returns the
  expected TLP "missing root privilege" error inside valid JSON; `probe`
  returns serialized `tlp-stat -s` and the non-zero exit for unprivileged
  `tlp-stat -b`.

### 9.2 Live Cinnamon 6.6.9 checks (LMDE 7, X11)

Installed a dev symlink from
`~/.local/share/cinnamon/applets/energia@SirafimsBrain`, compiled the Russian
catalog, added `panel1:right:2:energia@SirafimsBrain:20` to
`org.cinnamon enabled-applets`, and reloaded the applet with
`org.Cinnamon.ReloadXlet`. The first load exposed an applet bug
(`this._iconSize` shadowed the base class property); renamed to
`_getIconSize()` and reloaded. Final log shows:
`Loaded applet energia@SirafimsBrain ...` and
`Energia: TLP 1.10.2 available; TLP controls enabled`, with no applet errors.

Observed live state:

- Devices: 1 battery (`BYD L24B3PK2`, 98%, fully charged), panel icon
  `energia-battery-full.svg`; tooltip/status Russian "Полностью заряжена";
  device row shows name/percentage/status and icon; brightness and keyboard
  sliders appear (csd-power Screen/Keyboard proxies available).
- Profiles: `["power-saver", "balanced", "performance"]`, active `balanced`,
  version `tlp-pd 1.10.2`; profile rows have icons and active dot on Balanced.
- TLP section: header `TLP 1.10.2: Сбалансированный — Автоматическое
  переключение профиля`; submenus TLP mode, Battery care, Device power
  management, Effective TLP settings (23 keys), Scan TLP hardware.
- Battery care on this hardware: binary mode `charge_types` for BAT0, switch
  "Режим долгого срока службы (BAT0)" (off), plus Charge to full, Charge once,
  Discharge battery, Recalibrate battery; icon preview shows the switch and
  actions.
- Profile switching through the applet (`_changeProfile("performance")` then
  back to `balanced`): `/run/tlp/last_pwr` changed `1 0` -> `0 0` -> `1 0`,
  menu/TLP header and icon overlay letter updated `B` -> `P` -> `B`.
- Settings bound callbacks (simulated through the instance JSON file plus
  `remoteUpdate`, the same path as the settings dialog): `labelinfo=percentage`
  set panel label to `98%`; `show-icon-label=true` showed 98 centered inside
  the 24x24 icon at (3,3) with 18x18 bounds; `show-tlp-profile=false` hid the
  letter; `use-tlp=false` removed all TLP rows and hid the profile letter;
  re-enabling restored TLP rows and letter; all test settings were reset to
  defaults.
- Panel edit mode and no-TLP fallback code paths were reviewed; no-TLP
  behavior was approximated with `use-tlp=false` (TLP rows hidden, standard
  menu/icon/label continue to work).
- Real applet screenshot saved as `screenshot.png` (main menu with expanded
  Battery care submenu and the panel icon with profile letter `B`).
- Icon contact sheet at 24x24 rendered with GdkPixbuf; all 51 SVGs render and
  are distinguishable.

### 9.3 Not verified live

- Privileged TLP actions through `pkexec` (TLP mode start/ac/bat, battery
  switch/thresholds, full charge, charge once, discharge, recalibrate, USB
  autosuspend, optical drive off, Scan TLP hardware). They require an
  interactive Polkit password prompt that was not triggered non-interactively;
  helper validation/error paths and JSON were tested instead.
- Real TLP-absent and TLP-older-than-1.10 environments (logic reviewed; TLP
  section suppression tested via `use-tlp=false`).
- Hardware with percentage charge thresholds (ThinkPad sample parsed in unit
  tests only; this laptop exposes `charge_types` only), multiple batteries,
  other device kinds, and non-smooth CSD brightness/backlight behavior.
- Actual mouse clicks, scroll-wheel brightness, middle-click backlight toggle
  and the settings dialog UI itself (only the underlying bindings/overlay were
  exercised programmatically).
- Cinnamon 6.8 / Wayland (not targeted and not claimed).
- Upstream `validate-spice` and `cinnamon-spices-makepot` were not available
  locally; layout was checked manually against the rules in `AGENTS.md`.

## 10. Changes

- 0.1.1 — bugfix pass over the prototype: helper accepts multi-digit
  battery names (`BAT10`+), NaN guards for slider values and device
  seconds/percentage, destroyed-applet guards and signal cleanup for the
  brightness sliders and profile changes, probe cache written only after a
  successful `tlp-stat` run, live sysfs battery mode preferred over cached
  probe data, `ThinkPad Battery Status` probe sections parsed, panel
  icon-size changes refresh the overlay, effective-profile fallback for the
  icon letter/tooltip, battery-care actions hidden when no battery is
  present, threshold slider snapped to 5% steps.
- 0.1.0 — initial development version: standard Cinnamon 6.6 power applet
  functionality on custom SVG icons, optional TLP 1.10+ controls via D-Bus
  profiles and a pkexec/Python helper, icon overlays for percentage and TLP
  profile letter, settings, English/Russian localization.

## 11. License and upstream notes

GPL-3.0 (`LICENSE` in the applet files). The standard power behavior mirrors
Cinnamon's `power@cinnamon.org` applet (Cinnamon is GPL/LGPL); this applet's
code, SVG icons, helper and UI were written for this project. No external
source files were copied verbatim.
