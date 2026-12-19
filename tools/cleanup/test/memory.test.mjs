import test from 'node:test';
import assert from 'node:assert/strict';
import { rm, readFile, stat } from 'node:fs/promises';
import { fixture } from './fixtures.mjs';
import { CleanupStore } from '../store.mjs';

test('human corrections persist across scans, preserve duplicate roles, and include optional context', async t => {
  const { directory, folder, store } = await fixture();
  t.after(() => rm(directory, { recursive: true, force: true }));
  await store.scan(folder); await store.pending; await store.analyze();
  const [original, copy, receipt] = store.session.items;
  store.mark([original.id], 'unsure', { note: 'I only keep these studies for active projects.' });
  store.mark([copy.id], 'trash');
  store.mark([receipt.id], 'keep', { source: 'suggestion' });
  assert.equal(store.memory.summary().count, 2, 'bulk-accepted AI output is not human feedback');
  assert.equal(store.memory.summary().corrections, 1);
  const restored = await CleanupStore.open({ ...store.options, directory: store.directory });
  assert.equal(restored.memory.summary().count, 2);
  assert.equal((await stat(restored.memory.path)).mode & 0o777, 0o600);
  let received;
  restored.options.analyzer = async (_session, images, _instructions, { feedback }) => {
    received = feedback;
    return images.map(image => ({ id: image.id, suggestion: 'unsure', reason: 'Project context is missing.', category: 'Reference', observations: ['A coastal color study.'], uncertainty: 'Which project uses this?', preferenceMatch: 'Similar studies need an active project.' }));
  };
  await restored.scan(folder); await restored.pending; await restored.analyze('Keep receipts.');
  const [nextOriginal, nextCopy] = restored.session.items;
  assert.deepEqual(received.find(row => row.decision === 'unsure').matchingImageIds, [nextOriginal.id]);
  assert.deepEqual(received.find(row => row.decision === 'trash').matchingImageIds, [nextCopy.id]);
  assert.equal(received[0].note, 'I only keep these studies for active projects.');
  assert.ok(!JSON.stringify(received).includes(folder));
  const snapshot = await restored.snapshot();
  assert.deepEqual(snapshot.session.items[0].observations, ['A coastal color study.']);
  assert.equal(snapshot.session.items[0].uncertainty, 'Which project uses this?');
  assert.equal(snapshot.session.items[0].decision, null, 'old examples never make a new human decision');
  assert.equal(snapshot.learning.examples[0].key, undefined, 'the browser does not need content hashes');
});

test('revising and resetting choices updates feedback; pausing excludes it; forgetting preserves review choices', async t => {
  const { directory, folder, store } = await fixture();
  t.after(() => rm(directory, { recursive: true, force: true }));
  await store.scan(folder); await store.pending; await store.analyze();
  const image = store.session.items[0];
  store.mark([image.id], 'trash'); store.mark([image.id], 'unsure');
  assert.equal(store.memory.summary().count, 1);
  assert.equal(store.memory.summary().examples[0].decision, 'unsure');
  store.mark([image.id], null);
  assert.equal(store.memory.summary().count, 0);
  store.mark([image.id], 'keep');
  store.learning({ enabled: false });
  assert.deepEqual(store.memory.context([image]), []);
  store.mark([store.session.items[2].id], 'keep');
  assert.equal(store.memory.summary().count, 1, 'paused learning does not record new choices');
  store.learning({ enabled: true });
  assert.equal(store.memory.context([image]).length, 1);
  store.learning({ forget: true });
  assert.equal(store.memory.summary().count, 0);
  assert.equal(image.decision, 'keep');
  assert.equal(JSON.parse(await readFile(store.memory.path, 'utf8')).records.length, 0);
  assert.throws(() => store.mark([image.id], 'trash', { source: 'suggestion' }), /suggestion has changed/);
  assert.throws(() => store.mark([image.id], 'keep', { note: 'x'.repeat(501) }), /500 characters/);
});

test('feedback is bounded and undecorated manual labels only match the same content and role', async t => {
  const { directory, folder, store } = await fixture();
  t.after(() => rm(directory, { recursive: true, force: true }));
  await store.scan(folder); await store.pending;
  const image = store.session.items[0], copy = store.session.items[1];
  store.mark([image.id], 'keep');
  assert.equal(store.memory.context([copy]).length, 0);
  assert.equal(store.memory.context([image]).length, 1);
  for (let index = 0; index < 510; index++) {
    store.memory.remember({ ...image, hash: index.toString(16).padStart(64, '0'), observations: ['A coastal study.'] }, index % 2 ? 'keep' : 'unsure');
  }
  assert.equal(store.memory.summary().count, 500);
  assert.equal(store.memory.context([image]).length, 24);
});
