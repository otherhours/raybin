export const SOURCE_PLAYLIST_NAMES = {
  kexp: "From KEXP",
  nts: "From NTS",
  bandcamp: "From Bandcamp Daily",
};

const XML_ENTITIES = new Map([
  ["&amp;", "&"],
  ["&lt;", "<"],
  ["&gt;", ">"],
  ["&quot;", '"'],
  ["&#39;", "'"],
  ["&#8217;", "’"],
  ["&#8220;", "“"],
  ["&#8221;", "”"],
]);

function decodeXmlEntities(text) {
  return text.replace(
    /&(?:amp|lt|gt|quot|#39|#8217|#8220|#8221);/g,
    (entity) => XML_ENTITIES.get(entity) ?? entity,
  );
}

export function parseKexpPlays(data) {
  const results = data?.results ?? [];
  return results
    .filter((r) => r?.song && r?.artist)
    .map((r) => ({
      sourceId: String(r.id ?? ""),
      title: r.song,
      artist: r.artist,
      album: r.album || "",
      isrc: r.isrc || "",
      source: "kexp",
    }));
}

export function parseNtsEpisode(data) {
  const results = data?.embeds?.tracklist?.results ?? data?.results ?? [];
  return results
    .filter((r) => r?.artist && r?.title)
    .map((r) => ({
      sourceId: String(r.uid ?? ""),
      artist: r.artist,
      title: r.title,
      isrc: r.isrc_id || "",
      source: "nts",
    }));
}

export function parseBandcampTitle(rawTitle) {
  const title = decodeXmlEntities((rawTitle || "").trim());
  if (!title) return null;
  const quoted = /^\s*(.+?),\s*[“”"'](.+?)[“”"']\s*$/s.exec(title);
  if (quoted) return { artist: quoted[1].trim(), title: quoted[2].trim() };
  if (title.toLowerCase().includes("album of the day")) return null;
  const dashed = /^\s*(.+?)\s+[—–-]\s+(.+?)\s*$/s.exec(title);
  if (dashed && !dashed[1].includes("Best")) {
    return { artist: dashed[1].trim(), title: dashed[2].trim() };
  }
  return null;
}

export function parseBandcampRss(xml) {
  const items = [];
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match;
  while ((match = itemRe.exec(xml)) !== null) {
    const block = match[1];
    const titleMatch = /<title[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i.exec(block);
    const parsed = titleMatch ? parseBandcampTitle(titleMatch[1]) : null;
    if (!parsed) continue;
    const guidMatch = /<guid[^>]*>([\s\S]*?)<\/guid>/i.exec(block);
    items.push({
      sourceId: guidMatch ? guidMatch[1].trim() : "",
      artist: parsed.artist,
      title: parsed.title,
      source: "bandcamp",
    });
  }
  return items;
}

async function getText(url, fetchFn = fetch) {
  const response = await fetchFn(url, {
    headers: { "User-Agent": "raybin-music/0.1" },
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.text();
}

export async function fetchDiscoverySource(sourceId, config, fetchFn = fetch) {
  if (sourceId === "kexp") {
    const body = await getText("https://api.kexp.org/v2/plays/?format=json&limit=50", fetchFn);
    return parseKexpPlays(JSON.parse(body));
  }
  if (sourceId === "bandcamp") {
    const xml = await getText("https://daily.bandcamp.com/feed", fetchFn);
    return parseBandcampRss(xml).slice(0, 25);
  }
  if (sourceId === "nts") {
    const episodes = config.ntsEpisodes ?? [];
    const tracks = [];
    for (const ep of episodes) {
      const [show, alias] = String(ep).replace(/^\/+|\/+$/g, "").split("/");
      if (!show || !alias) throw new Error(`NTS episode "${ep}" must be show-alias/episode-alias.`);
      const body = await getText(`https://www.nts.live/api/v2/shows/${show}/episodes/${alias}`, fetchFn);
      tracks.push(...parseNtsEpisode(JSON.parse(body)));
    }
    return tracks;
  }
  throw new Error(`Unsupported discovery source: ${sourceId}`);
}
