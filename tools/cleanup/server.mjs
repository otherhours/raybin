import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { chooseFolder } from './files.mjs';

const publicDirectory = new URL('./public/', import.meta.url);
const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
]);

async function jsonBody(request) {
  if (!request.headers['content-type']?.startsWith('application/json')) throw new Error('Expected a JSON request.');
  const chunks = []; let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 131072) throw new Error('Request is too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export async function startServer(store, { port = 0, idleTimeoutMs = 30 * 60 * 1000, chooser = chooseFolder, initialFolder, demo = false } = {}) {
  const token = randomBytes(32).toString('base64url');
  let host, cookieName, lastSeen = Date.now();
  const valid = value => {
    const buffer = Buffer.from(typeof value === 'string' ? value : '');
    return buffer.length === token.length && timingSafeEqual(buffer, Buffer.from(token));
  };
  const server = createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    const json = (status, value) => { response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); response.end(JSON.stringify(value)); };
    try {
      if (request.headers.host !== host || (request.headers.origin && request.headers.origin !== `http://${host}`)) return json(403, { error: 'This review is only available in its local Raybin window.' });
      const url = new URL(request.url, `http://${host}`);
      if (url.pathname === '/api/launch' && request.method === 'GET' && !request.headers.origin) {
        return json(200, { app: 'raybin-cleanup', url: `http://${host}/#token=${token}`, demo });
      }
      const asset = staticFiles.get(url.pathname);
      if (request.method === 'GET' && asset) {
        response.writeHead(200, { 'Content-Type': asset[1] }); response.end(await readFile(new URL(asset[0], publicDirectory))); return;
      }
      const header = request.headers.authorization?.replace(/^Bearer /, '');
      const cookie = request.headers.cookie?.split(';').map(value => value.trim()).find(value => value.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
      if (!valid(header) && !(request.method === 'GET' && valid(cookie))) return json(401, { error: 'Open Desktop Cleanup from Raybin to reconnect to this review.' });
      lastSeen = Date.now();
      response.setHeader('Set-Cookie', `${cookieName}=${token}; HttpOnly; SameSite=Strict; Path=/`);
      if (request.method === 'GET' && url.pathname === '/api/state') {
        const state = await store.snapshot();
        return json(200, { ...state, defaultFolder: initialFolder || state.defaultFolder, requestedFolder: initialFolder, demo });
      }
      if (request.method === 'GET' && /^\/preview\/[a-f0-9-]+$/.test(url.pathname)) {
        const image = await readFile(store.previewPath(url.pathname.split('/').at(-1)));
        response.writeHead(200, { 'Content-Type': 'image/jpeg' }); response.end(image); return;
      }
      if (request.method !== 'POST') return json(404, { error: 'Not found.' });
      const body = await jsonBody(request);
      if (!['/api/scan', '/api/choose-folder'].includes(url.pathname) && body.sessionId !== store.session?.id) return json(409, { error: 'This review changed. Refresh before making another choice.' });
      switch (url.pathname) {
        case '/api/choose-folder': return json(200, { folder: await chooser() });
        case '/api/scan': await store.scan(body.folder, Boolean(body.recursive)); break;
        case '/api/analyze': store.analyze(body.instructions); break;
        case '/api/decision': store.mark(body.ids, body.decision, { source: body.source, note: body.note }); break;
        case '/api/learning': store.learning({ enabled: body.enabled, forget: body.forget === true }); break;
        case '/api/trash': store.move(body.ids); break;
        case '/api/undo': store.undo(); break;
        case '/api/cancel': store.cancel(); break;
        default: return json(404, { error: 'Not found.' });
      }
      return json(202, { ok: true });
    } catch (error) { if (!response.headersSent) json(400, { error: error.message }); else response.end(); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  host = `127.0.0.1:${server.address().port}`; cookieName = `raybin_cleanup_${server.address().port}`;
  const idle = setInterval(() => {
    if (idleTimeoutMs && !store.busy && Date.now() - lastSeen > idleTimeoutMs) { server.closeAllConnections(); server.close(); }
  }, Math.min(idleTimeoutMs || 30000, 30000));
  idle.unref();
  server.once('close', () => { clearInterval(idle); store.cancel(); });
  return { server, url: `http://${host}/#token=${token}`, token };
}
