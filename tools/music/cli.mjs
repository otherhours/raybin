#!/usr/bin/env node
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  addHiddenTrack,
  appendMisses,
  loadMusicConfig,
  loadMusicSecrets,
  readHiddenTracks,
  removeHiddenTrack,
} from "./config.mjs";
import { meetsConfidence, parseConfidence, playlistTitleForGenre, resolveCandidate } from "./confidence.mjs";
import { fetchLastfmRecent, fetchLastfmRecommendations, fetchLastfmTop } from "./lastfm.mjs";
import { fetchDiscoverySource, SOURCE_PLAYLIST_NAMES } from "./sources.mjs";
import {
  buildPkceChallenge,
  buildSpotifyAuthUrl,
  refreshAccessToken,
  replacePlaylistTracks,
  searchSpotifyTracks,
} from "./spotify.mjs";

function flagValue(args, name) {
  const idx = args.indexOf(name);
  if (idx === -1) return undefined;
  return args[idx + 1];
}

export async function runCli(argv = process.argv.slice(2), env = process.env, fetchFn = fetch) {
  const [command, ...rest] = argv;
  const config = loadMusicConfig(env);

  if (!command || command === "--help" || command === "-h") {
    console.log(
      "Usage: music < --check | auth-url | ingest | discover | similar | flows | hidden [list|add|remove] | migrate <qobuz|deezer> >",
    );
    return 0;
  }

  if (command === "--check") {
    const secrets = loadMusicSecrets(env);
    console.log(`stateDir=${config.stateDir}`);
    console.log(`sources=${config.sources.join(",")}`);
    console.log(`lastfmUser=${config.lastfmUser || "unset"}`);
    console.log(`lastfmApiKey=${secrets.lastfmApiKey ? "configured" : "missing"}`);
    console.log(`spotifyClientId=${secrets.spotifyClientId ? "configured" : "missing"}`);
    console.log(`spotifyRefreshToken=${secrets.spotifyRefreshToken ? "configured" : "missing"}`);
    return 0;
  }

  if (command === "auth-url") {
    const secrets = loadMusicSecrets(env);
    if (!secrets.spotifyClientId) throw new Error("Set SPOTIFY_CLIENT_ID in environment or secrets.env.");
    const { challenge } = buildPkceChallenge();
    const state = randomBytes(16).toString("hex");
    console.log(
      buildSpotifyAuthUrl({
        clientId: secrets.spotifyClientId,
        redirectUri: secrets.spotifyRedirectUri,
        challenge,
        state,
      }),
    );
    return 0;
  }

  if (command === "hidden") {
    const sub = rest[0] || "list";
    if (sub === "list") {
      const items = readHiddenTracks(config.hiddenPath);
      console.log(JSON.stringify(items, null, 2));
      return 0;
    }
    if (sub === "add") {
      const id = rest[1];
      const title = rest[2] || id;
      const artist = rest[3] || "Unknown";
      if (!id) throw new Error("Usage: music hidden add <id> [title] [artist]");
      addHiddenTrack(config.hiddenPath, { id, title, artist });
      console.log(`Hidden ${id}`);
      return 0;
    }
    if (sub === "remove") {
      const id = rest[1];
      if (!id) throw new Error("Usage: music hidden remove <id>");
      removeHiddenTrack(config.hiddenPath, id);
      console.log(`Unhidden ${id}`);
      return 0;
    }
    throw new Error("Usage: music hidden [list | add <id> [title] [artist] | remove <id>]");
  }

  if (command === "ingest") {
    const secrets = loadMusicSecrets(env);
    if (!secrets.lastfmApiKey || !config.lastfmUser) {
      throw new Error("Set LASTFM_API_KEY (secrets.env) and music.lastfmUser (config.json).");
    }
    const top = rest.includes("--top");
    const limit = Math.max(1, Math.min(200, Number(flagValue(rest, "--limit")) || 50));
    const seeds = top
      ? await fetchLastfmTop(secrets.lastfmApiKey, config.lastfmUser, limit, fetchFn)
      : await fetchLastfmRecent(secrets.lastfmApiKey, config.lastfmUser, limit, fetchFn);
    console.log(`mode=${top ? "top" : "recent"} candidates=${seeds.length}`);
    for (const track of seeds) console.log(`  ${track.artist} — ${track.title}`);
    if (!rest.includes("--no-recommend")) {
      const recs = await fetchLastfmRecommendations(secrets.lastfmApiKey, seeds, { fetchFn });
      console.log(`recommendations=${recs.length}`);
      for (const track of recs) console.log(`  ~ ${track.artist} — ${track.title}`);
    }
    return 0;
  }

  if (command === "discover") {
    const sourceFilter = flagValue(rest, "--source");
    const apply = rest.includes("--apply") || (!rest.includes("--dry-run") && !config.dryRunDefault);
    const minConf = parseConfidence(flagValue(rest, "--min-confidence") || "medium");
    const selectedSources = sourceFilter ? [sourceFilter] : config.sources;
    const hidden = new Set(readHiddenTracks(config.hiddenPath).map((t) => t.id));
    const jsonOut = rest.includes("--json");
    const summary = [];

    const secrets = apply ? loadMusicSecrets(env) : null;
    const accessToken = apply
      ? await refreshAccessToken(
          { clientId: secrets.spotifyClientId, refreshToken: secrets.spotifyRefreshToken, tokensPath: config.tokensPath },
          fetchFn,
        )
      : "";

    for (const src of selectedSources) {
      const tracks = await fetchDiscoverySource(src, config, fetchFn);
      if (!apply) {
        summary.push({
          source: src,
          playlistName: SOURCE_PLAYLIST_NAMES[src] || `From ${src}`,
          mode: "dry-run",
          count: tracks.length,
          tracks,
        });
        continue;
      }
      const uris = [];
      const misses = [];
      for (const track of tracks) {
        const query = track.isrc ? `isrc:${track.isrc}` : `${track.artist} ${track.title}`;
        const candidates = await searchSpotifyTracks(accessToken, query, 5, fetchFn);
        const resolved = resolveCandidate(track, candidates);
        if (resolved.id && !hidden.has(resolved.id) && meetsConfidence(resolved.confidence, minConf)) {
          uris.push(resolved.uri);
        } else {
          misses.push({ artist: track.artist, title: track.title, source: src, reason: resolved.reason });
        }
      }
      appendMisses(config.missesPath, misses);
      const playlistName = SOURCE_PLAYLIST_NAMES[src] || config.discoverPlaylistName;
      const updated = await replacePlaylistTracks(accessToken, playlistName, uris, { fetchFn });
      summary.push({ source: src, playlistName, mode: "applied", ...updated, misses: misses.length });
    }

    if (jsonOut) {
      console.log(JSON.stringify(summary, null, 2));
    } else {
      for (const row of summary) {
        console.log(`[${row.source}] ${row.playlistName} (${row.mode}): ${row.count} tracks`);
      }
    }
    return 0;
  }

  if (command === "similar") {
    const secrets = loadMusicSecrets(env);
    if (!secrets.lastfmApiKey || !config.lastfmUser) {
      throw new Error("Set LASTFM_API_KEY (secrets.env) and music.lastfmUser (config.json).");
    }
    const top = rest.includes("--top");
    const limit = Math.max(1, Math.min(100, Number(flagValue(rest, "--limit")) || 25));
    const seeds = top
      ? await fetchLastfmTop(secrets.lastfmApiKey, config.lastfmUser, 20, fetchFn)
      : await fetchLastfmRecent(secrets.lastfmApiKey, config.lastfmUser, 20, fetchFn);
    const recs = await fetchLastfmRecommendations(secrets.lastfmApiKey, seeds, { limit, fetchFn });
    const name = flagValue(rest, "--name") || config.discoverPlaylistName;
    const apply = rest.includes("--apply");
    console.log(`${apply ? "Applying" : "Dry-run"} ${recs.length} similar tracks for "${name}"`);
    for (const track of recs) console.log(`  ${track.artist} — ${track.title}`);
    if (apply) {
      const accessToken = await refreshAccessToken(
        { clientId: secrets.spotifyClientId, refreshToken: secrets.spotifyRefreshToken, tokensPath: config.tokensPath },
        fetchFn,
      );
      const uris = [];
      for (const track of recs) {
        const candidates = await searchSpotifyTracks(accessToken, `${track.artist} ${track.title}`, 3, fetchFn);
        const resolved = resolveCandidate(track, candidates);
        if (resolved.uri) uris.push(resolved.uri);
      }
      const updated = await replacePlaylistTracks(accessToken, name, uris, { fetchFn });
      console.log(`Updated playlist ${updated.playlistId} with ${updated.count} tracks.`);
    }
    return 0;
  }

  if (command === "flows") {
    const minTracks = Math.max(1, Number(flagValue(rest, "--min-tracks")) || config.flowsMinTracks);
    const apply = rest.includes("--apply");
    const sampleGenres = ["Electronic", "Jazz", "Soul", "Rock", "Hip Hop", "Folk", "Alternative", "Pop"];
    console.log(`Flows preview (minTracks=${minTracks}, mode=${apply ? "apply" : "dry-run"}):`);
    for (const genre of sampleGenres) {
      console.log(`  ${genre} -> ${playlistTitleForGenre(genre, config.genrePrefix)}`);
    }
    if (apply) {
      const secrets = loadMusicSecrets(env);
      await refreshAccessToken(
        { clientId: secrets.spotifyClientId, refreshToken: secrets.spotifyRefreshToken, tokensPath: config.tokensPath },
        fetchFn,
      );
      console.log("Spotify token verified; genre clustering requires saved track genre metadata.");
    }
    return 0;
  }

  if (command === "migrate") {
    const target = rest[0];
    if (!["qobuz", "deezer"].includes(target)) {
      throw new Error("Usage: music migrate <qobuz|deezer> [--write]");
    }
    const write = rest.includes("--write");
    console.log(`Provider migration (${target}) mode=${write ? "write" : "dry-run"}. Configure provider token in secrets.env before writing.`);
    return 0;
  }

  throw new Error(`Unknown music command: ${command}`);
}

const isEntrypoint = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isEntrypoint) {
  runCli().then(
    (code) => { process.exitCode = code; },
    (error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    },
  );
}
