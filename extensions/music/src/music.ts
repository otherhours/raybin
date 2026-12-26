import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

export interface DiscoveryTrack {
  id: string;
  artist: string;
  title: string;
  source: string;
}

export interface HiddenTrack {
  id: string;
  artist: string;
  title: string;
  hiddenAt: string;
}

export interface FlowGroup {
  genre: string;
  playlistName: string;
  tracks: DiscoveryTrack[];
}

const GENRE_PLAYLIST_NAMES = new Map<string, string>([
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

export function playlistTitleForGenre(
  genre: string,
  prefix = "Favorites · ",
): string {
  const trimmed = (genre || "").trim();
  return (
    GENRE_PLAYLIST_NAMES.get(trimmed.toLowerCase()) ||
    `${prefix}${trimmed || "Unknown"}`
  );
}

export function groupByGenre(
  tracks: Array<DiscoveryTrack & { genre?: string }>,
  minTracks = 8,
  prefix = "Favorites · ",
): FlowGroup[] {
  const buckets = new Map<string, DiscoveryTrack[]>();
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

const XML_ENTITIES = new Map<string, string>([
  ["&amp;", "&"],
  ["&lt;", "<"],
  ["&gt;", ">"],
  ["&quot;", '"'],
  ["&#39;", "'"],
  ["&#8217;", "’"],
  ["&#8220;", "“"],
  ["&#8221;", "”"],
]);

function decodeXml(text: string): string {
  return text.replace(
    /&(?:amp|lt|gt|quot|#39|#8217|#8220|#8221);/g,
    (entity) => XML_ENTITIES.get(entity) ?? entity,
  );
}

export function parseKexpPlays(data: {
  results?: Array<{ id?: number; song?: string; artist?: string }>;
}): DiscoveryTrack[] {
  return (data.results ?? [])
    .filter((r) => Boolean(r.song && r.artist))
    .map((r) => ({
      id: `kexp:${r.id ?? `${r.artist}-${r.song}`}`,
      artist: r.artist!,
      title: r.song!,
      source: "kexp",
    }));
}

export function parseBandcampRss(xml: string): DiscoveryTrack[] {
  const out: DiscoveryTrack[] = [];
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRe.exec(xml)) !== null) {
    const block = match[1];
    const titleMatch =
      /<title[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i.exec(block);
    const raw = titleMatch ? decodeXml(titleMatch[1].trim()) : "";
    const quoted = /^\s*(.+?),\s*[“”"'](.+?)[“”"']\s*$/s.exec(raw);
    const dashed =
      !raw.toLowerCase().includes("album of the day") &&
      /^\s*(.+?)\s+[—–-]\s+(.+?)\s*$/s.exec(raw);
    const parsed = quoted
      ? { artist: quoted[1].trim(), title: quoted[2].trim() }
      : dashed && !dashed[1].includes("Best")
        ? { artist: dashed[1].trim(), title: dashed[2].trim() }
        : null;
    if (!parsed) continue;
    const guidMatch = /<guid[^>]*>([\s\S]*?)<\/guid>/i.exec(block);
    out.push({
      id: `bandcamp:${guidMatch ? guidMatch[1].trim() : `${parsed.artist}-${parsed.title}`}`,
      artist: parsed.artist,
      title: parsed.title,
      source: "bandcamp",
    });
  }
  return out;
}

export async function fetchDiscoveryTracks(
  sources: string[],
  ntsEpisodes: string[] = [],
): Promise<DiscoveryTrack[]> {
  const out: DiscoveryTrack[] = [];
  for (const source of sources) {
    if (source === "kexp") {
      const resp = await fetch("https://api.kexp.org/v2/plays/?format=json&limit=30", {
        signal: AbortSignal.timeout(15000),
      });
      if (!resp.ok) throw new Error(`KEXP request failed (${resp.status}).`);
      out.push(...parseKexpPlays((await resp.json()) as { results?: Array<{ id?: number; song?: string; artist?: string }> }));
    } else if (source === "bandcamp") {
      const resp = await fetch("https://daily.bandcamp.com/feed", {
        signal: AbortSignal.timeout(15000),
      });
      if (!resp.ok) throw new Error(`Bandcamp feed failed (${resp.status}).`);
      out.push(...parseBandcampRss(await resp.text()).slice(0, 20));
    } else if (source === "nts") {
      for (const ep of ntsEpisodes) {
        const [show, alias] = ep.replace(/^\/+|\/+$/g, "").split("/");
        if (!show || !alias) continue;
        const resp = await fetch(
          `https://www.nts.live/api/v2/shows/${show}/episodes/${alias}`,
          { signal: AbortSignal.timeout(15000) },
        );
        if (!resp.ok) continue;
        const data = (await resp.json()) as {
          embeds?: {
            tracklist?: {
              results?: Array<{ uid?: string; artist?: string; title?: string }>;
            };
          };
        };
        for (const r of data.embeds?.tracklist?.results ?? []) {
          if (r.artist && r.title) {
            out.push({
              id: `nts:${r.uid ?? `${r.artist}-${r.title}`}`,
              artist: r.artist,
              title: r.title,
              source: "nts",
            });
          }
        }
      }
    }
  }
  return out;
}

export function readHiddenTracks(hiddenPath: string): HiddenTrack[] {
  if (!existsSync(hiddenPath)) return [];
  try {
    const parsed = JSON.parse(readFileSync(hiddenPath, "utf8"));
    return Array.isArray(parsed) ? (parsed as HiddenTrack[]) : [];
  } catch {
    return [];
  }
}

function saveHiddenTracks(hiddenPath: string, tracks: HiddenTrack[]): void {
  mkdirSync(dirname(hiddenPath), { recursive: true, mode: 0o700 });
  const tmp = `${hiddenPath}.tmp`;
  writeFileSync(tmp, JSON.stringify(tracks, null, 2), { mode: 0o600 });
  renameSync(tmp, hiddenPath);
  try {
    chmodSync(hiddenPath, 0o600);
  } catch {
    /* ignore */
  }
}

export function hideTrack(hiddenPath: string, track: DiscoveryTrack): HiddenTrack[] {
  const list = readHiddenTracks(hiddenPath);
  if (!list.some((item) => item.id === track.id)) {
    list.push({
      id: track.id,
      artist: track.artist,
      title: track.title,
      hiddenAt: new Date().toISOString(),
    });
    saveHiddenTracks(hiddenPath, list);
  }
  return list;
}

export function unhideTrack(hiddenPath: string, id: string): HiddenTrack[] {
  const list = readHiddenTracks(hiddenPath).filter((item) => item.id !== id);
  saveHiddenTracks(hiddenPath, list);
  return list;
}
