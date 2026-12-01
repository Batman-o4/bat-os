const fs = require("fs");
const os = require("os");
const path = require("path");
const childProcess = require("child_process");

const HOME = os.homedir();

function configDirectory() {
    return process.env.APPDATA || process.env.XDG_CONFIG_HOME || path.join(HOME, ".config");
}

function readXdgDirectory(key, fallback) {
    if (process.platform !== "linux") return path.join(HOME, fallback);
    try {
        const result = childProcess.execFileSync("xdg-user-dir", [key], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
        if (result && path.isAbsolute(result)) return result;
    } catch (_) {}
    return path.join(HOME, fallback);
}

function userFolder(name) {
    const keyByFolder = { Desktop: "DESKTOP", Documents: "DOCUMENTS", Downloads: "DOWNLOAD", Pictures: "PICTURES" };
    return readXdgDirectory(keyByFolder[name] || "", name);
}

function userFolders(names) {
    return names.map(userFolder).filter((folder, index, all) => fs.existsSync(folder) && all.indexOf(folder) === index);
}

function parseDesktopEntry(filePath) {
    let text;
    try { text = fs.readFileSync(filePath, "utf8"); } catch (_) { return null; }
    const section = text.split(/^\[Desktop Entry\]\s*$/m)[1];
    if (!section) return null;
    const field = name => {
        const match = section.match(new RegExp(`^${name}=(.*)$`, "m"));
        return match ? match[1].trim() : "";
    };
    if (/^(true|1)$/i.test(field("Hidden")) || /^(true|1)$/i.test(field("NoDisplay")) || field("Type") !== "Application") return null;
    const name = field("Name");
    const command = field("Exec");
    if (!name || !command) return null;
    return { name, command, path: filePath, desktopId: path.basename(filePath, ".desktop"), kind: "desktop" };
}

function listLaunchableApps() {
    const dataHome = process.env.XDG_DATA_HOME || path.join(HOME, ".local", "share");
    const roots = [path.join(dataHome, "applications"), "/usr/local/share/applications", "/usr/share/applications"];
    const apps = [];
    const seen = new Set();
    for (const root of roots) {
        let entries = [];
        try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch (_) { continue; }
        for (const entry of entries) {
            if (!entry.isFile() || !entry.name.endsWith(".desktop")) continue;
            const app = parseDesktopEntry(path.join(root, entry.name));
            if (!app) continue;
            const key = `${app.name.toLowerCase()}|${app.desktopId}`;
            if (seen.has(key)) continue;
            seen.add(key);
            apps.push(app);
        }
    }
    return apps;
}

function parseDesktopCommand(command) {
    const tokens = String(command).match(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s]+/g) || [];
    return tokens.map(token => {
        if ((token.startsWith('"') && token.endsWith('"')) || (token.startsWith("'") && token.endsWith("'"))) token = token.slice(1, -1);
        return token.replace(/\\(["'`$\\])/g, "$1");
    }).filter(token => !/%[fFuUdDnNickvm]/.test(token));
}

function launchDesktopApp(app) {
    const args = parseDesktopCommand(app.command || "");
    if (!args.length) return Promise.reject(new Error("This desktop app has no launch command."));
    return new Promise((resolve, reject) => {
        const child = childProcess.spawn(args[0], args.slice(1), { detached: true, stdio: "ignore", env: process.env });
        child.once("error", reject);
        child.once("spawn", () => { child.unref(); resolve(); });
    });
}

module.exports = { configDirectory, userFolder, userFolders, listLaunchableApps, launchDesktopApp };
