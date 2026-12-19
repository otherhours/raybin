import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { writeJsonAtomic } from "./config.mjs";

export function buildPkceChallenge() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function buildSpotifyAuthUrl({ clientId, redirectUri, challenge, state }) {
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    redirect_uri: redirectUri,
    code_challenge_method: "S256",
    code_challenge: challenge,
    state,
    scope: "user-library-read playlist-read-private playlist-modify-public playlist-modify-private",
  });
  return `https://accounts.spotify.com/authorize?${params.toString()}`;
}

export async function refreshAccessToken({ clientId, refreshToken, tokensPath }, fetchFn = fetch) {
  let tokenToUse = refreshToken;
  if (!tokenToUse && tokensPath && existsSync(tokensPath)) {
    const saved = JSON.parse(readFileSync(tokensPath, "utf8"));
    tokenToUse = saved.refresh_token || "";
  }
  if (!clientId || !tokenToUse) {
    throw new Error("Missing Spotify credentials. Configure SPOTIFY_CLIENT_ID and SPOTIFY_REFRESH_TOKEN in secrets.env.");
  }
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: tokenToUse,
    client_id: clientId,
  });
  const response = await fetchFn("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`Spotify token refresh failed (${response.status}).`);
  const data = await response.json();
  if (tokensPath && data.refresh_token) {
    writeJsonAtomic(tokensPath, { refresh_token: data.refresh_token, updated_at: new Date().toISOString() }, 0o600);
  }
  return data.access_token;
}

export async function searchSpotifyTracks(accessToken, query, limit = 5, fetchFn = fetch) {
  const params = new URLSearchParams({ q: query, type: "track", limit: String(limit) });
  const response = await fetchFn(`https://api.spotify.com/v1/search?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`Spotify search failed (${response.status}).`);
  const data = await response.json();
  return (data?.tracks?.items ?? []).map((item) => ({
    id: item.id,
    uri: item.uri,
    title: item.name,
    artist: item.artists?.[0]?.name || "",
    isrc: item.external_ids?.isrc || "",
  }));
}

export async function replacePlaylistTracks(accessToken, playlistName, uris, { fetchFn = fetch } = {}) {
  const meResp = await fetchFn("https://api.spotify.com/v1/me", {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15000),
  });
  if (!meResp.ok) throw new Error(`Spotify /me failed (${meResp.status}).`);
  const me = await meResp.json();

  const listResp = await fetchFn("https://api.spotify.com/v1/me/playlists?limit=50", {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15000),
  });
  if (!listResp.ok) throw new Error(`Spotify playlists failed (${listResp.status}).`);
  const listData = await listResp.json();
  let playlist = (listData?.items ?? []).find((p) => p?.name === playlistName);
  if (!playlist) {
    const createResp = await fetchFn(`https://api.spotify.com/v1/users/${encodeURIComponent(me.id)}/playlists`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ name: playlistName, public: false, description: "Managed by Raybin Music" }),
      signal: AbortSignal.timeout(15000),
    });
    if (!createResp.ok) throw new Error(`Spotify playlist create failed (${createResp.status}).`);
    playlist = await createResp.json();
  }
  const putResp = await fetchFn(`https://api.spotify.com/v1/playlists/${encodeURIComponent(playlist.id)}/tracks`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ uris: uris.slice(0, 100) }),
    signal: AbortSignal.timeout(15000),
  });
  if (!putResp.ok) throw new Error(`Spotify playlist update failed (${putResp.status}).`);
  return { playlistId: playlist.id, count: Math.min(uris.length, 100) };
}
