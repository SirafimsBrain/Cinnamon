#!/usr/bin/python3
# Custom settings widget: file format selector without a popup menu.
# GtkComboBox uses a GtkTreeMenu popup with its own GTK grab. If that popup
# is hidden without releasing the grab, xlet-settings stops responding to
# input. A row of radio buttons has no popup and no such grab.

from gi.repository import Gtk
from JsonSettingsWidgets import *


class FileFormat(SettingsWidget):
    def __init__(self, info, key, settings):
        SettingsWidget.__init__(self)
        self.key = key
        self.settings = settings
        self._updating = False
        self._buttons = {}

        self.label = SettingsLabel(info.get("description", ""))
        self.pack_start(self.label, False, False, 0)

        self.content_widget = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=12)
        self.pack_end(self.content_widget, False, False, 0)

        group = None
        for text, value in info.get("options", {}).items():
            button = Gtk.RadioButton.new_with_label_from_widget(group, text)
            button.set_valign(Gtk.Align.CENTER)
            if group is None:
                group = button
            button.connect("toggled", self._on_toggled, value)
            self.content_widget.pack_start(button, False, False, 0)
            self._buttons[value] = button

        self.set_tooltip_text(info.get("tooltip", ""))
        self.settings.listen(self.key, self._on_setting_changed)
        self._on_setting_changed(self.key, self.settings.get_value(self.key))

    def _on_setting_changed(self, key, value):
        button = self._buttons.get(value)
        if button is None:
            return
        self._updating = True
        try:
            if not button.get_active():
                button.set_active(True)
        finally:
            self._updating = False

    def _on_toggled(self, button, value):
        if self._updating or not button.get_active():
            return
        if self.settings.get_value(self.key) != value:
            self.settings.set_value(self.key, value)
