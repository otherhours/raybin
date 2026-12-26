import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { resolveMusicSettings } from "../src/config";
import {
  groupByGenre,
  hideTrack,
  parseBandcampRss,
  parseKexpPlays,
  playlistTitleForGenre,
  readHiddenTracks,
  unhideTrack,
} from "../src/music";

test("parses KEXP plays and Bandcamp RSS feeds", () => {
  const kexp = parseKexpPlays({
    results: [
      { id: 1, song: "Dawn", artist: "Artist A" },
      { id: 2, song: "", artist: "Skip" },
    ],
  });
  assert.deepEqual(kexp, [{ id: "kexp:1", artist: "Artist A", title: "Dawn", source: "kexp" }]);

  const xml = `
    <rss><channel>
      <item><title>Band One, “Echoes”</title><guid>g1</guid></item>
      <item><title>Album of the Day: Skip</title><guid>g2</guid></item>
      <item><title>Band &amp;amp; Co, &quot;&amp;lt;Song&amp;gt;&quot;</title><guid>g3</guid></item>
    </channel></rss>
  `;
  assert.deepEqual(parseBandcampRss(xml), [
    { id: "bandcamp:g1", artist: "Band One", title: "Echoes", source: "bandcamp" },
    { id: "bandcamp:g3", artist: "Band &amp; Co", title: "&lt;Song&gt;", source: "bandcamp" },
  ]);
});

test("maps genres to playlist titles and filters by minTracks", () => {
  assert.equal(playlistTitleForGenre("Jazz"), "After Hours Jazz");
  assert.equal(playlistTitleForGenre("Ambient", "Mix · "), "Mix · Ambient");
  const groups = groupByGenre(
    [
      { id: "1", artist: "A", title: "T1", source: "kexp", genre: "Jazz" },
      { id: "2", artist: "A", title: "T2", source: "kexp", genre: "Jazz" },
      { id: "3", artist: "B", title: "T3", source: "kexp", genre: "Folk" },
    ],
    2,
  );
  assert.equal(groups.length, 1);
  assert.equal(groups[0].playlistName, "After Hours Jazz");
});

test("hides and restores tracks in local state dir and reads config.json", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "raybin-music-ext-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(
    join(dir, "config.json"),
    JSON.stringify({
      schemaVersion: 1,
      music: { stateDir: dir, sources: ["kexp"], lastfmUser: "mock-user", flowsMinTracks: 5 },
    }),
  );
  const settings = resolveMusicSettings({}, { RAYBIN_CONFIG_DIR: dir, HOME: dir });
  assert.equal(settings.lastfmUser, "mock-user");
  assert.equal(settings.flowsMinTracks, 5);
  assert.deepEqual(settings.sources, ["kexp"]);

  const track = { id: "kexp:99", artist: "Test", title: "Song", source: "kexp" };
  hideTrack(settings.hiddenPath, track);
  assert.equal(readHiddenTracks(settings.hiddenPath).length, 1);
  unhideTrack(settings.hiddenPath, track.id);
  assert.equal(readHiddenTracks(settings.hiddenPath).length, 0);
});
