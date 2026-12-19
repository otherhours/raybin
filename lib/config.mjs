#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const VALID_SECTIONS = [
  "atlas",
  "homebrew",
  "system",
  "dotfiles",
  "scanner",
  "media",
  "cleanup",
  "chatgpt",
  "music",
  "files",
];

function rejectControlChars(value, label) {
  if (/[\0\r\n]/.test(value)) {
    throw new Error(`${label} must not contain control characters.`);
  }
  return value;
}

export function configDir(env = process.env) {
  const explicit = env.RAYBIN_CONFIG_DIR?.trim();
  if (explicit) return expandHome(rejectControlChars(explicit, "RAYBIN_CONFIG_DIR"));
  const xdg = env.XDG_CONFIG_HOME?.trim() || join(homedir(), ".config");
  return join(xdg, "raybin", "raycast");
}

export function expandHome(value, home = homedir()) {
  if (typeof value !== "string") return value;
  if (value === "~") return home;
  if (value.startsWith("~/")) return join(home, value.slice(2));
  return value;
}

export function configFilePath(name, env = process.env) {
  if (!name || isAbsolute(name) || name.includes("/") || name.includes("\\") || name === "." || name === "..") {
    throw new Error(`Invalid config filename: ${name}`);
  }
  const safe = basename(name);
  if (safe !== name) throw new Error(`Invalid config filename: ${name}`);
  return join(configDir(env), safe);
}

export function parseEnvFile(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = line.slice(eq + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

export function loadConfig(dir = configDir()) {
  const file = join(dir, "config.json");
  if (!existsSync(file)) return null;
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`Invalid JSON in ${file}: ${error.message}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Config root must be a JSON object: ${file}`);
  }
  if (parsed.schemaVersion !== undefined && parsed.schemaVersion !== 1) {
    throw new Error(`Unsupported schemaVersion ${JSON.stringify(parsed.schemaVersion)} in ${file} (expected 1).`);
  }
  return parsed;
}

export function getByPath(object, dotPath) {
  if (!object || typeof object !== "object") return undefined;
  let cursor = object;
  for (const part of dotPath.split(".")) {
    if (!part || FORBIDDEN_KEYS.has(part)) {
      throw new Error(`Invalid config key path: ${dotPath}`);
    }
    if (cursor === null || typeof cursor !== "object" || !Object.hasOwn(cursor, part)) {
      return undefined;
    }
    cursor = cursor[part];
  }
  return cursor;
}

export function resolveValue(
  dotPath,
  {
    envVar,
    defaultValue,
    expandHome: shouldExpand = false,
    required = false,
    env = process.env,
    dir = configDir(env),
  } = {},
) {
  let raw;
  if (envVar && typeof env[envVar] === "string" && env[envVar] !== "") {
    raw = env[envVar];
  } else {
    const config = loadConfig(dir);
    raw = getByPath(config, dotPath);
    if (raw === undefined || raw === null || raw === "") {
      raw = defaultValue;
    }
  }

  if (raw === undefined || raw === null || raw === "") {
    if (required) {
      const hint = envVar ? ` (or set ${envVar})` : "";
      throw new Error(`Missing config value "${dotPath}" in ${join(dir, "config.json")}${hint}.`);
    }
    return "";
  }

  if (typeof raw === "boolean" || typeof raw === "number") {
    return String(raw);
  }
  if (typeof raw !== "string") {
    throw new Error(`Config value "${dotPath}" must be a string, number, or boolean.`);
  }
  rejectControlChars(raw, dotPath);
  return shouldExpand ? expandHome(raw, env.HOME || homedir()) : raw;
}

export function resolveList(
  dotPath,
  { expandHome: shouldExpand = false, required = false, env = process.env, dir = configDir(env) } = {},
) {
  const config = loadConfig(dir);
  const raw = getByPath(config, dotPath);
  if (raw === undefined || raw === null) {
    if (required) {
      throw new Error(`Missing config list "${dotPath}" in ${join(dir, "config.json")}.`);
    }
    return [];
  }
  if (!Array.isArray(raw) || raw.some((item) => typeof item !== "string")) {
    throw new Error(`Config list "${dotPath}" must be an array of strings.`);
  }
  return raw.map((item) => {
    rejectControlChars(item, dotPath);
    return shouldExpand ? expandHome(item, env.HOME || homedir()) : item;
  });
}

export function resolveSecret(
  name,
  { required = false, env = process.env, dir = configDir(env), opReader } = {},
) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    throw new Error(`Invalid secret variable name: ${name}`);
  }
  let value = typeof env[name] === "string" && env[name] !== "" ? env[name] : "";
  if (!value) {
    const file = join(dir, "secrets.env");
    if (existsSync(file)) {
      const parsed = parseEnvFile(readFileSync(file, "utf8"));
      value = parsed[name] ?? "";
    }
  }
  if (!value) {
    if (required) {
      throw new Error(`Missing secret "${name}". Set ${name} in environment or ${join(dir, "secrets.env")}.`);
    }
    return "";
  }
  rejectControlChars(value, name);
  if (value.startsWith("op://")) {
    const readOp =
      opReader ||
      ((ref) =>
        execFileSync("op", ["read", ref], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        }).trim());
    try {
      value = readOp(value);
    } catch {
      throw new Error(`Failed to resolve 1Password reference for "${name}". Check \`op\` sign-in.`);
    }
    if (!value) {
      throw new Error(`Resolved empty secret for "${name}".`);
    }
    rejectControlChars(value, name);
  }
  return value;
}

export function readJsonFile(filePath, label = filePath) {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(filePath, "utf8"));
  } catch (error) {
    throw new Error(`Invalid JSON in ${label}: ${error.message}`);
  }
  return parsed;
}

export function checkConfig(dir = configDir()) {
  const file = join(dir, "config.json");
  if (!existsSync(file)) {
    return { ok: false, errors: [`Missing ${file}.`] };
  }
  const errors = [];
  let config;
  try {
    config = loadConfig(dir);
  } catch (error) {
    return { ok: false, errors: [error.message] };
  }
  if (config.schemaVersion !== 1) {
    errors.push(`Expected schemaVersion 1 in ${file}.`);
  }
  for (const section of VALID_SECTIONS) {
    if (config[section] !== undefined && (config[section] === null || typeof config[section] !== "object" || Array.isArray(config[section]))) {
      errors.push(`Section "${section}" must be a JSON object.`);
    }
  }
  const secretsFile = join(dir, "secrets.env");
  if (existsSync(secretsFile)) {
    const mode = statSync(secretsFile).mode & 0o077;
    if (mode !== 0) {
      errors.push(`${secretsFile} is accessible to group/others; run chmod 600.`);
    }
  }
  return { ok: errors.length === 0, errors };
}

function parseFlags(args) {
  const positional = [];
  const flags = {
    envVar: undefined,
    defaultValue: undefined,
    expandHome: false,
    required: false,
  };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--expand-home") {
      flags.expandHome = true;
    } else if (arg === "--required") {
      flags.required = true;
    } else if (arg === "--env") {
      flags.envVar = args[++i];
      if (!flags.envVar) throw new Error("--env requires a variable name.");
    } else if (arg === "--default") {
      flags.defaultValue = args[++i];
      if (flags.defaultValue === undefined) throw new Error("--default requires a value.");
    } else if (arg.startsWith("--")) {
      throw new Error(`Unknown flag: ${arg}`);
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

export function runCli(argv = process.argv.slice(2)) {
  const [command, ...rest] = argv;
  if (!command || command === "-h" || command === "--help") {
    console.log(
      "Usage: config.mjs <path | file <name> | get <dot.path> [flags] | list <dot.path> [flags] | secret <NAME> [--required] | check>",
    );
    return 0;
  }
  if (command === "path") {
    console.log(configDir());
    return 0;
  }
  if (command === "file") {
    if (rest.length !== 1) throw new Error("Usage: config.mjs file <name>");
    console.log(configFilePath(rest[0]));
    return 0;
  }
  if (command === "check") {
    const result = checkConfig();
    if (!result.ok) {
      for (const error of result.errors) console.error(error);
      return 1;
    }
    console.log(`Config OK: ${join(configDir(), "config.json")}`);
    return 0;
  }
  const { positional, flags } = parseFlags(rest);
  if (command === "get") {
    if (positional.length !== 1) throw new Error("Usage: config.mjs get <dot.path> [--env VAR] [--default VAL] [--expand-home] [--required]");
    process.stdout.write(resolveValue(positional[0], flags));
    return 0;
  }
  if (command === "list") {
    if (positional.length !== 1) throw new Error("Usage: config.mjs list <dot.path> [--expand-home] [--required]");
    const items = resolveList(positional[0], flags);
    if (items.length) process.stdout.write(`${items.join("\n")}\n`);
    return 0;
  }
  if (command === "secret") {
    if (positional.length !== 1) throw new Error("Usage: config.mjs secret <NAME> [--required]");
    process.stdout.write(resolveSecret(positional[0], flags));
    return 0;
  }
  throw new Error(`Unknown command: ${command}`);
}

const isEntrypoint = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isEntrypoint) {
  try {
    process.exitCode = runCli();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
