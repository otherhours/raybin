import { execFile } from "node:child_process";

export interface BrewOutdatedItem {
  name: string;
  kind: "formula" | "cask";
  installedVersions: string[];
  currentVersion: string;
  pinned: boolean;
}

export function parseBrewOutdated(jsonText: string): BrewOutdatedItem[] {
  const parsed = JSON.parse(jsonText) as {
    formulae?: Array<{
      name?: string;
      installed_versions?: string[];
      current_version?: string;
      pinned?: boolean;
    }>;
    casks?: Array<{
      name?: string;
      installed_versions?: string | string[];
      current_version?: string;
    }>;
  };
  const items: BrewOutdatedItem[] = [];
  for (const formula of parsed.formulae ?? []) {
    if (!formula.name) continue;
    items.push({
      name: formula.name,
      kind: "formula",
      installedVersions: Array.isArray(formula.installed_versions)
        ? formula.installed_versions
        : [],
      currentVersion: formula.current_version ?? "unknown",
      pinned: Boolean(formula.pinned),
    });
  }
  for (const cask of parsed.casks ?? []) {
    if (!cask.name) continue;
    const installed = Array.isArray(cask.installed_versions)
      ? cask.installed_versions
      : cask.installed_versions
        ? [cask.installed_versions]
        : [];
    items.push({
      name: cask.name,
      kind: "cask",
      installedVersions: installed,
      currentVersion: cask.current_version ?? "unknown",
      pinned: false,
    });
  }
  return items;
}

export function readBrewOutdated(brewBin: string): Promise<BrewOutdatedItem[]> {
  const bin = brewBin || "brew";
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      ["outdated", "--json=v2"],
      {
        timeout: 30000,
        maxBuffer: 4 * 1024 * 1024,
        env: {
          ...process.env,
          PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH || ""}`,
        },
      },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(stderr.trim() || error.message));
          return;
        }
        try {
          resolve(parseBrewOutdated(stdout));
        } catch (parseErr) {
          reject(
            new Error(
              `Failed to parse brew outdated JSON: ${parseErr instanceof Error ? parseErr.message : String(parseErr)}`,
            ),
          );
        }
      },
    );
  });
}
