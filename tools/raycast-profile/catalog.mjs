import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";

const builtins = JSON.parse(
  readFileSync(new URL("./builtins.json", import.meta.url)),
);
const home = homedir();
const apps = "e:r:applications",
  scripts = "e:r:script-commands";
const dynamicApp = "c:r:applications::*::application::=::";
const dynamicScript = "c:r:script-commands::*::scriptCommand::=::";
const flags = {
  openAtLogin: "Launch Raycast at login",
  showInMenuBar: "Show Raycast in the menu bar",
  tidyMenuBar: "Tidy menu bar",
  useSpotlightGesture: "Use Spotlight gesture",
  openFoldersInTabs: "Open folders in tabs",
  showFavoritesInCompactMode: "Show favorites in compact mode",
};
const fromHome = (p) => (p.startsWith("~/") ? join(home, p.slice(2)) : p);
const portable = (p) =>
  p.startsWith(home + "/") ? "~/" + p.slice(home.length + 1) : p;
const rowsById = (rows) => new Map(rows.map((r) => [r.id, r]));
function readDir(path) {
  try {
    return readdirSync(path, { withFileTypes: true });
  } catch (e) {
    if (e.code === "ENOENT") return [];
    throw Error("Cannot list " + path + " (" + e.code + ")");
  }
}

export function catalog(
  source,
  {
    extensionDir = join(home, ".config/raycast/extensions"),
    appRoots,
    scriptRoots,
  } = {},
) {
  const s = source.settings;
  const rows = {
    commands: rowsById(s.commands),
    internalExtensions: rowsById(s.internalExtensions),
    nodeExtensions: rowsById(s.nodeExtensions),
  };
  const entries = new Map(),
    parents = new Map(),
    warnings = [];
  function entry(key, fields) {
    if (!entries.has(key)) entries.set(key, { key, ...fields });
  }
  function parent(id, table, title) {
    parents.set(id, {
      id,
      table,
      title,
      enabled: rows[table].get(id)?.enabled ?? true,
    });
  }
  function command(
    key,
    id,
    extensionId,
    title,
    group,
    defaultOn = true,
    available = true,
  ) {
    entry(key, {
      id,
      parent: extensionId,
      table: "commands",
      title,
      group,
      enabled: rows.commands.get(id)?.enabled ?? defaultOn,
      available,
    });
  }
  for (const [key, builtin] of Object.entries(builtins)) {
    const id = "e:r:" + key;
    parent(id, "internalExtensions", builtin.title);
    if (!builtin.commands) {
      // These features produce dynamic items (contacts, results, quicklinks…).
      // The parent toggle is the smallest complete, portable selection.
      entry("feature:" + key, {
        id,
        table: "internalExtensions",
        group: "Features",
        title: builtin.title + " (whole feature)",
        enabled: parents.get(id).enabled,
      });
    } else {
      for (const [name, data] of Object.entries(builtin.commands)) {
        const [title, defaultOn] = Array.isArray(data) ? data : [data, true];
        command(
          "builtin:" + key + "/" + name,
          "c:r:" + key + "::-::" + name,
          id,
          builtin.title + " · " + title,
          "Built-in commands",
          defaultOn,
        );
      }
    }
  }
  function app(path, available = true) {
    path = path.replace(/^\/System\/Volumes\/Data\//, "/");
    command(
      "app:" + portable(path),
      dynamicApp + path,
      apps,
      basename(path, ".app") + " · " + portable(dirname(path)),
      "Apps",
      true,
      available,
    );
  }
  function script(path, available = true) {
    command(
      "script:" + portable(path),
      dynamicScript + path,
      scripts,
      basename(path) + " · " + portable(dirname(path)),
      "Scripts",
      true,
      available,
    );
  }
  const scopes = rows.internalExtensions.get(apps)?.meta ?? {};
  const disabledScopes = new Set(
    (scopes.disabledDefaultSearchScopes ?? []).map(fromHome),
  );
  const defaultDirs = [
    "/Applications",
    join(home, "Applications"),
    "/System/Applications",
    "/System/Library/CoreServices",
    "/System/Cryptexes/App/System/Applications",
  ];
  const dirs = appRoots ?? [
    ...defaultDirs.filter((path) => !disabledScopes.has(path)),
    ...(scopes.userSearchScopes ?? []).map(fromHome),
  ];
  const seenDirs = new Set();
  function visit(path, depth) {
    if (!isAbsolute(path))
      throw Error("Unexpected relative app search scope: " + path);
    const tag = path + "|" + depth;
    if (seenDirs.has(tag)) return;
    seenDirs.add(tag);
    for (const d of readDir(path)) {
      if (d.name.startsWith(".")) continue;
      const file = join(path, d.name);
      if (
        d.name.toLowerCase().endsWith(".app") &&
        (d.isDirectory() ||
          (d.isSymbolicLink() &&
            statSync(file, { throwIfNoEntry: false })?.isDirectory()))
      )
        app(file);
      else if (
        depth &&
        d.isDirectory() &&
        !/\.(?:framework|bundle|kext|photoslibrary|plugin)$/i.test(d.name)
      )
        visit(file, depth - 1);
    }
  }
  for (const dir of new Set(dirs)) visit(dir, scopes.recursiveSearch ? 3 : 2);
  for (const dir of scriptRoots ??
    (rows.internalExtensions.get(scripts)?.meta?.searchDirectories ?? []).map(
      fromHome,
    )) {
    for (const d of readDir(dir)) {
      if (!d.isFile() || d.name.startsWith(".")) continue;
      const path = join(dir, d.name);
      if (statSync(path).size > 1024 * 1024) continue;
      if (/@raycast\.schemaVersion\s+1\b/.test(readFileSync(path, "utf8")))
        script(path);
    }
  }
  for (const row of s.commands) {
    if (row.id.startsWith(dynamicApp))
      app(row.id.slice(dynamicApp.length), false);
    if (row.id.startsWith(dynamicScript))
      script(row.id.slice(dynamicScript.length), false);
  }
  for (const folder of readDir(extensionDir)) {
    if (folder.name === "node_modules" || folder.name.startsWith(".")) continue;
    const path = join(extensionDir, folder.name, "package.json");
    if (!existsSync(path)) continue;
    const m = JSON.parse(readFileSync(path, "utf8"));
    const installed = source.store.find(
      (x) => x.uuid === folder.name || x.name === m.name,
    );
    const knownLocalIds = [
      ...rows.nodeExtensions.keys(),
      ...s.commands.map((x) => x.extensionId),
    ].filter((id) => id?.startsWith("e:n:") && id.endsWith("/" + m.name));
    const candidates = [...new Set(knownLocalIds)];
    const owner =
      m.owner ||
      m.author?.name ||
      m.author ||
      installed?.owner ||
      installed?.author ||
      (candidates.length === 1
        ? candidates[0].slice(4).split("/")[0]
        : undefined);
    if (!owner) {
      warnings.push(
        "Unidentified on-disk manifest: " +
          folder.name +
          " (no author or matching exported extension ID).",
      );
      continue;
    }
    if (
      typeof owner !== "string" ||
      typeof m.name !== "string" ||
      !Array.isArray(m.commands)
    )
      throw Error("Unsupported extension manifest: " + path);
    const slug = owner + "/" + m.name;
    const storeId = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(
      folder.name,
    );
    const id = "e:n:" + (storeId ? folder.name : slug);
    parent(id, "nodeExtensions", m.title || m.name);
    for (const cmd of m.commands) {
      if (!cmd.name) throw Error("Unnamed command in " + path);
      const key = (storeId ? "store:" : "local:") + slug + "/" + cmd.name;
      command(
        key,
        "c:n:" + id.slice(4) + "::-::" + cmd.name,
        id,
        (m.title || m.name) + " · " + (cmd.title || cmd.name),
        "Extension commands",
        cmd.disabledByDefault !== true,
      );
    }
  }
  // Exports can contain command settings for an installation whose manifest
  // is missing. An explicit parent choice covers its unknown/default commands.
  for (const row of [
    ...s.nodeExtensions,
    ...source.store.map((x) => ({ id: "e:n:" + x.uuid })),
    ...s.commands
      .filter((x) => x.extensionId?.startsWith("e:n:"))
      .map((x) => ({ id: x.extensionId })),
  ]) {
    if (!parents.has(row.id)) {
      parent(row.id, "nodeExtensions", row.id);
      entry("extension:" + row.id, {
        id: row.id,
        table: "nodeExtensions",
        title: row.id + " (whole extension; manifest unavailable)",
        group: "Features",
        enabled: parents.get(row.id).enabled,
        available: false,
      });
    }
  }
  for (const [name, title] of Object.entries(flags)) {
    if (typeof s.general[name] === "boolean")
      entry("setting:" + name, {
        id: name,
        table: "general",
        group: "Settings",
        title,
        enabled: s.general[name],
      });
  }
  const systemOwned = new Set([
    "billing-issues",
    "payment-method-warnings",
    "raycast-wrapped",
    "trial-nudges",
    "windows-taskbar",
    "raycast-debug",
    "windows-run",
    "games",
  ]);
  for (const row of s.internalExtensions) {
    if (parents.has(row.id)) continue;
    const name = row.id.slice(4);
    if (!row.id.startsWith("e:r:") || systemOwned.has(name)) {
      warnings.push("Outside managed macOS features: " + row.id);
      continue;
    }
    parent(row.id, "internalExtensions", name);
    entry("feature:" + name, {
      id: row.id,
      table: "internalExtensions",
      group: "Features",
      title: name + " (whole feature)",
      enabled: row.enabled,
    });
  }
  const seen = new Set([...entries.values()].map((entry) => entry.id));
  const whole = new Set(
    [...entries.values()]
      .filter((entry) => entry.group === "Features")
      .map((entry) => entry.id),
  );
  for (const row of s.commands) {
    if (
      !row.id.startsWith("c:") ||
      seen.has(row.id) ||
      whole.has(row.extensionId) ||
      !parents.has(row.extensionId)
    )
      continue;
    command(
      "command:" + portable(row.id),
      row.id,
      row.extensionId,
      row.id,
      "Other exported commands",
      row.enabled,
      !row.extensionId.startsWith("e:n:"),
    );
  }
  return {
    entries,
    parents,
    rows,
    warnings,
    launcherHotkey: s.general.globalHotkey,
  };
}

export function plan(source, inventory, selected) {
  const { entries, parents, rows } = inventory;
  const missing = [...selected].filter(
    (key) => !entries.has(key) || entries.get(key).available === false,
  );
  const wantedParents = new Set();
  for (const key of selected) {
    const item = entries.get(key);
    if (item) wantedParents.add(item.parent || item.id);
  }
  const changes = [];
  // Children of a disabled parent are already hidden. Keep their aliases,
  // hotkeys and individual choices intact for a later restore.
  for (const p of parents.values()) {
    const want = wantedParents.has(p.id);
    if (p.enabled !== want)
      changes.push({ ...p, before: p.enabled, after: want });
  }
  for (const entry of entries.values()) {
    if (entry.table !== "commands" && entry.table !== "general") continue;
    if (entry.available === false) continue;
    if (entry.parent && !wantedParents.has(entry.parent)) continue;
    const want = selected.has(entry.key);
    if (entry.enabled !== want)
      changes.push({ ...entry, before: entry.enabled, after: want });
  }
  function patch(field) {
    const output = {
      schemaVersion: 1,
      general: { ...source.settings.general },
      commands: [],
      internalExtensions: [],
      nodeExtensions: [],
      frecency: [],
    };
    for (const c of changes) {
      if (c.table === "general") {
        output.general[c.id] = c[field];
        continue;
      }
      const original = rows[c.table].get(c.id);
      const row = { ...original, id: c.id, enabled: c[field] };
      if (c.table === "commands") {
        row.extensionId = c.parent;
        if (c[field] === false) delete row.menuBarActivated;
      }
      output[c.table].push(row);
    }
    return output;
  }
  return { changes, missing, patch };
}
