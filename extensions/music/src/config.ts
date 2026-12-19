import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export function expandHome(value: string, home: string = homedir()): string {
  if (value === "~") return home;
  if (value.startsWith("~/")) return join(home, value.slice(2));
  return value;
}

export function configDir(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.RAYBIN_CONFIG_DIR?.trim();
  if (explicit) return expandHome(explicit, env.HOME || homedir());
  const xdg = env.XDG_CONFIG_HOME?.trim() || join(homedir(), ".config");
  return join(xdg, "raybin", "raycast");
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): Record<string, unknown> {
  const file = join(configDir(env), "config.json");
  if (!existsSync(file)) return {};
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export interface MusicSettings {
  stateDir: string;
  hiddenPath: string;
  lastfmUser: string;
  discoverPlaylistName: string;
  flowsMinTracks: number;
  sources: string[];
  ntsEpisodes: string[];
  genrePrefix: string;
}

export function resolveMusicSettings(
  prefs: {
    lastfmUser?: string;
    discoverPlaylistName?: string;
    flowsMinTracks?: string;
    stateDir?: string;
  } = {},
  env: NodeJS.ProcessEnv = process.env,
): MusicSettings {
  const root = readConfig(env);
  const music = (root.music && typeof root.music === "object" ? root.music : {}) as Record<
    string,
    unknown
  >;
  const home = env.HOME || homedir();
  const stateHome = env.XDG_STATE_HOME || join(home, ".local", "state");
  const rawState =
    prefs.stateDir?.trim() ||
    (typeof music.stateDir === "string" ? music.stateDir : "") ||
    join(stateHome, "raybin", "music");
  const stateDir = expandHome(rawState, home);
  const sources = Array.isArray(music.sources)
    ? music.sources.filter((s): s is string => typeof s === "string")
    : ["kexp", "bandcamp"];
  const ntsEpisodes = Array.isArray(music.ntsEpisodes)
    ? music.ntsEpisodes.filter((s): s is string => typeof s === "string")
    : [];
  return {
    stateDir,
    hiddenPath: join(stateDir, "hidden-tracks.json"),
    lastfmUser:
      prefs.lastfmUser?.trim() ||
      (typeof music.lastfmUser === "string" ? music.lastfmUser : ""),
    discoverPlaylistName:
      prefs.discoverPlaylistName?.trim() ||
      (typeof music.discoverPlaylistName === "string"
        ? music.discoverPlaylistName
        : "Raybin Discover"),
    flowsMinTracks: Math.max(
      1,
      Number(prefs.flowsMinTracks || music.flowsMinTracks || 8) || 8,
    ),
    sources: sources.length ? sources : ["kexp", "bandcamp"],
    ntsEpisodes,
    genrePrefix:
      typeof music.genrePrefix === "string" ? music.genrePrefix : "Favorites · ",
  };
}
