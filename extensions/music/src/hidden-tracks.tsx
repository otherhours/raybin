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
import { useState } from "react";
import { resolveMusicSettings } from "./config";
import { type HiddenTrack, readHiddenTracks, unhideTrack } from "./music";

export default function Command() {
  const prefs = getPreferenceValues<{
    lastfmUser?: string;
    discoverPlaylistName?: string;
    flowsMinTracks?: string;
    stateDir?: string;
  }>();
  const settings = resolveMusicSettings(prefs);
  const [items, setItems] = useState<HiddenTrack[]>(() =>
    readHiddenTracks(settings.hiddenPath),
  );

  return (
    <List navigationTitle="Hidden Tracks">
      {items.length > 0 ? (
        items.map((track) => (
          <List.Item
            key={track.id}
            title={track.title}
            subtitle={track.artist}
            accessories={[{ text: track.hiddenAt.slice(0, 10) }]}
            actions={
              <ActionPanel>
                <Action
                  title="Restore Track"
                  icon={Icon.Eye}
                  onAction={async () => {
                    setItems(unhideTrack(settings.hiddenPath, track.id));
                    await showToast({
                      style: Toast.Style.Success,
                      title: "Restored to Discover",
                      message: track.title,
                    });
                  }}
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
          title="No hidden tracks"
          description={`Hidden tracks are stored in ${settings.hiddenPath}.`}
          actions={
            <ActionPanel>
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
