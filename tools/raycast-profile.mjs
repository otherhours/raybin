#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { catalog, plan } from "./raycast-profile/catalog.mjs";
import { readExport, writeExport } from "./raycast-profile/archive.mjs";
import {
  capture,
  checkLauncher,
  describeBinding,
  validateBindings,
} from "./raycast-profile/audit.mjs";
import { checkDependencies } from "./raycast-profile/dependencies.mjs";

const help = `Raytchet • Raycast profile for macOS 2.15.x

  ./raytchet capture SOURCE.rayconfig
  ./raytchet check SOURCE.rayconfig
  node tools/raycast-profile.mjs pick [SOURCE.rayconfig]
  node tools/raycast-profile.mjs plan SOURCE.rayconfig
  node tools/raycast-profile.mjs build SOURCE.rayconfig
  node tools/raycast-profile.mjs apply SOURCE.rayconfig
  node tools/raycast-profile.mjs undo RUN_DIRECTORY

Options: --profile PATH   --output DIRECTORY
Capture reviews this Mac's enabled items and shortcuts before saving the profile.
Check reports launcher differences, shortcut issues and local dependencies.
Pick starts empty on first use. Pass an export to include registered scripts and
custom app scopes. Export with Raycast's “Export Settings & Data” command.
Plan compares against the export. Build writes a settings import and its inverse.
Apply also opens the import in Raycast for confirmation. Undo opens its inverse.`;

function options(args) {
  let profile = join(homedir(), ".config", "raytchet", "profile.json");
  let out = join(
    homedir(),
    "Library",
    "Application Support",
    "Raytchet",
    "profile-runs",
  );
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const val = args[i];
    if (val === "--profile" || val === "--output") {
      const path = args[++i];
      if (!path || path.startsWith("--"))
        throw Error("Missing path for " + val);
      if (val === "--profile") profile = resolve(path);
      else out = resolve(path);
    } else rest.push(val);
  }
  const [mode = "pick", input] = rest;
  if (
    !["capture", "check", "pick", "plan", "build", "apply", "undo"].includes(
      mode,
    ) ||
    rest.length > 2 ||
    (!input && mode !== "pick")
  )
    throw Error(help);
  return { mode, input: input && resolve(input), profile, out };
}

function loadProfile(file, creating) {
  if (creating && !existsSync(file)) return { version: 1, allow: [] };
  if (!existsSync(file))
    throw Error("Create a profile with capture or pick first.");
  const p = JSON.parse(readFileSync(file, "utf8"));
  if (
    p?.version !== 1 ||
    !Array.isArray(p.allow) ||
    p.allow.some((k) => typeof k !== "string" || !k.length) ||
    new Set(p.allow).size !== p.allow.length
  )
    throw Error(
      "Invalid profile. Expected version 1 and an allow array of unique IDs.",
    );
  validateBindings(p.bindings, new Set(p.allow));
  return p;
}

function saveProfile(file, profile) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const temp = file + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(temp, JSON.stringify(profile, null, 2) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

function passphrase() {
  const script =
    'text returned of (display dialog "Password for your Raycast export" default answer "" with hidden answer with title "Raytchet")';
  const result = spawnSync("/usr/bin/osascript", ["-e", script], {
    encoding: "utf8",
  });
  if (result.status !== 0)
    throw Error("Password prompt cancelled or unavailable.");
  return result.stdout.replace(/\r?\n$/, "");
}

function blankInventorySource() {
  const general = {};
  for (const name of [
    "openAtLogin",
    "showInMenuBar",
    "tidyMenuBar",
    "useSpotlightGesture",
    "openFoldersInTabs",
    "showFavoritesInCompactMode",
  ])
    general[name] = false;
  return {
    settings: {
      general,
      commands: [],
      internalExtensions: [],
      nodeExtensions: [],
    },
    store: [],
  };
}

const printable = (v) => String(v).replace(/[\p{Cc}\p{Cf}]/gu, " ");
async function reviewCapture(inventory, file, previous) {
  const profile = capture(inventory);
  const grouped = Map.groupBy(
    profile.allow,
    (key) => inventory.entries.get(key).group,
  );
  console.log(
    "Review the enabled items on this Mac, including Raycast defaults.",
  );
  for (const [group, keys] of grouped) {
    console.log("\n" + group + " (" + keys.length + ")");
    for (const key of keys)
      console.log("  " + printable(inventory.entries.get(key).title));
  }
  if (profile.bindings.length || profile.launcherHotkey)
    console.log("\nShortcuts");
  if (profile.launcherHotkey)
    console.log(
      "  Open Raycast · " +
        printable(describeBinding({ hotkey: profile.launcherHotkey })),
    );
  for (const binding of profile.bindings) {
    const item = binding.command || inventory.entries.get(binding.item).title;
    console.log("  " + printable(item + " · " + describeBinding(binding)));
  }
  const next = new Set(profile.allow);
  for (const key of previous.allow.filter((k) => !next.has(k)))
    console.log("Removed from previous profile · " + printable(key));
  console.log(
    "\n" +
      profile.allow.length +
      " enabled items and " +
      profile.bindings.length +
      " shortcut records. Save to " +
      printable(file) +
      "?",
  );
  if (!stdin.isTTY || !stdout.isTTY)
    throw Error("Review capture in an interactive terminal to save.");
  const terminal = createInterface({ input: stdin, output: stdout });
  try {
    const confirmation = next.size ? "save" : "save empty";
    const answer = await terminal.question(
      "Type ‘" + confirmation + "’ to approve, or Enter to cancel › ",
    );
    if (answer.trim() !== confirmation) {
      console.log("Cancelled.");
      return;
    }
    if (!next.size) profile.allowEmpty = true;
    saveProfile(file, profile);
    console.log("Saved " + printable(file));
  } finally {
    terminal.close();
  }
}

async function picker(inventory, file, current) {
  if (!stdin.isTTY || !stdout.isTTY)
    throw Error("Run pick in an interactive terminal.");
  const selected = new Set(current.allow);
  const items = [...inventory.entries.values()].sort(
    (a, b) =>
      a.group.localeCompare(b.group) ||
      a.title.localeCompare(b.title) ||
      a.key.localeCompare(b.key),
  );
  const rl = createInterface({ input: stdin, output: stdout });
  let filter = "",
    page = 0,
    onlySelected = false;
  const size = 16;
  console.log(
    "Choose what appears in Raycast. [x] means allowed by your profile.",
  );
  console.log(
    "Features marked “whole feature” also permit that feature’s generated results.",
  );
  console.log(
    "Type /zed, /apps, /rename, etc. to search. Type numbers to toggle the displayed rows.",
  );
  try {
    for (;;) {
      const matches = items.filter(
        (row) =>
          (!onlySelected || selected.has(row.key)) &&
          filter
            .toLowerCase()
            .split(/\s+/)
            .every((q) =>
              (row.group + " " + row.title + " " + row.key)
                .toLowerCase()
                .includes(q),
            ),
      );
      const pages = Math.max(1, Math.ceil(matches.length / size));
      page = Math.min(page, pages - 1);
      const shown = matches.slice(page * size, (page + 1) * size);
      console.log(
        "\n" +
          selected.size +
          " selected · " +
          matches.length +
          " matches · page " +
          (page + 1) +
          "/" +
          pages +
          (filter ? " · " + printable(filter) : ""),
      );
      shown.forEach((r, i) =>
        console.log(
          String(i + 1).padStart(2) +
            "  [" +
            (selected.has(r.key) ? "x" : " ") +
            "] " +
            r.group +
            "  " +
            printable(r.title),
        ),
      );
      const cmd = (
        await rl.question(
          "numbers | /search | n/p | selected/all | save | quit › ",
        )
      ).trim();
      if (cmd === "quit" || cmd === "q") {
        console.log("Closed without saving.");
        return;
      }
      if (cmd === "save" || cmd === "save empty") {
        if (!selected.size && cmd !== "save empty") {
          console.log(
            "To explicitly disable every managed item, type: save empty",
          );
          continue;
        }
        saveProfile(file, {
          version: 1,
          allow: [...selected].sort(),
          ...(current.launcherHotkey !== undefined && {
            launcherHotkey: current.launcherHotkey,
          }),
          ...(current.bindings && {
            bindings: current.bindings.filter((b) => selected.has(b.item)),
          }),
          ...(selected.size ? {} : { allowEmpty: true }),
        });
        console.log("Saved " + selected.size + " choices to " + file);
        return;
      }
      if (cmd.startsWith("/")) {
        filter = cmd.slice(1);
        page = 0;
        continue;
      }
      if (cmd === "selected" || cmd === "all") {
        onlySelected = cmd === "selected";
        filter = "";
        page = 0;
        continue;
      }
      if (cmd === "n") {
        page = Math.min(page + 1, pages - 1);
        continue;
      }
      if (cmd === "p") {
        page = Math.max(page - 1, 0);
        continue;
      }
      if (!/^\d+(?:[ ,]+\d+)*$/.test(cmd)) {
        console.log("Use numbers from this page, such as 1 3 5.");
        continue;
      }
      const indices = [...new Set(cmd.split(/[ ,]+/).map(Number))];
      if (indices.some((n) => !shown[n - 1])) {
        console.log("A row number was outside this page.");
        continue;
      }
      for (const n of indices) {
        const key = shown[n - 1].key;
        if (selected.has(key)) selected.delete(key);
        else selected.add(key);
      }
    }
  } finally {
    rl.close();
  }
}

function printChanges(result) {
  for (const item of result.changes)
    console.log(
      (item.after ? "+ Enable  " : "− Disable ") +
        printable(item.title) +
        "  [" +
        printable(item.id) +
        "]",
    );
  console.log(result.changes.length + " changes against this export.");
  for (const key of result.missing)
    console.log("Missing selection: " + printable(key));
}

function openImport(file) {
  const launch = spawnSync("/usr/bin/open", ["-a", "Raycast", file], {
    stdio: "inherit",
  });
  if (launch.status !== 0)
    throw Error(
      "Could not open the Raycast import. Open this file in Raycast: " + file,
    );
  console.log("Opened " + file + ". Confirm the settings import in Raycast.");
}

async function main(args) {
  if (args.includes("--help") || args.includes("-h")) {
    console.log(help);
    return;
  }
  const { mode, input, profile, out } = options(args);
  if (process.platform !== "darwin")
    throw Error("Run the Raycast profile tool on the target Mac.");
  const plist = ["/Applications", join(homedir(), "Applications")]
    .map((dir) => join(dir, "Raycast.app/Contents/Info.plist"))
    .find(existsSync);
  if (!plist) throw Error("Install Raycast on this Mac first.");
  const version = spawnSync(
    "/usr/bin/plutil",
    ["-extract", "CFBundleShortVersionString", "raw", "-o", "-", plist],
    { encoding: "utf8" },
  );
  if (version.status !== 0 || !/^2\.15\./.test(version.stdout))
    throw Error(
      "This release supports Raycast for Mac 2.15.x. Check compatibility before using a newer release.",
    );
  if (mode === "undo") {
    const file = join(input, "undo.rayconfig");
    if (!existsSync(file)) throw Error("No undo file in that run directory.");
    openImport(file);
    return;
  }
  const current = loadProfile(profile, mode === "pick" || mode === "capture");
  const source = input
    ? await readExport(input, passphrase)
    : blankInventorySource();
  const inventory = catalog(source);
  const unavailable = [...inventory.entries.values()].filter(
    (i) => i.available === false && i.table === "nodeExtensions" && i.enabled,
  );
  const coverage = [
    ...inventory.warnings,
    ...unavailable.map((i) => "Missing local manifest · " + i.title),
  ];
  for (const note of coverage) console.log(printable(note));
  if (mode === "capture") {
    await reviewCapture(inventory, profile, current);
    return;
  }
  if (mode === "check") {
    const { findings, unverified } = await checkDependencies(
      inventory,
      current,
    );
    findings.unshift(...checkLauncher(inventory, current));
    for (const issue of findings) console.log(printable(issue));
    for (const issue of unverified)
      console.log("Unverified · " + printable(issue));
    const gaps = coverage.filter(
      (note) => !note.startsWith("Outside managed macOS features:"),
    ).length;
    const unknown = gaps + unverified.length;
    console.log(findings.length + " findings · " + unknown + " unverified");
    process.exitCode = findings.length ? 1 : unknown ? 2 : 0;
    return;
  }
  if (mode === "pick") {
    for (const key of current.allow.filter((k) => !inventory.entries.has(k))) {
      inventory.entries.set(key, {
        key,
        title: key,
        group: "Unavailable on this Mac",
      });
    }
    await picker(inventory, profile, current);
    return;
  }
  const result = plan(source, inventory, new Set(current.allow));
  printChanges(result);
  if (mode === "plan") {
    process.exitCode = result.missing.length
      ? 2
      : result.changes.length
        ? 1
        : 0;
    return;
  }
  if (result.missing.length)
    throw Error(
      "Resolve missing selections in pick with this export before building.",
    );
  if (!current.allow.length && current.allowEmpty !== true)
    throw Error(
      "Empty profile. Use pick and explicitly save empty if intended.",
    );
  if (!result.changes.length) return;
  mkdirSync(out, { recursive: true, mode: 0o700 });
  const dir = mkdtempSync(join(out, "run-"));
  try {
    writeExport(join(dir, "profile.rayconfig"), source, result.patch("after"));
    writeExport(join(dir, "undo.rayconfig"), source, result.patch("before"));
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
  console.log(
    "Import: " +
      join(dir, "profile.rayconfig") +
      "\nUndo:   " +
      join(dir, "undo.rayconfig"),
  );
  if (mode === "apply") openImport(join(dir, "profile.rayconfig"));
}

main(process.argv.slice(2)).catch((e) => {
  console.error("Raycast profile: " + printable(e.message));
  process.exitCode = 2;
});
