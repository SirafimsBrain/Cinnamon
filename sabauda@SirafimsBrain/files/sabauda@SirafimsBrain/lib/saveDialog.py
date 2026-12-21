#!/usr/bin/env python3
"""Out-of-process "Save as" dialog for the Sabauda annotation editor.

The editor runs inside the Cinnamon process. A GTK window created in that
process freezes the shell, so the file chooser runs here in its own process.

The configuration is read from stdin as JSON:
    title, cancel, save, folder, name, filters [{name, patterns, default}]

On accept the script writes a JSON object {"path": ..., "filter": ...} to
stdout. Exit codes: 0 = accepted, 1 = cancelled, 2 = error (message on stderr).
"""

import json
import os
import sys

import gi
gi.require_version("Gtk", "3.0")
from gi.repository import Gtk


def fail(message):
    sys.stderr.write(str(message))
    return 2


def main():
    try:
        config = json.load(sys.stdin)
    except Exception as error:
        return fail(error)

    dialog = Gtk.FileChooserDialog(
        title=str(config.get("title") or "Save as"),
        action=Gtk.FileChooserAction.SAVE,
    )
    dialog.add_button(str(config.get("cancel") or "Cancel"), Gtk.ResponseType.CANCEL)
    dialog.add_button(str(config.get("save") or "Save"), Gtk.ResponseType.ACCEPT)
    dialog.set_default_response(Gtk.ResponseType.ACCEPT)
    dialog.set_do_overwrite_confirmation(True)
    dialog.set_keep_above(True)
    dialog.set_position(Gtk.WindowPosition.CENTER)

    default_filter = None
    for entry in config.get("filters") or []:
        file_filter = Gtk.FileFilter()
        file_filter.set_name(str(entry.get("name") or ""))
        for pattern in entry.get("patterns") or []:
            file_filter.add_pattern(str(pattern))
        dialog.add_filter(file_filter)
        if entry.get("default") and default_filter is None:
            default_filter = file_filter
    if default_filter is not None:
        dialog.set_filter(default_filter)

    folder = os.path.expanduser(str(config.get("folder") or ""))
    if folder:
        try:
            os.makedirs(folder, exist_ok=True)
            dialog.set_current_folder(folder)
        except Exception:
            # The dialog falls back to its own current folder.
            pass
    name = str(config.get("name") or "")
    if name:
        dialog.set_current_name(name)

    response = dialog.run()
    result = None
    if response == Gtk.ResponseType.ACCEPT:
        path = dialog.get_filename() or ""
        active = dialog.get_filter()
        result = {
            "path": path,
            "filter": active.get_name() if active is not None else "",
        }
    dialog.destroy()
    if result and result["path"]:
        sys.stdout.write(json.dumps(result))
        return 0
    return 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as error:
        sys.exit(fail(error))
