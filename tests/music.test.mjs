import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadMusicConfig, readHiddenTracks } from "../tools/music/config.mjs";
import { groupTracksByGenre, meetsConfidence, resolveCandidate } from "../tools/music/confidence.mjs";
import { runCli } from "../tools/music/cli.mjs";
import { parseBandcampRss, parseKexpPlays, parseNtsEpisode } from "../tools/music/sources.mjs";
import { buildPkceChallenge, buildSpotifyAuthUrl } from "../tools/music/spotify.mjs";

test("music confidence matcher ranks ISRC > exact > partial > low", () => {
  const candidates = [
    { id: "1", uri: "spotify:track:1", title: "Song", artist: "Artist", isrc: "US123" },
    { id: "2", uri: "spotify:track:2", title: "Song (Live)", artist: "Artist", isrc: "US999" },
  ];
  assert.equal(resolveCandidate({ title: "Other", artist: "X", isrc: "us123" }, candidates).confidence, "exact");
  assert.equal(resolveCandidate({ title: "Song", artist: "Artist" }, candidates).confidence, "high");
  assert.equal(meetsConfidence("high", "medium"), true);
  assert.equal(meetsConfidence("low", "medium"), false);
  assert.equal(groupTracksByGenre([{ genre: "Rock" }, { genre: "Rock" }], 2)[0].playlistName, "Full Stack Rock");
  assert.equal(groupTracksByGenre([{ genre: "__proto__" }, { genre: "__proto__" }], 2)[0].playlistName, "Favorites · __proto__");
  assert.equal(groupTracksByGenre([{ genre: "constructor" }, { genre: "constructor" }], 2)[0].playlistName, "Favorites · constructor");
});

test("music source parsers handle KEXP, NTS, and Bandcamp", () => {
  assert.equal(parseKexpPlays({ results: [{ id: 5, song: "Hi", artist: "Lo" }] }).length, 1);
  assert.equal(parseNtsEpisode({ embeds: { tracklist: { results: [{ uid: "u", artist: "A", title: "B" }] } } }).length, 1);
  assert.equal(parseBandcampRss('<item><title>Alpha, "Beta"</title><guid>1</guid></item>').length, 1);
  assert.deepEqual(
    parseBandcampRss('<item><title>Alpha &amp;amp; Co, &quot;&amp;lt;Beta&amp;gt;&quot;</title><guid>2</guid></item>'),
    [{ sourceId: "2", artist: "Alpha &amp; Co", title: "&lt;Beta&gt;", source: "bandcamp" }],
  );
});

test("music PKCE URL builder and CLI --check / hidden / discover dry-run", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "raybin-music-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(
    join(dir, "config.json"),
    JSON.stringify({
      schemaVersion: 1,
      music: { stateDir: dir, sources: ["kexp"], lastfmUser: "demo", dryRunDefault: true },
    }),
  );
  const env = { ...process.env, RAYBIN_CONFIG_DIR: dir, HOME: dir };

  const { challenge } = buildPkceChallenge();
  const url = buildSpotifyAuthUrl({ clientId: "cid", redirectUri: "http://127.0.0.1:43821/callback", challenge, state: "s1" });
  assert.match(url, /code_challenge_method=S256/);

  assert.equal(await runCli(["--check"], env), 0);
  assert.equal(await runCli(["hidden", "add", "kexp:1", "Track", "Artist"], env), 0);
  const cfg = loadMusicConfig(env);
  assert.equal(readHiddenTracks(cfg.hiddenPath).length, 1);
  assert.equal(await runCli(["hidden", "remove", "kexp:1"], env), 0);
  assert.equal(readHiddenTracks(cfg.hiddenPath).length, 0);

  const mockFetch = async () => ({
    ok: true,
    text: async () => JSON.stringify({ results: [{ id: 7, song: "Track 7", artist: "Band 7" }] }),
  });
  assert.equal(await runCli(["discover", "--dry-run", "--json"], env, mockFetch), 0);
});
