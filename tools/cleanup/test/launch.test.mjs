import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBackground } from '../launch.mjs';
import { parseArgs } from '../cleanup.mjs';

test('background launcher acknowledges readiness and browser opening before exit', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'raybin-cleanup-launch-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let opened;
  const service = await launchBackground({ port: 0, env: { ...process.env, RAYBIN_CLEANUP_HOME: directory } }, { opener: async url => { opened = url; } });
  t.after(() => { try { process.kill(service.pid, 'SIGTERM'); } catch {} });
  assert.equal(opened, service.url);
  const url = new URL(service.url), token = new URLSearchParams(url.hash.slice(1)).get('token');
  assert.ok(token);
  const response = await fetch(`${url.origin}/api/state`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(response.status, 200);
  const reused = await launchBackground({ port: Number(url.port), folder: '/tmp/another folder', noOpen: true });
  assert.equal(new URL(reused.url).origin, url.origin);
  assert.equal(new URLSearchParams(new URL(reused.url).hash.slice(1)).get('folder'), '/tmp/another folder');
});

test('CLI validates its inputs', () => {
  assert.equal(parseArgs(['--background', '--no-open', '/tmp/my folder']).folder, '/tmp/my folder');
  assert.throws(() => parseArgs(['--folder']), /Pass a folder/);
  assert.throws(() => parseArgs(['--port', 'invalid']), /port/);
  assert.throws(() => parseArgs(['--serve', '--background']), /one launch mode/);
});
