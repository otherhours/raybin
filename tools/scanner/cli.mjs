#!/usr/bin/env node
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { configFilePath, expandHome, readJsonFile, resolveValue } from "../../lib/config.mjs";
import { formatAsJson, scanFolder } from "./scanner.mjs";

export function loadPresets(env = process.env) {
  const presetsPath =
    resolveValue("scanner.presetsFile", { envVar: "RAYBIN_SCANNER_PRESETS", expandHome: true, env }) ||
    configFilePath("scanner-presets.json", env);
  if (!existsSync(presetsPath)) {
    throw new Error(`Scanner presets file not found: ${presetsPath} (set scanner.presetsFile in config.json).`);
  }
  const data = readJsonFile(presetsPath, presetsPath);
  if (!data || typeof data.presets !== "object" || data.presets === null || Array.isArray(data.presets)) {
    throw new Error(`Expected {"presets": { ... }} in ${presetsPath}.`);
  }
  const home = env.HOME || homedir();
  const presets = {};
  for (const [name, list] of Object.entries(data.presets)) {
    if (!Array.isArray(list) || list.some((p) => typeof p !== "string")) {
      throw new Error(`Preset "${name}" in ${presetsPath} must be an array of strings.`);
    }
    presets[name] = list.map((p) => expandHome(p, home));
  }
  const excludeGlobs = Array.isArray(data.excludeGlobs)
    ? data.excludeGlobs.filter((g) => typeof g === "string")
    : [];
  return { presetsPath, presets, excludeGlobs };
}

function printHuman(result) {
  console.log(`Scanned ${result.totalFilesScanned} files, ${result.totalMatches} matches\n`);
  if (!result.totalMatches) {
    console.log("No secrets found.");
    return;
  }
  const byFile = new Map();
  for (const finding of result.findings) {
    const list = byFile.get(finding.path) ?? [];
    list.push(finding);
    byFile.set(finding.path, list);
  }
  for (const [filePath, matches] of byFile) {
    console.log(filePath);
    for (const match of matches) {
      console.log(`  L${match.line} [${match.confidence}] ${match.type}: ${match.previewRedacted}`);
    }
    console.log();
  }
}

export function runCli(argv = process.argv.slice(2), env = process.env) {
  if (argv.includes("--check")) {
    const { presetsPath, presets } = loadPresets(env);
    console.log(`presets=${presetsPath}`);
    console.log(`names=${Object.keys(presets).join(",")}`);
    return 0;
  }

  const json = argv.includes("--json");
  const defaultHidden = resolveValue("scanner.includeHidden", { defaultValue: "false", env }) === "true";
  const includeHidden = argv.includes("--hidden") || defaultHidden;
  const maxSizeArg = argv.find((a) => a.startsWith("--max-size="));
  const defaultMax = parseInt(resolveValue("scanner.maxFileSizeMb", { defaultValue: "1", env }), 10) || 1;
  const maxFileSize = maxSizeArg ? Math.max(1, parseInt(maxSizeArg.split("=")[1] ?? "1", 10) || 1) : defaultMax;

  const targets = argv.filter((a) => !a.startsWith("--") && a.trim() !== "");
  const hasPresetsNeeded = targets.length === 0 || targets.some((t) => !t.includes("/") && !t.startsWith("~") && !t.startsWith("."));
  const loaded = hasPresetsNeeded ? loadPresets(env) : { presets: {}, excludeGlobs: [] };

  const requested = targets.length
    ? targets
    : [resolveValue("scanner.defaultPreset", { defaultValue: "", env })].filter(Boolean);

  if (!requested.length) {
    throw new Error("Usage: scan-secrets [--json] [--hidden] [--max-size=MB] <preset|path...>");
  }

  const paths = [];
  for (const target of requested) {
    if (Object.hasOwn(loaded.presets, target)) {
      paths.push(...loaded.presets[target]);
    } else {
      paths.push(expandHome(target, env.HOME || homedir()));
    }
  }

  let totalFilesScanned = 0;
  let totalMatches = 0;
  const findings = [];
  const matchesByType = {};
  for (const folderPath of paths) {
    const result = scanFolder({
      folderPath,
      maxFileSize,
      includeHidden,
      excludeGlobs: loaded.excludeGlobs,
    });
    totalFilesScanned += result.totalFilesScanned;
    totalMatches += result.totalMatches;
    findings.push(...result.findings);
    for (const [type, count] of Object.entries(result.matchesByType)) {
      matchesByType[type] = (matchesByType[type] || 0) + count;
    }
  }

  const combined = { totalFilesScanned, totalMatches, matchesByType, findings };
  if (json) {
    console.log(formatAsJson(combined));
  } else {
    printHuman(combined);
  }
  return totalMatches > 0 ? 1 : 0;
}

const isEntrypoint = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isEntrypoint) {
  try {
    process.exitCode = runCli();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
