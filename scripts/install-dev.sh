#!/usr/bin/env bash
# Install the Sabauda applet from this dev checkout into the current user's
# Cinnamon session, enable it on panel 1 (right side) and reload it.
# Usage: scripts/install-dev.sh [--no-enable]

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
UUID="sabauda@SirafimsBrain"
SOURCE="$REPO_ROOT/$UUID/files/$UUID"
TARGET="$HOME/.local/share/cinnamon/applets/$UUID"
ENABLE=1

if [ "${1:-}" = "--no-enable" ]; then
    ENABLE=0
fi

if [ ! -d "$SOURCE" ]; then
    echo "Source applet directory not found: $SOURCE" >&2
    exit 1
fi

mkdir -p "$(dirname "$TARGET")"

if [ -e "$TARGET" ] && [ ! -L "$TARGET" ]; then
    echo "Refusing to replace non-symlink directory: $TARGET" >&2
    exit 1
fi

ln -sfn "$SOURCE" "$TARGET"
echo "Installed dev copy: $TARGET -> $SOURCE"

# Install translations the same way Cinnamon's own harvester does: compile
# every po/<lang>.po into ~/.local/share/locale/<lang>/LC_MESSAGES/<UUID>.mo.
if [ -d "$SOURCE/po" ]; then
    for po in "$SOURCE/po"/*.po; do
        [ -e "$po" ] || continue
        lang="$(basename "$po" .po)"
        locale_dir="$HOME/.local/share/locale/$lang/LC_MESSAGES"
        mkdir -p "$locale_dir"
        if ! msgfmt -c "$po" -o "$locale_dir/$UUID.mo"; then
            echo "Invalid translation file: $po" >&2
            exit 1
        fi
        echo "Installed translation: $lang"
    done
fi

if [ "$ENABLE" -eq 1 ]; then
    python3 - "$UUID" <<'PY'
import sys
from gi.repository import Gio

uuid = sys.argv[1]
settings = Gio.Settings.new("org.cinnamon")
items = list(settings.get_strv("enabled-applets"))
if not any(item.split(":")[3:4] == [uuid] for item in items):
    items.append(f"panel1:right:12:{uuid}:15")
    settings.set_strv("enabled-applets", items)
    print(f"Enabled on panel 1: {uuid}")
else:
    print(f"Already enabled: {uuid}")
PY
fi

# Reload the applet. Changes to lib/ modules need a full Cinnamon restart
# (org.Cinnamon.RestartCinnamon true) because Cinnamon caches loaded modules.
if timeout 10 gdbus call --session --dest org.Cinnamon --object-path /org/Cinnamon \
    --method org.Cinnamon.ReloadXlet "$UUID" APPLET >/dev/null 2>&1; then
    echo "Reloaded applet: $UUID"
else
    echo "Cinnamon is not reachable; applet will load on the next session start."
fi
