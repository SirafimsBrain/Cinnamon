// TLP discovery, runtime state reading and privileged action bridge for the
// Alternative Energy Manager applet.
//
// Reading TLP state (run.conf, last_pwr, manual_mode, sysfs battery files)
// needs no privileges. Changing TLP settings needs root: the helper script
// lib/tlpHelper.py is started through the system Polkit helper (pkexec),
// which asks the user for authorization through Cinnamon's Polkit agent.

const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const ByteArray = imports.byteArray;

const TLP_BIN = "/usr/sbin/tlp";
const TLP_STAT = "/usr/bin/tlp-stat";
const RUN_CONF = "/run/tlp/run.conf";
const ETC_CONF = "/etc/tlp.conf";
const MANUAL_FILE = "/run/tlp/manual_mode";
const LAST_PWR_FILE = "/run/tlp/last_pwr";
const POWER_SUPPLY_DIR = "/sys/class/power_supply";
const IDEAPAD_DRIVER_DIR = "/sys/bus/platform/drivers/ideapad_acpi";

const PROFILE_BY_CODE = {
    "0": "performance",
    "1": "balanced",
    "2": "power-saver",
};

const CACHE_VERSION = 1;

function readTextFile(path) {
    try {
        const result = GLib.file_get_contents(path);
        if (!Array.isArray(result) || !result[0]) {
            return null;
        }
        if (typeof TextDecoder !== "undefined") {
            return new TextDecoder("utf-8").decode(result[1]);
        }
        return ByteArray.toString(result[1]);
    } catch (e) {
        return null;
    }
}

function readIntFile(path) {
    const text = readTextFile(path);
    if (text === null) {
        return null;
    }
    const value = parseInt(text.trim(), 10);
    return isNaN(value) ? null : value;
}

function trimQuotes(value) {
    const text = String(value || "").trim();
    if (text.length >= 2 &&
        ((text.startsWith("\"") && text.endsWith("\"")) ||
         (text.startsWith("'") && text.endsWith("'")))) {
        return text.slice(1, -1);
    }
    return text;
}

var versionParts = function(version) {
    return String(version || "")
        .split(/[^0-9]+/)
        .filter(part => part.length > 0)
        .map(part => parseInt(part, 10));
};

var compareVersions = function(left, right) {
    const a = versionParts(left);
    const b = versionParts(right);
    const length = Math.max(a.length, b.length);
    for (let i = 0; i < length; i++) {
        const av = i < a.length ? a[i] : 0;
        const bv = i < b.length ? b[i] : 0;
        if (av !== bv) {
            return av < bv ? -1 : 1;
        }
    }
    return 0;
};

var getHelperPath = function(appPath) {
    return GLib.build_filenamev([String(appPath || ""), "lib", "tlpHelper.py"]);
};

var getCachePath = function() {
    return GLib.build_filenamev([
        GLib.get_user_cache_dir(),
        "energia@SirafimsBrain",
        "tlp-probe.json",
    ]);
};

// Runs `<tlp> --version` without privileges and reports whether TLP 1.10+
// is available. Callback receives { installed, version, supported, reason }.
var detect = function(appPath, callback) {
    const result = {
        installed: false,
        version: null,
        supported: false,
        reason: "",
    };

    if (!GLib.file_test(TLP_BIN, GLib.FileTest.IS_EXECUTABLE) ||
        !GLib.file_test(TLP_STAT, GLib.FileTest.IS_EXECUTABLE)) {
        callback(result);
        return;
    }
    result.installed = true;

    let proc;
    try {
        proc = Gio.Subprocess.new(
            [TLP_BIN, "--version"],
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
    } catch (e) {
        result.reason = "spawn: " + e.message;
        callback(result);
        return;
    }

    proc.communicate_utf8_async(null, null, (process, res) => {
        let out = "";
        let err = "";
        try {
            const finished = process.communicate_utf8_finish(res);
            out = finished[1] || "";
            err = finished[2] || "";
        } catch (e) {
            result.reason = "version: " + e.message;
            callback(result);
            return;
        }
        const text = out || err;
        const match = text.match(/TLP\s+version\s+([0-9]+(?:\.[0-9]+)*)/i);
        if (!match) {
            result.reason = "version-parse";
            callback(result);
            return;
        }
        result.version = match[1];
        result.supported = compareVersions(result.version, "1.10.0") >= 0;
        if (!result.supported) {
            result.reason = "old-version";
        }
        callback(result);
    });
};

var readConfig = function() {
    const paths = [RUN_CONF, ETC_CONF];
    for (let i = 0; i < paths.length; i++) {
        const text = readTextFile(paths[i]);
        if (text === null) {
            continue;
        }
        const config = {};
        const lines = text.split("\n");
        for (let j = 0; j < lines.length; j++) {
            const line = lines[j].trim();
            if (!line || line.startsWith("#")) {
                continue;
            }
            const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
            if (!match) {
                continue;
            }
            if (!(match[1] in config)) {
                config[match[1]] = trimQuotes(match[2]);
            }
        }
        if (Object.keys(config).length > 0) {
            return config;
        }
    }
    return {};
};

var readManualMode = function() {
    if (!GLib.file_test(MANUAL_FILE, GLib.FileTest.EXISTS)) {
        return null;
    }
    const text = readTextFile(MANUAL_FILE);
    if (text === null) {
        // The file exists but is not readable: manual mode is active, the
        // selected profile cannot be determined.
        return { code: "unknown", profile: null };
    }
    const code = text.trim();
    return {
        code: code,
        profile: PROFILE_BY_CODE[code] || null,
    };
};

var readLastPower = function() {
    const text = readTextFile(LAST_PWR_FILE);
    const result = { profile: null, powerSource: null };
    if (!text) {
        return result;
    }
    const parts = text.trim().split(/\s+/);
    if (parts.length >= 1) {
        result.profile = PROFILE_BY_CODE[parts[0]] || null;
    }
    if (parts.length >= 2) {
        if (parts[1] === "0") {
            result.powerSource = "AC";
        } else if (parts[1] === "1") {
            result.powerSource = "battery";
        }
    }
    return result;
};

function findConservationModePath() {
    if (!GLib.file_test(IDEAPAD_DRIVER_DIR, GLib.FileTest.IS_DIR)) {
        return null;
    }
    try {
        const dir = Gio.File.new_for_path(IDEAPAD_DRIVER_DIR);
        const enumerator = dir.enumerate_children(
            "standard::name,standard::type",
            Gio.FileQueryInfoFlags.NONE,
            null);
        let info;
        while ((info = enumerator.next_file(null)) !== null) {
            if (info.get_file_type() !== Gio.FileType.DIRECTORY) {
                continue;
            }
            const candidate = GLib.build_filenamev([
                IDEAPAD_DRIVER_DIR,
                info.get_name(),
                "conservation_mode",
            ]);
            if (GLib.file_test(candidate, GLib.FileTest.EXISTS)) {
                enumerator.close(null);
                return candidate;
            }
        }
        enumerator.close(null);
    } catch (e) {
        global.logError("Energia: cannot inspect ideapad driver directory: " + e.message);
    }
    return null;
}

function listBatteryNames() {
    const names = [];
    try {
        const dir = Gio.File.new_for_path(POWER_SUPPLY_DIR);
        const enumerator = dir.enumerate_children(
            "standard::name",
            Gio.FileQueryInfoFlags.NONE,
            null);
        let info;
        while ((info = enumerator.next_file(null)) !== null) {
            const name = info.get_name();
            if (!/^BAT[0-9]+$/.test(name)) {
                continue;
            }
            const present = readTextFile(POWER_SUPPLY_DIR + "/" + name + "/present");
            if (present !== null && present.trim() === "0") {
                continue;
            }
            names.push(name);
        }
        enumerator.close(null);
    } catch (e) {
        global.logError("Energia: cannot list batteries: " + e.message);
    }
    names.sort();
    return names;
}

function parseChargeTypes(text) {
    const value = String(text || "").trim();
    const activeMatch = value.match(/\[([^\]]+)\]/);
    return {
        raw: value,
        active: activeMatch ? activeMatch[1].trim() : null,
        longLifeActive: !!(activeMatch && /^long_life$/i.test(activeMatch[1].trim())),
    };
}

function readBattery(name, conservationPath) {
    const base = POWER_SUPPLY_DIR + "/" + name;
    const capacity = readIntFile(base + "/capacity");
    const status = (readTextFile(base + "/status") || "").trim() || null;
    const chargeTypesRaw = readTextFile(base + "/charge_types");
    const start = readIntFile(base + "/charge_control_start_threshold");
    const stop = readIntFile(base + "/charge_control_end_threshold");
    const conservationMode = conservationPath ? readIntFile(conservationPath) : null;

    const battery = {
        name: name,
        capacity: capacity,
        status: status,
        start: start,
        stop: stop,
        chargeTypes: null,
        conservationMode: conservationMode,
        conservationPath: conservationPath,
        mode: null,
        binaryKind: null,
        binaryActive: null,
        supportsStart: false,
        supportsStop: false,
    };

    if (chargeTypesRaw !== null && /long_life/i.test(chargeTypesRaw)) {
        const parsed = parseChargeTypes(chargeTypesRaw);
        battery.chargeTypes = parsed;
        battery.mode = "binary";
        battery.binaryKind = "charge_types";
        battery.binaryActive = parsed.longLifeActive;
        battery.supportsStop = true;
    } else if (start !== null && stop !== null) {
        battery.mode = "percent";
        battery.supportsStart = true;
        battery.supportsStop = true;
    } else if (stop !== null) {
        battery.mode = "percent-stop";
        battery.supportsStop = true;
    } else if (conservationMode !== null) {
        battery.mode = "binary";
        battery.binaryKind = "conservation";
        battery.binaryActive = conservationMode === 1;
        battery.supportsStop = true;
    }

    return battery;
}

// Reads the unprivileged TLP runtime state. Returns an object with the
// effective configuration, profile/mode information and sysfs battery data.
var readState = function(batterySetting) {
    const config = readConfig();
    const batteries = [];
    const conservationPath = findConservationModePath();
    const names = listBatteryNames();
    for (let i = 0; i < names.length; i++) {
        batteries.push(readBattery(names[i], conservationPath));
    }

    let batteryName = String(batterySetting || "").trim().toUpperCase();
    if (!/^BAT[0-9]+$/.test(batteryName)) {
        batteryName = names.length > 0 ? names[0] : "BAT0";
    }
    let battery = null;
    for (let i = 0; i < batteries.length; i++) {
        if (batteries[i].name === batteryName) {
            battery = batteries[i];
            break;
        }
    }
    if (!battery && batteries.length > 0) {
        battery = batteries[0];
        batteryName = battery.name;
    }

    const last = readLastPower();
    const manual = readManualMode();

    return {
        config: config,
        manualMode: manual,
        lastProfile: last.profile,
        lastPowerSource: last.powerSource,
        batteries: batteries,
        battery: battery,
        batteryName: batteryName,
    };
};

function parseBatteryFiles(files) {
    const entry = {
        mode: null,
        binaryKind: null,
        binaryActive: null,
        chargeTypes: null,
        conservationMode: null,
        start: null,
        stop: null,
        files: files,
    };
    const paths = Object.keys(files);
    for (let i = 0; i < paths.length; i++) {
        const path = paths[i];
        const value = files[path];
        if (/charge_control_start_threshold$/.test(path)) {
            const number = parseInt(value, 10);
            if (!isNaN(number)) {
                entry.start = number;
            }
        } else if (/charge_control_end_threshold$/.test(path)) {
            const number = parseInt(value, 10);
            if (!isNaN(number)) {
                entry.stop = number;
            }
        } else if (/charge_types$/.test(path)) {
            const parsed = parseChargeTypes(value);
            entry.chargeTypes = parsed;
            entry.binaryKind = "charge_types";
            entry.binaryActive = parsed.longLifeActive;
        } else if (/conservation_mode$/.test(path)) {
            const number = parseInt(value, 10);
            if (!isNaN(number)) {
                entry.conservationMode = number;
                entry.binaryKind = "conservation";
                entry.binaryActive = number === 1;
            }
        }
    }

    if (entry.chargeTypes !== null && /long_life/i.test(entry.chargeTypes.raw)) {
        entry.mode = "binary";
    } else if (entry.start !== null && entry.stop !== null) {
        entry.mode = "percent";
    } else if (entry.stop !== null) {
        entry.mode = "percent-stop";
    } else if (entry.conservationMode !== null) {
        entry.mode = "binary";
        entry.binaryKind = "conservation";
    }
    return entry;
}

// Parses the output of `tlp-stat -s` and `tlp-stat -b` into structured data.
var parseProbe = function(statSystem, statBattery) {
    const system = {
        version: null,
        tlp: null,
        tlpPd: null,
        profile: null,
        powerSource: null,
    };

    const systemText = String(statSystem || "");
    const systemLines = systemText.split("\n");
    for (let i = 0; i < systemLines.length; i++) {
        const line = systemLines[i].trim();
        if (/^---\s+TLP\s+[0-9]/.test(line)) {
            const versionMatch = line.match(/^---\s+TLP\s+([0-9][0-9.]*)/);
            if (versionMatch) {
                system.version = versionMatch[1];
            }
            continue;
        }
        let match = line.match(/^tlp\s*=\s*(.+)$/);
        if (match) {
            system.tlp = match[1].trim();
            continue;
        }
        match = line.match(/^tlp-pd\s*=\s*(.+)$/);
        if (match) {
            system.tlpPd = match[1].trim();
            continue;
        }
        match = line.match(/^TLP profile\s*=\s*(.+)$/);
        if (match) {
            system.profile = match[1].trim();
            continue;
        }
        match = line.match(/^Power source\s*=\s*(.+)$/);
        if (match) {
            system.powerSource = match[1].trim();
        }
    }

    const batteryText = String(statBattery || "");
    const batteryCare = {
        plugin: null,
        features: "",
        mode: null,
        binaryKind: null,
        supportsStart: false,
        supportsStop: false,
        ranges: [],
        batteries: {},
    };

    let match = batteryText.match(/^Plugin:\s*(.+)$/m);
    if (match) {
        batteryCare.plugin = match[1].trim();
    }
    match = batteryText.match(/^Supported features:\s*(.+)$/m);
    if (match) {
        batteryCare.features = match[1].trim();
    }

    const rangeLines = [];
    const beforeBatteries = batteryText.split(/\+\+\+\s+Battery Status:/)[0];
    const rangeSource = beforeBatteries.split("\n");
    for (let i = 0; i < rangeSource.length; i++) {
        const line = rangeSource[i].trim();
        if (line.startsWith("* ")) {
            rangeLines.push(line);
        }
    }
    batteryCare.ranges = rangeLines;
    const rangeText = rangeLines.join("\n");

    const sections = batteryText.split(/^\+\+\+\s+Battery Status:\s*/m);
    for (let i = 1; i < sections.length; i++) {
        const section = sections[i];
        const firstLine = section.split("\n")[0].trim();
        const nameMatch = firstLine.match(/^(BAT[0-9]+)/);
        if (!nameMatch) {
            continue;
        }
        const files = {};
        const filePattern = /^(\/sys\/[^\s=]+)\s*=\s*(.+)$/gm;
        let fileMatch;
        while ((fileMatch = filePattern.exec(section)) !== null) {
            files[fileMatch[1]] = fileMatch[2].trim();
        }
        batteryCare.batteries[nameMatch[1]] = parseBatteryFiles(files);
    }

    if (/none available/i.test(batteryCare.features || "")) {
        batteryCare.mode = "none";
    } else if (/conservation_mode/i.test(rangeText)) {
        batteryCare.mode = "binary";
        batteryCare.binaryKind = "conservation";
        batteryCare.supportsStop = true;
    } else if (/Long_Life/i.test(rangeText) || /charge_types/i.test(rangeText) ||
               /0\(Standard\)/i.test(rangeText)) {
        batteryCare.mode = "binary";
        batteryCare.binaryKind = "charge_types";
        batteryCare.supportsStop = true;
    } else if (/START_CHARGE_THRESH/i.test(rangeText)) {
        batteryCare.mode = "percent";
        batteryCare.supportsStart = true;
        batteryCare.supportsStop = true;
    } else if (/STOP_CHARGE_THRESH/i.test(rangeText)) {
        batteryCare.mode = "percent-stop";
        batteryCare.supportsStop = true;
    } else {
        const names = Object.keys(batteryCare.batteries);
        const first = names.length > 0 ? batteryCare.batteries[names[0]] : null;
        if (first && first.mode === "binary") {
            batteryCare.mode = "binary";
            batteryCare.binaryKind = first.binaryKind;
            batteryCare.supportsStop = true;
        } else if (first && first.mode === "percent") {
            batteryCare.mode = "percent";
            batteryCare.supportsStart = true;
            batteryCare.supportsStop = true;
        } else if (first && first.mode === "percent-stop") {
            batteryCare.mode = "percent-stop";
            batteryCare.supportsStop = true;
        } else {
            batteryCare.mode = "none";
        }
    }

    return { system: system, batteryCare: batteryCare };
};

var readProbeCache = function() {
    const text = readTextFile(getCachePath());
    if (!text) {
        return null;
    }
    try {
        const data = JSON.parse(text);
        if (!data || data.cacheVersion !== CACHE_VERSION || !data.probe) {
            return null;
        }
        return data;
    } catch (e) {
        global.logError("Energia: cannot parse TLP probe cache: " + e.message);
        return null;
    }
};

var writeProbeCache = function(entry, callback) {
    const finish = function() {
        if (callback) {
            callback();
        }
    };
    try {
        const path = getCachePath();
        GLib.mkdir_with_parents(GLib.path_get_dirname(path), 448);
        const payload = {
            cacheVersion: CACHE_VERSION,
            timestamp: Math.round(Date.now() / 1000),
            probe: entry.probe,
            version: entry.version || null,
        };
        const bytes = GLib.Bytes.new(ByteArray.fromString(JSON.stringify(payload)));
        Gio.File.new_for_path(path).replace_contents_bytes_async(
            bytes,
            null,
            false,
            Gio.FileCreateFlags.REPLACE_DESTINATION | Gio.FileCreateFlags.PRIVATE,
            null,
            (file, res) => {
                try {
                    file.replace_contents_finish(res);
                } catch (e) {
                    global.logError("Energia: cannot write TLP probe cache: " + e.message);
                }
                finish();
            });
    } catch (e) {
        global.logError("Energia: cannot prepare TLP probe cache: " + e.message);
        finish();
    }
};

// Runs the privileged helper through pkexec. Callback receives
// (payload, error). payload is the JSON object from tlpHelper.py.
var runHelper = function(appPath, action, args, callback) {
    const pkexec = GLib.find_program_in_path("pkexec") || "/usr/bin/pkexec";
    const python = GLib.find_program_in_path("python3") || "/usr/bin/python3";
    const helper = getHelperPath(appPath);
    if (!GLib.file_test(helper, GLib.FileTest.EXISTS)) {
        callback(null, { code: "missing-helper", message: "Helper script not found: " + helper });
        return;
    }

    const argv = [pkexec, python, helper, action];
    for (let i = 0; i < args.length; i++) {
        argv.push(String(args[i]));
    }

    let proc;
    try {
        proc = Gio.Subprocess.new(
            argv,
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
    } catch (e) {
        callback(null, { code: "spawn", message: e.message });
        return;
    }

    proc.communicate_utf8_async(null, null, (process, res) => {
        let stdout = "";
        let stderr = "";
        try {
            const finished = process.communicate_utf8_finish(res);
            stdout = finished[1] || "";
            stderr = finished[2] || "";
        } catch (e) {
            callback(null, { code: "communicate", message: e.message });
            return;
        }
        let exitCode = -1;
        try {
            if (process.get_if_exited()) {
                exitCode = process.get_exit_status();
            } else if (process.get_if_signaled()) {
                exitCode = 128 + process.get_term_sig();
            }
        } catch (e) {
            // keep -1
        }

        let payload = null;
        const trimmed = String(stdout || "").trim();
        if (trimmed.length > 0) {
            const start = trimmed.indexOf("{");
            const end = trimmed.lastIndexOf("}");
            if (start !== -1 && end > start) {
                try {
                    payload = JSON.parse(trimmed.slice(start, end + 1));
                } catch (e) {
                    payload = null;
                }
            }
        }

        if (payload) {
            payload.exit = exitCode;
            callback(payload, null);
            return;
        }

        const message = (stderr || stdout || "").trim();
        let code = "failed";
        if (exitCode === 126) {
            code = "cancelled";
        } else if (exitCode === 127) {
            code = "not-found";
        }
        callback(null, {
            code: code,
            exit: exitCode,
            message: message || ("Helper exited with code " + exitCode),
        });
    });
};
