import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, rm, symlink, mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fixture } from './fixtures.mjs';
import { CleanupStore } from '../store.mjs';
import { findImages } from '../files.mjs';

test('scan groups exact duplicates, ignores non-images and symlinks, and resumes a review', async t => {
  const { directory, folder, store } = await fixture();
  t.after(() => rm(directory, { recursive: true, force: true }));
  await symlink(join(folder, '01 reference.png'), join(folder, 'symlink.png'));
  await mkdir(join(folder, 'nested'));
  await writeFile(join(folder, 'nested', 'another.png'), 'another');
  assert.equal((await findImages(folder)).paths.length, 3);
  assert.equal((await findImages(folder, { recursive: true })).paths.length, 4);
  await store.scan(folder); await store.pending;
  assert.equal(store.session.items.length, 3);
  const [original, copy] = store.session.items;
  assert.equal(copy.duplicateOf, original.id);
  assert.equal((await stat(join(folder, copy.name))).isFile(), true);
  store.mark([original.id], 'keep');
  const reopened = await CleanupStore.open({ directory: store.directory });
  assert.equal(reopened.session.items[0].decision, 'keep');
  assert.equal((await reopened.snapshot()).session.root, await (await import('node:fs/promises')).realpath(folder));
});

test('AI suggestions never authorize a move; explicit choices, journaling, and undo do', async t => {
  const { directory, folder, store } = await fixture();
  t.after(() => rm(directory, { recursive: true, force: true }));
  await store.scan(folder); await store.pending;
  const original = store.session.items[0], copy = store.session.items[1];
  store.mark([original.id], 'keep');
  await store.analyze('Keep my references.');
  assert.equal(original.suggestion, null, 'manually kept images should not be reclassified');
  assert.equal(copy.suggestion, 'trash');
  assert.equal(copy.decision, null);
  assert.throws(() => store.move([copy.id]), /explicitly marked Trash/);
  assert.throws(() => store.mark(['unknown'], 'trash'), /no longer/);
  store.mark([copy.id], 'trash');
  await store.move([copy.id]);
  assert.ok(copy.trashedPath);
  await assert.rejects(readFile(join(folder, copy.name)), /ENOENT/);
  assert.match(await readFile(join(store.session.directory, 'moves.jsonl'), 'utf8'), /"status":"moved"/);
  assert.equal((await store.snapshot()).session.canUndo, true);
  await store.undo();
  assert.equal(copy.trashedPath, null);
  assert.equal(copy.decision, 'keep');
  assert.equal((await readFile(join(folder, copy.name))).toString(), 'fixture-image-one');
});

test('changed originals cannot be trashed', async t => {
  const { directory, folder, store } = await fixture();
  t.after(() => rm(directory, { recursive: true, force: true }));
  await store.scan(folder); await store.pending;
  const image = store.session.items[0];
  store.mark([image.id], 'trash');
  await writeFile(image.path, 'this is a different file now');
  await store.move([image.id]);
  assert.equal(image.trashedPath, null);
  assert.match(image.error, /changed since the scan/);
  assert.equal((await readFile(image.path)).toString(), 'this is a different file now');
});

test('partial native failures preserve successful move records', async t => {
  const { directory, folder, store } = await fixture({ mover: async (request, result) => {
    await result({ id: request.items[0].id, destination: '/test/Trash/moved-image.jpg' });
    await result({ id: request.items[1].id, error: 'File is busy.' });
  } });
  t.after(() => rm(directory, { recursive: true, force: true }));
  await store.scan(folder); await store.pending;
  const ids = store.session.items.slice(0, 2).map(item => item.id);
  store.mark(ids, 'trash'); await store.move(ids);
  assert.ok(store.session.items[0].trashedPath);
  assert.equal(store.session.items[1].trashedPath, null);
  assert.match(store.session.items[1].error, /busy/);
  const journal = (await readFile(join(store.session.directory, 'moves.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(journal.filter(row => row.status === 'moved').length, 1);
  assert.equal(journal.filter(row => row.status === 'failed').length, 1);
});

test('concurrent scans cannot replace an in-progress review', async t => {
  const { directory, folder, store } = await fixture();
  t.after(() => rm(directory, { recursive: true, force: true }));
  const first = store.scan(folder);
  await assert.rejects(store.scan(folder), /current operation/);
  await first; await store.pending;
  assert.equal(store.session.items.length, 3);
});

test('replacing a scanned parent with a symlink does not move an outside file', async t => {
  const { directory, folder, store } = await fixture();
  t.after(() => rm(directory, { recursive: true, force: true }));
  const nested = join(folder, 'nested'), outside = join(directory, 'outside');
  await mkdir(nested); await writeFile(join(nested, 'image.png'), 'nested-image');
  await store.scan(folder, true); await store.pending;
  const image = store.session.items.find(item => item.name.includes('nested/'));
  await (await import('node:fs/promises')).rename(nested, outside);
  await symlink(outside, nested);
  store.mark([image.id], 'trash'); await store.move([image.id]);
  assert.equal(image.trashedPath, null);
  assert.match(image.error, /folder location changed/);
  assert.equal(await readFile(join(outside, 'image.png'), 'utf8'), 'nested-image');
});

test('undo never overwrites a new file at the original filename', async t => {
  const { directory, folder, store } = await fixture();
  t.after(() => rm(directory, { recursive: true, force: true }));
  await store.scan(folder); await store.pending;
  const image = store.session.items[0];
  store.mark([image.id], 'trash'); await store.move([image.id]);
  await writeFile(image.path, 'new file that must survive');
  await store.undo();
  assert.ok(image.trashedPath);
  assert.match(image.error, /occupied/);
  assert.equal(await readFile(image.path, 'utf8'), 'new file that must survive');
});

test('cancelling AI review preserves completed batches and releases the review', async t => {
  let count = 0, started;
  const secondBatch = new Promise(resolve => { started = resolve; });
  const { directory, folder, store } = await fixture({ analyzer: async (_session, images, _instructions, { signal }) => {
    count++;
    if (count === 2) {
      started();
      return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    }
    return images.map(image => ({ id: image.id, suggestion: 'unsure', reason: 'Requires context.', category: 'Reference' }));
  } });
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (let index = 0; index < 7; index++) await writeFile(join(folder, `extra-${index}.png`), String(index));
  await store.scan(folder); await store.pending;
  const running = store.analyze('Keep references');
  await secondBatch; store.cancel(); await running;
  assert.equal(store.busy, false);
  assert.equal(store.session.items.filter(item => item.suggestion).length, 8);
  assert.match(store.job.error, /Stopped/);
});
