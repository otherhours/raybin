import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { resolveList, resolveSecret, resolveValue } from "../../lib/config.mjs";

export function loadMusicConfig(env = process.env) {
  const stateHome = env.XDG_STATE_HOME || join(env.HOME || homedir(), ".local", "state");
  const stateDir =
    resolveValue("music.stateDir", { envVar: "RAYBIN_MUSIC_STATE_DIR", expandHome: true, env }) ||
    join(stateHome, "raybin", "music");
  const configDir =
    resolveValue("music.configDir", { envVar: "RAYBIN_MUSIC_CONFIG_DIR", expandHome: true, env }) ||
    join(stateHome, "raybin", "music");
  const lastfmUser = resolveValue("music.lastfmUser", { envVar: "LASTFM_USER", env });
  const discoverPlaylistName = resolveValue("music.discoverPlaylistName", {
    defaultValue: "Raybin Discover",
    env,
  });
  const flowsMinTracks = Math.max(
    1,
    Number(resolveValue("music.flowsMinTracks", { defaultValue: "8", env })) || 8,
  );
  const dryRunDefault = resolveValue("music.dryRunDefault", { defaultValue: "true", env }) !== "false";
  const configuredSources = resolveList("music.sources", { env });
  const sources = configuredSources.length ? configuredSources : ["kexp", "bandcamp"];
  const ntsEpisodes = resolveList("music.ntsEpisodes", { env });
  const genrePrefix = resolveValue("music.genrePrefix", { defaultValue: "Favorites · ", env });
  return {
    stateDir,
    configDir,
    tokensPath: join(stateDir, "tokens.json"),
    hiddenPath: join(stateDir, "hidden-tracks.json"),
    missesPath: join(stateDir, "misses.jsonl"),
    lastfmUser,
    discoverPlaylistName,
    flowsMinTracks,
    dryRunDefault,
    sources,
    ntsEpisodes,
    genrePrefix,
  };
}

export function loadMusicSecrets(env = process.env) {
  return {
    lastfmApiKey: resolveSecret("LASTFM_API_KEY", { env }),
    spotifyClientId: resolveSecret("SPOTIFY_CLIENT_ID", { env }),
    spotifyRefreshToken: resolveSecret("SPOTIFY_REFRESH_TOKEN", { env }),
    spotifyRedirectUri:
      resolveSecret("SPOTIFY_REDIRECT_URI", { env }) || "http://127.0.0.1:43821/callback",
  };
}

export function writeJsonAtomic(filePath, data, mode = 0o600) {
  const dir = join(filePath, "..");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2), { mode });
  renameSync(tmp, filePath);
  try {
    chmodSync(filePath, mode);
  } catch {
    /* Platform may not support chmod semantics. */
  }
}

export function readHiddenTracks(hiddenPath) {
  if (!existsSync(hiddenPath)) return [];
  const parsed = JSON.parse(readFileSync(hiddenPath, "utf8"));
  return Array.isArray(parsed) ? parsed : [];
}

export function addHiddenTrack(hiddenPath, entry) {
  const list = readHiddenTracks(hiddenPath);
  if (!list.some((item) => item.id === entry.id)) {
    list.push({ ...entry, hiddenAt: new Date().toISOString() });
    writeJsonAtomic(hiddenPath, list, 0o600);
  }
  return list;
}

export function removeHiddenTrack(hiddenPath, id) {
  const list = readHiddenTracks(hiddenPath).filter((item) => item.id !== id);
  writeJsonAtomic(hiddenPath, list, 0o600);
  return list;
}

export function appendMisses(missesPath, entries) {
  if (!entries.length) return;
  const dir = join(missesPath, "..");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const existing = existsSync(missesPath) ? readFileSync(missesPath, "utf8") : "";
  const lines = entries.map((e) =>
    JSON.stringify({ ...e, at: e.at || new Date().toISOString() }),
  );
  writeFileSync(missesPath, `${existing}${lines.join("\n")}\n`, { mode: 0o600 });
}
