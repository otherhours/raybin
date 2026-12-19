import { execFile } from "node:child_process";
import { existsSync } from "node:fs";

export interface AdGuardPeriod {
  at: string;
  pages: number;
  checked: number;
  ads: number;
  trackers: number;
  phishing: number;
  savedBytes: number;
  blockRate: number;
}

export interface AdGuardStats {
  current?: AdGuardPeriod;
  lifetime?: AdGuardPeriod;
  history: AdGuardPeriod[];
}

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

export function parseAdGuardCsv(data: string): AdGuardPeriod[] {
  const trimmed = data.trim();
  if (!trimmed) return [];
  return trimmed.split(/\r?\n/).map((line) => {
    const row = parseCsvLine(line);
    if (row.length !== 7) {
      throw new Error(`Expected 7 CSV columns from AdGuard, got ${row.length}.`);
    }
    const nums = row.slice(1).map((value) => {
      const parsed = Number(value);
      if (!Number.isFinite(parsed)) {
        throw new Error(`Invalid AdGuard numeric field: ${value}`);
      }
      return parsed;
    });
    const [pages, checked, ads, trackers, phishing, savedBytes] = nums;
    return {
      at: row[0],
      pages,
      checked,
      ads,
      trackers,
      phishing,
      savedBytes,
      blockRate: checked > 0 ? (100 * ads) / checked : 0,
    };
  });
}

function runSqlite(
  sqliteBin: string,
  dbPath: string,
  query: string,
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      sqliteBin,
      ["-readonly", "-csv", "-noheader", dbPath, query],
      { timeout: 10000, maxBuffer: 256 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          reject(
            new Error(stderr.trim() || error.message || "sqlite3 query failed"),
          );
        } else {
          resolve(stdout);
        }
      },
    );
  });
}

export function humanBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  if (bytes >= 1e3) return `${(bytes / 1e3).toFixed(1)} KB`;
  return `${bytes} B`;
}

export async function readAdGuardStats({
  dbPath,
  sqliteBin = "/usr/bin/sqlite3",
  windowHours = 24,
}: {
  dbPath: string;
  sqliteBin?: string;
  windowHours?: number;
}): Promise<AdGuardStats> {
  if (!dbPath) {
    throw new Error(
      "Set adguardDbPath in System preferences or system.adguardDbPath in ~/.config/raybin/raycast/config.json.",
    );
  }
  if (!existsSync(dbPath)) {
    throw new Error(`AdGuard database not found: ${dbPath}`);
  }
  const limit = Math.max(1, Math.min(168, Math.floor(windowHours) || 24));
  const historyCsv = await runSqlite(
    sqliteBin,
    dbPath,
    `SELECT reportDate, pageViewsCount, urlsCheckedCount, adsBlockedCount, trackersBlockedCount, phishingSitesBlockedCount, estimatedDataSaved FROM statistics ORDER BY reportDate DESC LIMIT ${limit};`,
  );
  const summaryCsv = await runSqlite(
    sqliteBin,
    dbPath,
    `SELECT startDate, pageViewsCount, urlsCheckedCount, adsBlockedCount, trackersBlockedCount, phishingSitesBlockedCount, estimatedDataSaved FROM statistics_summary LIMIT 1;`,
  );
  const history = parseAdGuardCsv(historyCsv);
  const lifetime = parseAdGuardCsv(summaryCsv);
  return {
    current: history[0],
    lifetime: lifetime[0],
    history,
  };
}
