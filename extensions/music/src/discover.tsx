import {
  Action,
  ActionPanel,
  getPreferenceValues,
  Icon,
  List,
  openExtensionPreferences,
  showToast,
  Toast,
} from "@raycast/api";
import { useEffect, useState } from "react";
import { resolveMusicSettings } from "./config";
import {
  type DiscoveryTrack,
  fetchDiscoveryTracks,
  hideTrack,
  readHiddenTracks,
} from "./music";

export default function Command() {
  const prefs = getPreferenceValues<{
    lastfmUser?: string;
    discoverPlaylistName?: string;
    flowsMinTracks?: string;
    stateDir?: string;
  }>();
  const settings = resolveMusicSettings(prefs);
  const [tracks, setTracks] = useState<DiscoveryTrack[]>([]);
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(
    () => new Set(readHiddenTracks(settings.hiddenPath).map((t) => t.id)),
  );
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    fetchDiscoveryTracks(settings.sources, settings.ntsEpisodes)
      .then((items) => {
        if (active) setTracks(items);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [settings.sources.join(","), settings.ntsEpisodes.join(","), attempt]);

  const visible = tracks.filter((t) => !hiddenIds.has(t.id));

  return (
    <List isLoading={loading} navigationTitle={settings.discoverPlaylistName}>
      {visible.length > 0 ? (
        visible.map((track) => (
          <List.Item
            key={track.id}
            title={track.title}
            subtitle={track.artist}
            accessories={[{ tag: track.source.toUpperCase() }]}
            actions={
              <ActionPanel>
                <Action.CopyToClipboard
                  title="Copy Artist & Title"
                  content={`${track.artist} — ${track.title}`}
                />
                <Action
                  title="Hide Track"
                  icon={Icon.EyeDisabled}
                  onAction={async () => {
                    const updated = hideTrack(settings.hiddenPath, track);
                    setHiddenIds(new Set(updated.map((t) => t.id)));
                    await showToast({
                      style: Toast.Style.Success,
                      title: "Hidden from Discover",
                      message: track.title,
                    });
                  }}
                />
                <Action
                  title="Refresh Feeds"
                  icon={Icon.ArrowClockwise}
                  onAction={() => setAttempt((n) => n + 1)}
                />
                <Action
                  title="Configure Music"
                  icon={Icon.Gear}
                  onAction={openExtensionPreferences}
                />
              </ActionPanel>
            }
          />
        ))
      ) : (
        <List.EmptyView
          title={
            error
              ? "Failed to load discovery feeds"
              : loading
                ? "Fetching discovery feeds…"
                : "No tracks available"
          }
          description={
            error ||
            `Configured sources: ${settings.sources.join(", ")}. Edit music.sources in ~/.config/raybin/raycast/config.json.`
          }
          actions={
            <ActionPanel>
              <Action
                title="Refresh Feeds"
                icon={Icon.ArrowClockwise}
                onAction={() => setAttempt((n) => n + 1)}
              />
              <Action
                title="Configure Music"
                icon={Icon.Gear}
                onAction={openExtensionPreferences}
              />
            </ActionPanel>
          }
        />
      )}
    </List>
  );
}
