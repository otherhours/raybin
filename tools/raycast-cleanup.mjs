#!/usr/bin/env node
// Raycast for Mac 2.16.x. Only Raycast applies the generated settings.
import { execFileSync } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { gunzipSync, gzipSync } from "node:zlib";

const usage = "Usage: node tools/raycast-cleanup.mjs [--check Minimal.rayconfig] [current.rayconfig]";
const tables = ["internalExtensions", "commands", "nodeExtensions"];
const appPrefix = "c:r:applications::*::application::=::";
const general = {
  rootSearchSensitivity: "high", windowMode: "compact",
  popToRootTimeout: 0, showFavoritesInCompactMode: false,
};

// Only known user-facing groups. Leave internal records and unfamiliar IDs alone.
const hide = new Set((
  "ai screen-awareness mcp window-management quicklinks snippets notes calendar raycast-focus " +
  "apple-shortcuts browser contacts dictation games organizations translator typing-practice " +
  "web-searches system preferences developer navigation screenshots dictionary emoji-picker " +
  "raycast-settings raycast-account urls"
).split(" "));
const commands = {
  "raycast-core": "checkForUpdates checkForExtensionUpdates previewWidgetsOnboarding manageWidgets " +
    "toggleWidgets quitApp showOnboarding proWalkthrough resetPosition confetti toggleBounceAnimation " +
    "toggleDiagnosticMode showThemeStudio switchTheme openManual askManual sendFeedback askFeedback " +
    "changelog askChangelog openSearchStore askStore shareRaycast copyRaycastVersion copyLogFiles " +
    "revealLogFiles windowCapture openCamera restoreAutomaticBackup migrateClassicSettingsData " +
    "becomeAnAffiliate openAffiliateDashboard",
  applications: "uninstall manageAutoQuits aiExtension",
  calculator: "history aiExtension",
  "clipboard-history": "pasteSequential resetPasteSequence aiExtension",
  "file-search": "fileSearchAiExtension",
  "script-commands": "searchScriptCommands createScriptCommand reloadScriptCommands",
};
const keep = {
  "raycast-core": "openSettings importSettingsAndData exportSettingsAndData",
  "clipboard-history": "history", "file-search": "searchFiles", calculator: "calculate",
};

// Imports merge preferences. Supply the previous effective values even if omitted.
const defaults = {
  "file-search": { showInRootSearch: true, contentSearchInRootSearch: false },
  calculator: {
    enableFlightTracker: true, enableStockQuotes: true, enableWeather: true,
    enableTravelTime: true, enableColorDetection: true,
  },
};
const fallbacks = {
  ai: ["c:r:ai::-::openQuickAi"], "raycast-core": ["c:r:raycast-core::-::openSearchStore"],
  "web-searches": ["c:r:web-searches::-::google", "c:r:web-searches::-::duckDuckGo"],
  "file-search": [],
};

class CleanupError extends Error {}
function requireValid(ok, message) {
  if (!ok) throw new CleanupError(message);
}
const byId = rows => new Map(rows.map(row => [row.id, row]));
const canonical = path => path.replace(/^\/System\/Volumes\/Data\//, "/");

export function applications(settings, roots = [
  "/Applications", join(homedir(), "Applications"), "/System/Applications",
  "/System/Library/CoreServices", "/System/Cryptexes/App/System/Applications",
  "/System/Cryptexes/App/System/Library/CoreServices",
]) {
  const meta = settings.internalExtensions.find(r => r.id === "e:r:applications")?.meta;
  const disabled = new Set(meta?.disabledDefaultSearchScopes ?? []);
  const paths = new Set();
  function scan(dir, depth) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const path = join(dir, entry.name);
      if (/\.app$/i.test(entry.name)) {
        if (entry.isDirectory() || entry.isSymbolicLink()) paths.add(canonical(path));
      } else if (depth && entry.isDirectory() && !/\.(framework|bundle|plugin|xpc|appex)$/i.test(entry.name)) {
        scan(path, depth - 1);
      }
    }
  }
  // Never follow extra search paths supplied by an imported archive.
  for (const dir of roots) {
    if (!disabled.has(dir) && statSync(dir, { throwIfNoEntry: false })?.isDirectory())
      scan(dir, meta?.recursiveSearch ? 3 : 2);
  }
  const overrides = new Map();
  for (const row of settings.commands) {
    if (row.id.startsWith(appPrefix)) overrides.set(canonical(row.id.slice(appPrefix.length)), row);
  }
  return [...paths].sort((a, b) => basename(a).localeCompare(basename(b))).map(path => overrides.get(path) ?? {
    id: appPrefix + path, extensionId: "e:r:applications", enabled: true,
  });
}

function validateSource(s) {
  const extensions = byId(s.internalExtensions);
  requireValid([...Object.keys(commands), "ai", "window-management"].every(k => extensions.has("e:r:" + k)),
    "Choose a fresh full Raycast export, not a generated settings file.");
}

export function plan(s, apps, selected) {
  validateSource(s);
  const existing = byId(s.commands);
  requireValid(apps.some(app => selected.has(app.id)), "Keep at least one app.");
  const snapshot = () => ({ schemaVersion: 1, general: { ...s.general }, commands: [],
    internalExtensions: [], nodeExtensions: [], frecency: [] });
  const before = snapshot(), after = snapshot();
  Object.assign(after.general, general);
  function change(table, original, next) {
    if (isDeepStrictEqual(original, next)) return;
    before[table].push(original);
    after[table].push(next);
  }

  for (const row of s.internalExtensions) {
    if (!row.id.startsWith("e:r:")) continue;
    const key = row.id.slice(4);
    const old = { ...row }, next = { ...row };
    if (hide.has(key)) next.enabled = false;
    if (Object.hasOwn(commands, key)) next.enabled = true;
    if (Object.hasOwn(defaults, key)) {
      old.meta = { ...defaults[key], ...row.meta };
      next.meta = { ...old.meta };
      for (const flag of Object.keys(defaults[key])) next.meta[flag] = false;
    }
    if (Object.hasOwn(fallbacks, key)) {
      old.enabledFallbackCommandIds ??= fallbacks[key];
      next.enabledFallbackCommandIds = key === "file-search" ? ["c:r:file-search::-::searchFiles"] : [];
    }
    change("internalExtensions", old, next);
  }
  for (const [list, enabled] of [[commands, false], [keep, true]]) {
    for (const [group, names] of Object.entries(list)) {
      for (const name of names.split(" ")) {
        const id = "c:r:" + group + "::-::" + name;
        const row = existing.get(id) ?? { id, extensionId: "e:r:" + group, enabled: true };
        change("commands", row, { ...row, enabled });
      }
    }
  }
  for (const app of apps) change("commands", app, { ...app, enabled: selected.has(app.id) });
  return { before, after };
}

export function differences(actual, expected) {
  const diff = Object.keys(general).filter(k => actual.general[k] !== expected.general[k]);
  for (const table of tables) {
    const rows = byId(actual[table]);
    for (const row of expected[table]) {
      const found = rows.get(row.id);
      const key = row.id.slice(4);
      const flags = table === "internalExtensions" && Object.hasOwn(defaults, key) ? defaults[key] : {};
      if (found?.enabled !== row.enabled ||
          Object.keys(flags).some(k => (found.meta?.[k] ?? flags[k]) !== row.meta[k]) ||
          (row.enabledFallbackCommandIds && !isDeepStrictEqual(
            found.enabledFallbackCommandIds ?? fallbacks[key], row.enabledFallbackCommandIds))) {
        diff.push(row.id.startsWith(appPrefix) ? basename(row.id) : row.id);
      }
    }
  }
  return diff;
}

// RAYCFG3 contains a gzip JSON header, then authenticated, compressed JSON.
const magic = Buffer.from("RAYCFG3\n");
const limit = 256 * 1024 * 1024;
function unpack(data, maxOutputLength) {
  return JSON.parse(gunzipSync(data, { maxOutputLength }).toString("utf8"));
}
function crypt(data, pass, encryption, writing) {
  const key = scryptSync(pass, Buffer.from(encryption.salt, "hex"), 32);
  const iv = Buffer.from(encryption.iv, "hex");
  try {
    if (writing) {
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      return Buffer.concat([cipher.update(data), cipher.final(), cipher.getAuthTag()]);
    }
    const cipher = createDecipheriv("aes-256-gcm", key, iv);
    cipher.setAuthTag(data.subarray(-16));
    return Buffer.concat([cipher.update(data.subarray(0, -16)), cipher.final()]);
  } finally { key.fill(0); }
}

export function readExport(file, pass) {
  const info = statSync(file);
  requireValid(info.isFile() && info.size <= limit, "Choose a Raycast export up to 256 MiB.");
  const bytes = readFileSync(file);
  requireValid(bytes.length > 12 && bytes.subarray(0, 8).equals(magic), "Expected a RAYCFG3 export.");
  const end = 12 + bytes.readUInt32LE(8);
  requireValid(end > 12 && end <= 12 + 1048576 && end + 16 < bytes.length, "Invalid export header.");
  const header = unpack(bytes.subarray(12, end), 1048576);
  const enc = header.encryption;
  requireValid(header.schemaVersion === 3 && /^2\.16\.\d+(\.\d+)?$/.test(header.appVersion) &&
    [enc?.salt, enc?.iv].every(x => typeof x === "string" && /^[0-9a-f]{32}$/i.test(x)),
    "Only encrypted Raycast for Mac 2.16.x exports are supported.");
  let compressed;
  try { compressed = crypt(bytes.subarray(end), pass, enc, false); }
  catch { throw new CleanupError("Incorrect passphrase or damaged export."); }
  const body = unpack(compressed, limit);
  const s = body.settings;
  requireValid(s?.schemaVersion === 1 && typeof s.general?.openAtLogin === "boolean" &&
    tables.every(k => Array.isArray(s[k]) && s[k].every(r => typeof r?.id === "string" &&
      typeof r.enabled === "boolean") && byId(s[k]).size === s[k].length),
    "Missing or ambiguous Settings, Aliases & Hotkeys data.");
  return { header, settings: s, categories: Object.keys(body) };
}

export function writePair(root, source, result, pass) {
  const dir = mkdtempSync(join(root, "Raycast-cleanup-"));
  try {
    for (const [name, settings] of [["Undo", result.before], ["Minimal", result.after]]) {
      const file = join(dir, name + ".rayconfig");
      const encryption = { salt: randomBytes(16).toString("hex"), iv: randomBytes(16).toString("hex") };
      const header = gzipSync(JSON.stringify({ ...source.header, exportedAt: new Date().toISOString(), encryption }));
      const size = Buffer.alloc(4);
      size.writeUInt32LE(header.length);
      const payload = crypt(gzipSync(JSON.stringify({ settings })), pass, encryption, true);
      writeFileSync(file, Buffer.concat([magic, size, header, payload]), { flag: "wx", mode: 0o600 });
      const check = readExport(file, pass);
      requireValid(isDeepStrictEqual(check.categories, ["settings"]) &&
        isDeepStrictEqual(check.settings, settings), "Output verification failed.");
    }
    return dir;
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

function dialog(script, args = []) {
  const js = "const app = Application.currentApplication(); app.includeStandardAdditions = true;\n" + script;
  try {
    const out = execFileSync("/usr/bin/osascript", ["-l", "JavaScript", "-e", js, ...args],
      { stdio: ["ignore", "pipe", "pipe"] });
    return out.subarray(0, out.length - 1); // Drop osascript's newline only.
  } catch { throw new CleanupError("Dialog cancelled or unavailable."); }
}

function pick(apps) {
  const labels = apps.map(({ id }, i) => {
    const path = id.slice(appPrefix.length);
    return (i + 1) + ". " + basename(path, ".app") + "    " + path;
  });
  const data = apps.map((app, i) => [labels[i], app.enabled]);
  const answer = dialog(`function run(args) {
    const items = JSON.parse(args[0]);
    const keep = app.chooseFromList(items.map(x => x[0]), {
      withTitle: "Raybin", withPrompt: "Click one app to start over. Command-click each app to keep.",
      multipleSelectionsAllowed: true, emptySelectionAllowed: false,
      defaultItems: items.filter(x => x[1]).map(x => x[0]),
      okButtonName: "Build files"
    });
    return JSON.stringify(keep || []);
  }`, [JSON.stringify(data)]);
  const names = new Set(JSON.parse(answer.toString()));
  return new Set(apps.filter((_, i) => names.has(labels[i])).map(a => a.id));
}

function main(args) {
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) return console.log(usage);
  const check = args[0] === "--check";
  if (check) args.shift();
  const target = check ? args.shift() : null;
  requireValid((!check || target) && args.length <= 1 &&
    [target, ...args].every(f => !f || f.endsWith(".rayconfig")), usage);
  requireValid(process.platform === "darwin", "Run this script on a Mac.");
  const path = args[0] ?? dialog('app.chooseFile({withPrompt:"Choose a fresh full Raycast export"}).toString()').toString();
  const pass = dialog('app.displayDialog("Raycast export passphrase", {defaultAnswer:"", hiddenAnswer:true, withTitle:"Raybin"}).textReturned');
  try {
    const source = readExport(path, pass);
    const s = source.settings;
    validateSource(s);
    console.log("Source export", new Date(source.header.exportedAt).toLocaleString());
    if (check) {
      const expected = readExport(target, pass);
      requireValid(isDeepStrictEqual(expected.categories, ["settings"]), "Choose a generated settings file to check.");
      const diff = differences(s, expected.settings);
      for (const item of diff.slice(0, 15)) console.log("Unconfirmed", item.replace(/[\p{Cc}\p{Cf}]/gu, " "));
      console.log(diff.length + " requested settings not confirmed.");
      if (diff.length) process.exitCode = 1;
      return;
    }
    if (s.internalExtensions.find(r => r.id === "e:r:applications").meta?.userSearchScopes?.length)
      console.log("Apps in custom search folders are left alone.");
    const apps = applications(s);
    requireValid(apps.length, "No apps found in standard search folders.");
    const selected = pick(apps);
    if (!selected.size) return console.log("Cancelled. No files written.");
    const result = plan(s, apps, selected);
    if (isDeepStrictEqual(result.before, result.after)) return console.log("Already matches. No files written.");
    const dir = writePair(join(homedir(), "Downloads"), source, result, pass);
    console.log(selected.size + " apps selected. Verified encrypted files in", dir);
    console.log("Import Minimal.rayconfig in Raycast. Keep Undo.rayconfig to restore the previous settings.");
  } finally { pass.fill(0); }
}

if (import.meta.main) {
  try { main(process.argv.slice(2)); }
  catch (err) {
    console.error(err instanceof CleanupError ? err.message : "Could not process the export. Check the format and file permissions.");
    process.exitCode = 2;
  }
}
