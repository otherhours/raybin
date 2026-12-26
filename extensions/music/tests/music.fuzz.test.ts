import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import {
  groupByGenre,
  parseBandcampRss,
  playlistTitleForGenre,
} from "../src/music";

test("parseBandcampRss handles arbitrary input without throwing and returns trimmed records", async () => {
  await fc.assert(
    fc.property(fc.string(), fc.string(), (raw, title) => {
      const inputs = [raw, `<rss><channel><item><title>${title}</title></item></channel></rss>`];
      for (const xml of inputs) {
        const tracks = parseBandcampRss(xml);
        for (const track of tracks) {
          assert.equal(track.source, "bandcamp");
          assert.ok(track.id.startsWith("bandcamp:"));
          assert.equal(track.artist, track.artist.trim());
          assert.equal(track.title, track.title.trim());
        }
      }
    }),
    { numRuns: 100 },
  );
});

test("parseBandcampRss never double-unescapes nested XML entities", async () => {
  const token = fc.stringMatching(/^[A-Za-z0-9]{1,12}$/);
  const nestedEntity = fc.constantFrom(
    ["&amp;lt;", "&lt;"],
    ["&amp;gt;", "&gt;"],
    ["&amp;quot;", "&quot;"],
    ["&amp;amp;", "&amp;"],
    ["&amp;#39;", "&#39;"],
  );

  await fc.assert(
    fc.property(token, token, nestedEntity, token, (prefix, suffix, [encoded, expected], guid) => {
      const xml = `<item><title>${prefix} ${encoded} ${suffix}, &quot;${encoded} ${suffix}&quot;</title><guid>${guid}</guid></item>`;
      const tracks = parseBandcampRss(xml);
      assert.equal(tracks.length, 1);
      assert.equal(tracks[0].artist, `${prefix} ${expected} ${suffix}`);
      assert.equal(tracks[0].title, `${expected} ${suffix}`);
      assert.equal(tracks[0].id, `bandcamp:${guid}`);
    }),
    { numRuns: 100 },
  );
});

test("groupByGenre enforces minTracks, sorts descending, and preserves track counts", async () => {
  const genreArb = fc.stringMatching(/^[A-Za-z ]{0,16}$/);
  const trackArb = fc.record({
    id: fc.stringMatching(/^[A-Za-z0-9:_-]{1,12}$/),
    artist: fc.stringMatching(/^[A-Za-z0-9 ]{1,12}$/),
    title: fc.stringMatching(/^[A-Za-z0-9 ]{1,12}$/),
    source: fc.constant("kexp"),
    genre: fc.option(genreArb, { nil: undefined }),
  });

  await fc.assert(
    fc.property(fc.array(trackArb, { maxLength: 40 }), fc.integer({ min: 1, max: 10 }), (tracks, minTracks) => {
      const groups = groupByGenre(tracks, minTracks);
      const expectedCounts = new Map<string, number>();
      for (const track of tracks) {
        const key = (track.genre || "Unknown").trim() || "Unknown";
        expectedCounts.set(key, (expectedCounts.get(key) ?? 0) + 1);
      }
      const qualifyingTotal = [...expectedCounts.values()]
        .filter((count) => count >= minTracks)
        .reduce((sum, count) => sum + count, 0);

      let actualTotal = 0;
      for (let i = 0; i < groups.length; i += 1) {
        const group = groups[i];
        assert.ok(group.tracks.length >= minTracks);
        assert.equal(group.tracks.length, expectedCounts.get(group.genre));
        assert.ok(group.playlistName.length > 0);
        actualTotal += group.tracks.length;
        if (i > 0) {
          assert.ok(groups[i - 1].tracks.length >= group.tracks.length);
        }
      }
      assert.equal(actualTotal, qualifyingTotal);
    }),
    { numRuns: 100 },
  );
});

test("playlistTitleForGenre always returns a non-empty title", async () => {
  for (const key of ["__proto__", "constructor", "toString"]) {
    assert.equal(playlistTitleForGenre(key), `Favorites · ${key}`);
  }
  await fc.assert(
    fc.property(fc.string(), (genre) => {
      const title = playlistTitleForGenre(genre);
      assert.equal(typeof title, "string");
      assert.ok(title.length > 0);
    }),
    { numRuns: 100 },
  );
});
