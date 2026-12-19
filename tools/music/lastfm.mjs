const LASTFM_ENDPOINT = "https://ws.audioscrobbler.com/2.0/";

async function callLastfm(params, fetchFn = fetch) {
  const query = new URLSearchParams({ ...params, format: "json" });
  const response = await fetchFn(`${LASTFM_ENDPOINT}?${query.toString()}`, {
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    throw new Error(`Last.fm request failed (${response.status}).`);
  }
  return response.json();
}

export async function fetchLastfmRecent(apiKey, user, limit = 50, fetchFn = fetch) {
  const data = await callLastfm(
    { method: "user.getrecenttracks", user, api_key: apiKey, limit: String(limit) },
    fetchFn,
  );
  const rows = data?.recenttracks?.track ?? [];
  return rows
    .map((t) => ({
      title: t?.name || "",
      artist: t?.artist?.["#text"] || "",
      source: "lastfm-recent",
    }))
    .filter((t) => t.title && t.artist);
}

export async function fetchLastfmTop(apiKey, user, limit = 50, fetchFn = fetch) {
  const data = await callLastfm(
    { method: "user.gettoptracks", user, api_key: apiKey, limit: String(limit) },
    fetchFn,
  );
  const rows = data?.toptracks?.track ?? [];
  return rows
    .map((t) => ({
      title: t?.name || "",
      artist: t?.artist?.name || "",
      source: "lastfm-top",
    }))
    .filter((t) => t.title && t.artist);
}

export async function fetchLastfmRecommendations(
  apiKey,
  seeds,
  { seedCount = 5, limit = 25, fetchFn = fetch } = {},
) {
  const seen = new Set();
  const out = [];
  for (const seed of seeds.slice(0, seedCount)) {
    if (out.length >= limit) break;
    let data;
    try {
      data = await callLastfm(
        {
          method: "track.getsimilar",
          artist: seed.artist,
          track: seed.title,
          api_key: apiKey,
          limit: "10",
        },
        fetchFn,
      );
    } catch {
      continue;
    }
    const rows = data?.similartracks?.track ?? [];
    for (const t of rows) {
      const artist = t?.artist?.name || "";
      const title = t?.name || "";
      if (!artist || !title) continue;
      const key = `${artist.toLowerCase()}|${title.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ artist, title, source: "lastfm-similar" });
      if (out.length >= limit) break;
    }
  }
  return out;
}
