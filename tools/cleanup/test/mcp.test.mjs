import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('MCP exposes only read-only batch metadata and actual image bytes', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'raybin-image-mcp-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'aabb.jpg'), Buffer.from('jpeg-fixture'));
  await symlink('/etc/hosts', join(dir, 'ccdd.jpg'));
  await writeFile(join(dir, 'manifest.json'), JSON.stringify({ images: [
    { id: 'one', name: 'Screenshot.png', preview: 'aabb.jpg' },
    { id: 'escape', name: 'Symlink.jpg', preview: 'ccdd.jpg' },
  ] }));
  const transport = new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('../mcp.mjs', import.meta.url)), join(dir, 'manifest.json')], stderr: 'pipe' });
  const client = new Client({ name: 'raybin-test', version: '1.0.0' });
  t.after(() => client.close());
  await client.connect(transport);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name), ['list_images', 'preview_image']);
  assert.ok(tools.every(tool => tool.annotations.readOnlyHint && !tool.annotations.destructiveHint));
  const listing = await client.callTool({ name: 'list_images', arguments: {} });
  assert.equal(JSON.parse(listing.content[0].text)[0].preview, undefined);
  const image = await client.callTool({ name: 'preview_image', arguments: { id: 'one' } });
  assert.equal(image.content[0].mimeType, 'image/jpeg');
  assert.equal(Buffer.from(image.content[0].data, 'base64').toString(), 'jpeg-fixture');
  await assert.rejects(client.callTool({ name: 'preview_image', arguments: { id: '../../etc/hosts' } }), /not in this review/);
  await assert.rejects(client.callTool({ name: 'preview_image', arguments: { id: 'escape' } }), /outside/);
});
