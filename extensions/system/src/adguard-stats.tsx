import {
  Action,
  ActionPanel,
  getPreferenceValues,
  Icon,
  List,
  openExtensionPreferences,
} from "@raycast/api";
import { useEffect, useState } from "react";
import { type AdGuardStats, humanBytes, readAdGuardStats } from "./adguard";
import { resolveSetting } from "./config";

interface Prefs {
  adguardDbPath?: string;
  adguardWindowHours?: string;
}

export default function Command() {
  const prefs = getPreferenceValues<Prefs>();
  const dbPath = resolveSetting(prefs.adguardDbPath, "system.adguardDbPath", "", {
    shouldExpandHome: true,
  });
  const sqliteBin = resolveSetting(undefined, "system.sqlite3Bin", "/usr/bin/sqlite3", {
    shouldExpandHome: true,
  });
  const windowHours = Number(
    resolveSetting(prefs.adguardWindowHours, "system.adguardWindowHours", "24"),
  );

  const [stats, setStats] = useState<AdGuardStats>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(Boolean(dbPath));
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    if (!dbPath) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    readAdGuardStats({ dbPath, sqliteBin, windowHours })
      .then((value) => {
        if (active) setStats(value);
      })
      .catch((err) => {
        if (active) {
          setStats(undefined);
          setError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [dbPath, sqliteBin, windowHours, attempt]);

  const actions = (
    <ActionPanel>
      <Action
        title="Refresh Stats"
        icon={Icon.ArrowClockwise}
        onAction={() => setAttempt((n) => n + 1)}
      />
      <Action
        title="Configure System"
        icon={Icon.Gear}
        onAction={openExtensionPreferences}
      />
    </ActionPanel>
  );

  return (
    <List isLoading={loading} navigationTitle="AdGuard Stats">
      {stats ? (
        <>
          {stats.lifetime && (
            <List.Section title="Lifetime Summary">
              <List.Item
                title="Ads blocked"
                subtitle={stats.lifetime.ads.toLocaleString()}
                accessories={[
                  { text: `${stats.lifetime.blockRate.toFixed(1)}% of checked` },
                ]}
                actions={actions}
              />
              <List.Item
                title="Trackers / Phishing"
                subtitle={`${stats.lifetime.trackers.toLocaleString()} / ${stats.lifetime.phishing.toLocaleString()}`}
                accessories={[{ text: `${humanBytes(stats.lifetime.savedBytes)} saved` }]}
                actions={actions}
              />
            </List.Section>
          )}
          <List.Section title={`Recent Hours (${stats.history.length})`}>
            {stats.history.map((row) => (
              <List.Item
                key={row.at}
                title={row.at}
                subtitle={`${row.ads} ads · ${row.trackers} trackers · ${row.phishing} phishing`}
                accessories={[
                  { text: `${row.blockRate.toFixed(1)}%` },
                  { text: humanBytes(row.savedBytes) },
                ]}
                actions={actions}
              />
            ))}
          </List.Section>
        </>
      ) : (
        <List.EmptyView
          title={
            error
              ? "Unable to read AdGuard stats"
              : dbPath
                ? "Reading AdGuard stats…"
                : "Configure AdGuard database path"
          }
          description={
            error ||
            "Set adguardDbPath in System preferences or system.adguardDbPath in ~/.config/raybin/raycast/config.json."
          }
          actions={actions}
        />
      )}
    </List>
  );
}
