export const CONFIDENCE_RANK = {
  exact: 4,
  high: 3,
  medium: 2,
  low: 1,
  none: 0,
};

export function meetsConfidence(got, min) {
  return (CONFIDENCE_RANK[got] ?? 0) >= (CONFIDENCE_RANK[min] ?? 0);
}

export function parseConfidence(value) {
  if (["exact", "high", "medium", "low"].includes(value)) return value;
  throw new Error("Confidence must be exact, high, medium, or low.");
}

const GENRE_PLAYLIST_NAMES = new Map([
  ["pop", "Main Character Pop"],
  ["rap/hip hop", "Cipher & Smoke"],
  ["hiphop", "Cipher & Smoke"],
  ["hip hop", "Cipher & Smoke"],
  ["rock", "Full Stack Rock"],
  ["dance", "Floor Never Closes"],
  ["r&b", "Soft Lights R&B"],
  ["alternative", "Left of the Dial"],
  ["electro", "Neon After Hours"],
  ["electronic", "Neon After Hours"],
  ["folk", "Front Porch Folk"],
  ["reggae", "Sunshine Pressure"],
  ["jazz", "After Hours Jazz"],
  ["country", "Two-Lane Country"],
  ["classical", "Quiet Concert Hall"],
  ["metal", "Teeth of Metal"],
  ["blues", "Bottleneck Blues"],
  ["soul", "Pocket Full of Groove"],
  ["funk", "Pocket Full of Groove"],
  ["unknown", "Genre? What Genre?"],
]);

export function playlistTitleForGenre(genre, prefix = "Favorites · ") {
  const trimmed = (genre || "").trim();
  const mapped = GENRE_PLAYLIST_NAMES.get(trimmed.toLowerCase());
  if (mapped) return mapped;
  return `${prefix}${trimmed || "Unknown"}`;
}

export function normalizeText(value) {
  return (value || "")
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function resolveCandidate(input, candidates) {
  if (!candidates?.length) {
    return { input, confidence: "none", reason: "no candidates" };
  }
  if (input.isrc) {
    const byIsrc = candidates.find(
      (c) => c.isrc && c.isrc.toLowerCase() === input.isrc.toLowerCase(),
    );
    if (byIsrc) {
      return { input, ...byIsrc, confidence: "exact", reason: "matched ISRC" };
    }
  }
  const wantTitle = normalizeText(input.title);
  const wantArtist = normalizeText(input.artist);
  for (const c of candidates) {
    const gotTitle = normalizeText(c.title);
    const gotArtist = normalizeText(c.artist);
    if (wantTitle && gotTitle === wantTitle && wantArtist && gotArtist === wantArtist) {
      return { input, ...c, confidence: "high", reason: "exact normalized title and artist" };
    }
  }
  for (const c of candidates) {
    const gotTitle = normalizeText(c.title);
    const gotArtist = normalizeText(c.artist);
    if (
      wantArtist &&
      (gotArtist.includes(wantArtist) || wantArtist.includes(gotArtist)) &&
      wantTitle &&
      (gotTitle.includes(wantTitle) || wantTitle.includes(gotTitle))
    ) {
      return { input, ...c, confidence: "medium", reason: "partial title and artist match" };
    }
  }
  return { input, ...candidates[0], confidence: "low", reason: "top search candidate" };
}

export function groupTracksByGenre(tracks, minTracks = 8, prefix = "Favorites · ") {
  const buckets = new Map();
  for (const track of tracks) {
    const genre = (track.genre || "Unknown").trim() || "Unknown";
    const list = buckets.get(genre) ?? [];
    list.push(track);
    buckets.set(genre, list);
  }
  return [...buckets.entries()]
    .filter(([, list]) => list.length >= minTracks)
    .map(([genre, items]) => ({
      genre,
      playlistName: playlistTitleForGenre(genre, prefix),
      tracks: items,
    }))
    .sort((a, b) => b.tracks.length - a.tracks.length);
}
