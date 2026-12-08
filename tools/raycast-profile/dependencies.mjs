import { spawnSync } from "node:child_process";
import { accessSync, constants, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ProviderError,
  resolveProvider,
} from "../../extensions/files/src/providers/resolve.mts";
import { isEnabled } from "./audit.mjs";

const atlas = fileURLToPath(
  new URL("../../scripts/open-atlas.sh", import.meta.url),
);

function checkAtlas() {
  return (
    spawnSync("/bin/sh", [atlas, "--check"], { timeout: 3000, stdio: "ignore" })
      .status === 0
  );
}

function isAtlas(item) {
  if (!item.key.startsWith("script:")) return false;
  const path = item.key.slice("script:".length);
  if (basename(path) !== "open-atlas.sh") return false;
  const script = readFileSync(
    path.startsWith("~/") ? join(homedir(), path.slice(2)) : path,
    "utf8",
  );
  return (
    /@raycast\.packageName\s+Raytchet\s*$/m.test(script) &&
    /@raycast\.title\s+Open Atlas\s*$/m.test(script)
  );
}

export async function checkDependencies(
  inventory,
  profile,
  { provider = resolveProvider, atlasReady = checkAtlas } = {},
) {
  const findings = [],
    unverified = [];
  const checked = new Set();
  for (const key of profile.allow) {
    const item = inventory.entries.get(key);
    if (!item || !isEnabled(inventory, item)) continue;
    if (isAtlas(item)) {
      if (!checked.has("atlas") && !atlasReady())
        findings.push(
          "Open Atlas · Configure an HTTPS destination or install its local launcher.",
        );
      checked.add("atlas");
      continue;
    }
    if (!item.parent || checked.has(item.parent)) continue;
    const prefs = inventory.rows.nodeExtensions.get(item.parent)?.meta ?? {};
    if (/^(local|store):otherhours\/raytchet-files\//.test(key)) {
      checked.add(item.parent);
      try {
        // Raycast omits password preferences from settings exports. Never copy
        // credentials into the portable profile or send an inference request.
        await provider({
          renameProvider: prefs.renameProvider,
          renameModel: prefs.renameModel,
        });
      } catch (err) {
        if (!(err instanceof ProviderError)) throw err;
        if (
          (prefs.renameProvider === "openai" ||
            prefs.renameProvider === "auto") &&
          err.message.includes("OpenAI API key")
        )
          unverified.push(
            "Files · Verify the OpenAI key in Raycast. Password preferences are omitted from settings exports.",
          );
        else findings.push("Files · " + err.message);
      }
    } else if (
      /^(local|store):otherhours\/raytchet-system\/runner-(status|menu)$/.test(
        key,
      )
    ) {
      checked.add(item.parent);
      if (
        !/^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/.test(
          prefs.runnerHost?.trim() ?? "",
        )
      )
        findings.push("System · Set a valid Runner SSH Alias in Raycast.");
      try {
        accessSync("/usr/bin/ssh", constants.X_OK);
      } catch {
        findings.push("System · The SSH executable is unavailable.");
      }
    }
  }
  return { findings, unverified };
}
