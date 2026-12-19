import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export function configDir(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.RAYBIN_CONFIG_DIR?.trim();
  if (explicit) return expandHome(explicit, env.HOME || homedir());
  const xdg = env.XDG_CONFIG_HOME?.trim() || join(homedir(), ".config");
  return join(xdg, "raybin", "raycast");
}

export function expandHome(value: string, home: string = homedir()): string {
  if (value === "~") return home;
  if (value.startsWith("~/")) return join(home, value.slice(2));
  return value;
}

export function readConfigValue(
  dotPath: string,
  env: NodeJS.ProcessEnv = process.env,
): string | number | boolean | undefined {
  const file = join(configDir(env), "config.json");
  if (!existsSync(file)) return undefined;
  let cursor: unknown;
  try {
    cursor = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
  for (const part of dotPath.split(".")) {
    if (
      !part ||
      part === "__proto__" ||
      part === "constructor" ||
      part === "prototype"
    ) {
      return undefined;
    }
    if (
      cursor === null ||
      typeof cursor !== "object" ||
      !Object.hasOwn(cursor, part)
    ) {
      return undefined;
    }
    cursor = (cursor as Record<string, unknown>)[part];
  }
  if (
    typeof cursor === "string" ||
    typeof cursor === "number" ||
    typeof cursor === "boolean"
  ) {
    return cursor;
  }
  return undefined;
}

export function resolveSetting(
  prefValue: string | undefined,
  dotPath: string,
  fallback = "",
  { shouldExpandHome = false, env = process.env } = {},
): string {
  const fromPref = prefValue?.trim();
  const raw = fromPref || readConfigValue(dotPath, env);
  const value =
    raw === undefined || raw === null || raw === "" ? fallback : String(raw);
  return shouldExpandHome ? expandHome(value, env.HOME || homedir()) : value;
}
