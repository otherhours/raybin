#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { configFilePath, expandHome, readJsonFile, resolveList, resolveValue } from "../lib/config.mjs";

function isWithin(candidate, allowedRoots) {
  const normalized = resolve(candidate);
  return allowedRoots.some((root) => {
    const base = resolve(root);
    return normalized === base || normalized.startsWith(base + sep);
  });
}

function findApp(entryApp, searchDirs) {
  if (isAbsolute(entryApp) || entryApp.startsWith("~/")) {
    const full = resolve(expandHome(entryApp, process.env.HOME || homedir()));
    if (!isWithin(full, searchDirs)) {
      throw new Error(`App path outside configured appSearchDirs: ${full}`);
    }
    return existsSync(full) ? full : null;
  }
  for (const dir of searchDirs) {
    const candidate = join(dir, entryApp);
    if (existsSync(candidate)) return resolve(candidate);
  }
  return null;
}

export function planIcons(env = process.env) {
  const iconsDir = resolveValue("dotfiles.iconsDir", {
    envVar: "RAYBIN_ICONS_DIR",
    expandHome: true,
    required: true,
    env,
  });
  const mapFile =
    resolveValue("dotfiles.iconsMapFile", {
      envVar: "RAYBIN_ICONS_MAP",
      expandHome: true,
      env,
    }) || configFilePath("apps-icons.map.json", env);
  const configuredDirs = resolveList("dotfiles.appSearchDirs", { expandHome: true, env });
  const searchDirs = configuredDirs.length
    ? configuredDirs
    : ["/Applications", "/Applications/Utilities", join(env.HOME || homedir(), "Applications")];
  const fileiconBin = resolveValue("dotfiles.fileiconBin", {
    envVar: "RAYBIN_FILEICON_BIN",
    expandHome: true,
    defaultValue: "/opt/homebrew/bin/fileicon",
    env,
  });

  if (!existsSync(mapFile)) {
    throw new Error(`Icons map file not found: ${mapFile} (set dotfiles.iconsMapFile in config.json).`);
  }
  const mapData = readJsonFile(mapFile, mapFile);
  if (!mapData || !Array.isArray(mapData.entries)) {
    throw new Error(`Expected {"entries": [...]} in ${mapFile}.`);
  }

  const actions = [];
  for (const entry of mapData.entries) {
    if (!entry || typeof entry.icon !== "string" || typeof entry.app !== "string") {
      throw new Error(`Invalid entry in ${mapFile}; expected { "icon": string, "app": string }.`);
    }
    const iconPath = resolve(iconsDir, entry.icon);
    if (!isWithin(iconPath, [iconsDir])) {
      throw new Error(`Icon path escapes iconsDir: ${entry.icon}`);
    }
    const appPath = findApp(entry.app, searchDirs);
    const iconExists = statSync(iconPath, { throwIfNoEntry: false })?.isFile() ?? false;
    actions.push({
      icon: entry.icon,
      app: entry.app,
      iconPath,
      appPath,
      iconExists,
      ready: Boolean(appPath && iconExists),
    });
  }
  return { iconsDir, mapFile, searchDirs, fileiconBin, actions };
}

export function run(mode = "dry-run", env = process.env) {
  if (!["check", "dry-run", "apply"].includes(mode)) {
    throw new Error("Usage: apply-app-icons.mjs [check|dry-run|apply]");
  }
  const plan = planIcons(env);
  const hasFileicon = existsSync(plan.fileiconBin);

  if (mode === "check") {
    console.log(`map=${plan.mapFile}`);
    console.log(`iconsDir=${plan.iconsDir}`);
    console.log(`entries=${plan.actions.length}`);
    console.log(`fileicon=${hasFileicon ? plan.fileiconBin : "missing"}`);
    if (!existsSync(plan.iconsDir)) {
      console.error(`Icons directory not found: ${plan.iconsDir}`);
      return 1;
    }
    return 0;
  }

  let applied = 0;
  let skipped = 0;
  for (const item of plan.actions) {
    if (!item.ready) {
      const reason = !item.iconExists ? "missing icon" : "app not installed";
      console.log(`SKIP ${item.app} (${reason})`);
      skipped += 1;
      continue;
    }
    if (mode === "dry-run") {
      console.log(`PLAN ${item.icon} -> ${item.appPath}`);
      continue;
    }
    if (!hasFileicon) {
      throw new Error(`fileicon not found at ${plan.fileiconBin}. Install fileicon or set dotfiles.fileiconBin.`);
    }
    execFileSync(plan.fileiconBin, ["set", item.appPath, item.iconPath], { stdio: "inherit" });
    console.log(`SET  ${item.icon} -> ${item.appPath}`);
    applied += 1;
  }

  console.log(
    mode === "dry-run"
      ? `Dry run complete (${plan.actions.length - skipped} ready, ${skipped} skipped).`
      : `Applied ${applied} icon(s), skipped ${skipped}.`,
  );
  return 0;
}

const isEntrypoint = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isEntrypoint) {
  try {
    process.exitCode = run(process.argv[2] || "dry-run");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
