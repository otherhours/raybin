import {
  Action,
  ActionPanel,
  Color,
  getPreferenceValues,
  Icon,
  List,
  openExtensionPreferences,
} from "@raycast/api";
import { useEffect, useState } from "react";
import { type BrewOutdatedItem, readBrewOutdated } from "./brew";
import { resolveSetting } from "./config";

interface Prefs {
  brewBin?: string;
}

export default function Command() {
  const prefs = getPreferenceValues<Prefs>();
  const brewBin = resolveSetting(
    prefs.brewBin,
    "homebrew.brewBin",
    "/opt/homebrew/bin/brew",
    { shouldExpandHome: true },
  );
  const [items, setItems] = useState<BrewOutdatedItem[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    readBrewOutdated(brewBin)
      .then((value) => {
        if (active) setItems(value);
      })
      .catch((err) => {
        if (active) {
          setItems([]);
          setError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [brewBin, attempt]);

  const actions = (
    <ActionPanel>
      <Action
        title="Refresh Outdated Packages"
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

  const formulae = items.filter((item) => item.kind === "formula");
  const casks = items.filter((item) => item.kind === "cask");

  return (
    <List isLoading={loading} navigationTitle="Brew Status">
      {items.length > 0 ? (
        <>
          {formulae.length > 0 && (
            <List.Section title={`Formulae (${formulae.length})`}>
              {formulae.map((item) => (
                <List.Item
                  key={`formula:${item.name}`}
                  title={item.name}
                  subtitle={`${item.installedVersions.join(", ") || "unknown"} → ${item.currentVersion}`}
                  accessories={
                    item.pinned
                      ? [{ tag: { value: "Pinned", color: Color.Yellow } }]
                      : []
                  }
                  actions={
                    <ActionPanel>
                      <Action.CopyToClipboard
                        title="Copy Upgrade Command"
                        content={`brew upgrade ${item.name}`}
                      />
                      <Action
                        title="Refresh Outdated Packages"
                        icon={Icon.ArrowClockwise}
                        onAction={() => setAttempt((n) => n + 1)}
                      />
                      <Action
                        title="Configure System"
                        icon={Icon.Gear}
                        onAction={openExtensionPreferences}
                      />
                    </ActionPanel>
                  }
                />
              ))}
            </List.Section>
          )}
          {casks.length > 0 && (
            <List.Section title={`Casks (${casks.length})`}>
              {casks.map((item) => (
                <List.Item
                  key={`cask:${item.name}`}
                  title={item.name}
                  subtitle={`${item.installedVersions.join(", ") || "unknown"} → ${item.currentVersion}`}
                  accessories={[{ tag: { value: "Cask", color: Color.Blue } }]}
                  actions={
                    <ActionPanel>
                      <Action.CopyToClipboard
                        title="Copy Upgrade Command"
                        content={`brew upgrade --cask ${item.name}`}
                      />
                      <Action
                        title="Refresh Outdated Packages"
                        icon={Icon.ArrowClockwise}
                        onAction={() => setAttempt((n) => n + 1)}
                      />
                      <Action
                        title="Configure System"
                        icon={Icon.Gear}
                        onAction={openExtensionPreferences}
                      />
                    </ActionPanel>
                  }
                />
              ))}
            </List.Section>
          )}
        </>
      ) : (
        <List.EmptyView
          title={
            error
              ? "Homebrew check failed"
              : loading
                ? "Checking outdated packages…"
                : "Everything is up to date"
          }
          description={
            error || "Run Upgrade Homebrew Packages anytime to update."
          }
          actions={actions}
        />
      )}
    </List>
  );
}
