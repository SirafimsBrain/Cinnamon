# Alternative Energy Manager

Power management applet for the Cinnamon desktop (Linux Mint / LMDE).

When TLP is not installed, the applet provides the same functions as the stock
Cinnamon Power Manager applet: battery and device status, percentage and time
labels, brightness and keyboard backlight sliders, power profiles and power
settings. When TLP 1.10 or newer is installed, the menu also controls TLP:
power profiles, automatic and manual TLP modes, battery care, charge
thresholds, full charge, charge once, discharge, recalibration, USB
autosuspend, optical drive power off, effective TLP settings and hardware
scanning.

The applet uses [Semantic Versioning](https://semver.org/); the current version
is listed in `metadata.json`.

| Item | Details |
| --- | --- |
| **UUID** | `energia@SirafimsBrain` |
| **Supported Cinnamon** | 6.6 (tested on LMDE 7, Cinnamon 6.6.9, X11) |
| **Standard power dependencies** | None beyond a standard Cinnamon 6.6 installation |
| **TLP control dependencies** | TLP 1.10 or newer with `tlp-pd` (LMDE 7 repository package `tlp`, version 1.10.2). Privileged TLP actions use `pkexec` (package `pkexec`, installed by default). Python 3 is used with the standard library only. |
| **Extra packages needed** | None for the standard power functions. For the TLP controls, install the `tlp` package (version 1.10 or newer, available in LMDE 7 repositories); no additional Python packages or other libraries are required. |
| **Interface languages** | English (source and fallback), Russian |
| **License** | GPL-3.0 |

---

## Usage

| Action | Result |
| --- | --- |
| Left-click the panel icon | Open or close the power menu |
| Scroll on the panel icon | Adjust display brightness (when the brightness service is available) |
| Middle-click the panel icon | Toggle keyboard backlight (when the keyboard backlight service is available) |
| Click a profile row | Switch the active power profile (Power Saver, Balanced, Performance) |
| Click a TLP submenu | Open TLP mode, battery care, device power management or effective settings |
| Right-click the panel icon | Open the standard Cinnamon applet context menu (configure, remove, etc.) |

Each battery device is shown with its icon, name or alias, percentage and
status (charging, fully charged, using battery power, time remaining, etc.).
The panel tooltip shows the device status, with the active TLP profile appended
when TLP control is active.

## Features

### Standard power functions

- Device list from Cinnamon's power service (`org.cinnamon.SettingsDaemon.Power`),
  including battery, UPS, mouse, keyboard, headset, phone, tablet, camera and
  other device kinds, with custom device aliases support.
- Battery status strings with localized plural forms for charging and
  discharging time.
- Panel label modes: hide label, percentage, time remaining, or percentage with
  time remaining.
- Optional always-show-all-batteries mode with numbered summary labels.
- Power profiles from `power-profiles-daemon` or `tlp-pd` over D-Bus
  (`net.hadess.PowerProfiles`, with the `org.freedesktop.UPower.PowerProfiles`
  fallback), including an active-profile indicator in the menu and on the panel
  icon.
- Brightness slider and keyboard backlight slider, with brightness scroll on
  the panel icon and keyboard backlight toggle on middle-click.
- "Power Settings" menu entry that opens Cinnamon's Power settings.
- Panel edit mode handling, systray replacement for legacy `power` and
  `battery` tray icons, and vertical panel support.

### TLP control (TLP 1.10 or newer)

TLP controls appear only when the `tlp` binary is found and its version is
1.10 or newer, and the "Control TLP when available" setting is enabled. If TLP
is missing, older, or disabled, the applet behaves as a standard power applet
and hides all TLP rows.

- **TLP status header**: TLP version, active profile and the current switching
  mode (automatic or manual).
- **Profiles**: Power Saver, Balanced and Performance selected through
  `tlp-pd` over D-Bus. Switching does not require root.
- **TLP mode**: automatic profile switching (`tlp start`), apply AC profile
  (`tlp ac`), apply battery profile (`tlp bat`).
- **Battery care**: detected from the hardware capabilities:
  - Binary mode (for example Lenovo `charge_types` Long Life/Standard or
    `conservation_mode`): a Long life mode switch that calls
    `tlp setcharge 0 <0|1> <BATn>`.
  - Percentage mode (for example ThinkPad charge thresholds): 5%-step start
    and stop threshold sliders with Apply (`tlp setcharge <start> <stop> <BATn>`).
  - Always available on the selected battery: Charge to full (`tlp fullcharge`),
    Charge once (`tlp chargeonce`), Discharge battery (`tlp discharge`),
    Recalibrate battery (`tlp recalibrate`).
- **Device power management**: enable USB autosuspend now (`tlp usb`) and power
  off the optical drive (`tlp bayoff`).
- **Effective TLP settings**: read-only list of effective values from
  `/run/tlp/run.conf`.
- **Scan TLP hardware**: runs `tlp-stat -s` and `tlp-stat -b` with root
  privileges and caches the parsed result in
  `~/.cache/energia@SirafimsBrain/tlp-probe.json`.
- **Battery selection**: leave "Battery for charge thresholds" empty to use the
  first battery found by TLP or enter a battery name such as `BAT0`.

Privileged TLP commands (`start`, `ac`, `bat`, `usb`, `bayoff`, `setcharge`,
`fullcharge`, `chargeonce`, `discharge`, `recalibrate`, and the hardware scan)
run through a bundled helper script started with `pkexec`. Cinnamon's Polkit
agent asks for authorization; cancelling shows an "Authorization was cancelled"
notification. The helper accepts only a fixed list of actions and validates
every argument; no shell is used.

### Panel icons and overlay

All status icons are bundled SVG files in `icons/` (51 files):

- `energia-battery-000.svg` ... `energia-battery-100.svg`: battery level in
  10% steps (red for critical, orange for low, neutral for medium, green for
  high).
- `energia-battery-charging-000.svg` ... `energia-battery-charging-100.svg`:
  charging levels with a lightning symbol.
- `energia-battery-full.svg`, `energia-battery-ac.svg`,
  `energia-battery-unknown.svg`.
- `energia-display-brightness.svg`, `energia-keyboard-brightness.svg`: shown
  when no battery is present and brightness or backlight is available.
- `energia-device-*.svg`: menu icons for device kinds (battery, UPS, display,
  mouse, keyboard, headset, phone, tablet, computer, printer, camera, generic).
- `energia-tlp-*.svg`: TLP profile, battery care, mode, device, settings, ok
  and error icons, plus `energia-refresh.svg`.

The percentage can be drawn as digits over the panel icon ("Show percentage on
the icon", off by default). The first letter of the active TLP profile is drawn
in the top-left corner of the panel icon when TLP control is active and "Show
TLP profile on the icon" is enabled (green `S` for Power Saver, blue `B` for
Balanced, orange `P` for Performance).

## Settings

Settings are available in the standard Cinnamon applet configuration dialog.

| Page | Setting | Key | Default | Description |
| --- | --- | --- | --- | --- |
| General | Display | `labelinfo` | `nothing` | Panel label: Show percentage, Show time remaining, Show percentage and time remaining, Hide label |
| General | Always show all batteries | `showmulti` | `false` | Show all batteries in the panel even when one is marked primary |
| Panel icon | Show percentage on the icon | `show-icon-label` | `false` | Draw battery percentage digits over the panel icon |
| Panel icon | Icon text color | `icon-label-color` | `#ffffff` | Color of the percentage digits |
| Panel icon | Show TLP profile on the icon | `show-tlp-profile` | `true` | Draw the active TLP profile letter in the top-left corner |
| TLP | Control TLP when available | `use-tlp` | `true` | Show TLP controls when TLP 1.10 or newer is installed |
| TLP | Battery for charge thresholds | `tlp-battery` | empty | Battery name for battery care actions, for example `BAT0` |

## Notes

- The applet makes no network requests and downloads no code at runtime. All
  icons, helper scripts and translations are shipped with the applet.
- The hardware scan cache is stored only in the user cache directory.
- TLP battery care options depend on the capabilities exposed by the hardware
  and the TLP battery plugin. Unsupported actions return an error notification
  with the TLP message.
- Target environment: LMDE 7, Cinnamon 6.6.9, X11. Cinnamon 6.8 and Wayland
  are not declared in `metadata.json` and were not tested.
- Behavior and menu structure follow the stock Cinnamon Power Manager applet
  for the standard functions; the TLP integration is original code.

## License

GPL-3.0. See `files/energia@SirafimsBrain/LICENSE`.
