#!/usr/bin/env python3
# Alternative Energy Manager - TLP helper.
#
# This helper is started by the applet through the system Polkit helper
# (pkexec) so that privileged TLP commands run without a password helper of
# our own. It accepts only a fixed list of actions and strict argument
# formats; nothing from the command line is passed to a shell.
#
# Usage: tlpHelper.py <action> [args]
#   probe
#   start | ac | bat | usb | bayoff
#   setcharge <start 0..100> <stop 0..100> <BATn>
#   fullcharge|chargeonce|discharge|recalibrate <BATn>
#
# Output: one JSON object on stdout.

import json
import os
import re
import subprocess
import sys

TLP = "/usr/sbin/tlp"
TLP_STAT = "/usr/bin/tlp-stat"
ANSI_RE = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")
BATTERY_RE = re.compile(r"^BAT[0-9]+$")
THRESHOLD_RE = re.compile(r"^[0-9]{1,3}$")

NO_ARG_ACTIONS = {"probe", "start", "ac", "bat", "usb", "bayoff"}
BATTERY_ACTIONS = {"fullcharge", "chargeonce", "discharge", "recalibrate"}


def _clean(text):
    return ANSI_RE.sub("", text or "").strip()


def _env():
    env = dict(os.environ)
    env["LC_ALL"] = "C"
    env["LANG"] = "C"
    return env


def _run(argv, timeout=180):
    if not os.path.exists(argv[0]):
        return 127, "", "%s not found" % argv[0]
    try:
        proc = subprocess.run(
            argv,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=timeout,
            env=_env(),
            text=True,
            errors="replace",
        )
        return proc.returncode, _clean(proc.stdout), _clean(proc.stderr)
    except subprocess.TimeoutExpired:
        return 124, "", "Command timed out: %s" % " ".join(argv)
    except OSError as exc:
        return 126, "", str(exc)


def _probe():
    rc_s, out_s, err_s = _run([TLP_STAT, "-s"], timeout=60)
    rc_b, out_b, err_b = _run([TLP_STAT, "-b"], timeout=60)
    return {
        "stat_system": out_s,
        "stat_battery": out_b,
        "stat_error": "\n".join(part for part in (err_s, err_b) if part),
        "stat_exit": rc_s if rc_s != 0 else rc_b,
    }


def _fail(message):
    return {"ok": False, "exit": 2, "message": message, "stdout": "", "stderr": ""}


def _validate(action, args):
    if action in NO_ARG_ACTIONS:
        return len(args) == 0
    if action == "setcharge":
        if len(args) != 3:
            return False
        if not THRESHOLD_RE.match(args[0]) or not THRESHOLD_RE.match(args[1]):
            return False
        if not (0 <= int(args[0]) <= 100 and 0 <= int(args[1]) <= 100):
            return False
        return bool(BATTERY_RE.match(args[2]))
    if action in BATTERY_ACTIONS:
        return len(args) == 1 and bool(BATTERY_RE.match(args[0]))
    return False


def _command_for(action, args):
    if action == "probe":
        return None
    if action in NO_ARG_ACTIONS:
        return [TLP, action]
    if action == "setcharge":
        return [TLP, "setcharge", args[0], args[1], args[2]]
    if action in BATTERY_ACTIONS:
        return [TLP, action, args[0]]
    return None


def main():
    if len(sys.argv) < 2:
        payload = _fail("Missing action")
    else:
        action = sys.argv[1]
        args = sys.argv[2:]
        if not _validate(action, args):
            payload = _fail("Invalid action or arguments")
        else:
            argv = _command_for(action, args)
            payload = {"ok": True, "exit": 0, "stdout": "", "stderr": ""}
            if argv is not None:
                rc, out, err = _run(argv)
                payload["exit"] = rc
                payload["stdout"] = out
                payload["stderr"] = err
                payload["ok"] = rc == 0
                if rc != 0:
                    payload["message"] = err or out or ("tlp exited with code %d" % rc)
            probe = _probe()
            payload["probe"] = probe
            if action == "probe" and probe["stat_exit"] != 0:
                payload["ok"] = False
                payload["exit"] = probe["stat_exit"]
                payload["message"] = probe["stat_error"] or (
                    "tlp-stat exited with code %d" % probe["stat_exit"])

    sys.stdout.write(json.dumps(payload, ensure_ascii=False))
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
