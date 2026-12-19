import {
  Action,
  ActionPanel,
  getPreferenceValues,
  Icon,
  List,
  openExtensionPreferences,
} from "@raycast/api";
import { resolveMusicSettings } from "./config";
import { playlistTitleForGenre } from "./music";

const DEFAULT_GENRES = [
  "Electronic",
  "Jazz",
  "Soul",
  "Rock",
  "Hip Hop",
  "Folk",
  "Alternative",
  "Pop",
];

export default function Command() {
  const prefs = getPreferenceValues<{
    lastfmUser?: string;
    discoverPlaylistName?: string;
    flowsMinTracks?: string;
    stateDir?: string;
  }>();
  const settings = resolveMusicSettings(prefs);

  return (
    <List navigationTitle="Favorite Flows">
      <List.Section title={`Playlist mapping (min ${settings.flowsMinTracks} tracks)`}>
        {DEFAULT_GENRES.map((genre) => {
          const playlist = playlistTitleForGenre(genre, settings.genrePrefix);
          return (
            <List.Item
              key={genre}
              title={playlist}
              subtitle={genre}
              actions={
                <ActionPanel>
                  <Action.CopyToClipboard
                    title="Copy CLI Preview Command"
                    content={`node tools/music/cli.mjs flows --min-tracks ${settings.flowsMinTracks}`}
                  />
                  <Action
                    title="Configure Music"
                    icon={Icon.Gear}
                    onAction={openExtensionPreferences}
                  />
                </ActionPanel>
              }
            />
          );
        })}
      </List.Section>
    </List>
  );
}
