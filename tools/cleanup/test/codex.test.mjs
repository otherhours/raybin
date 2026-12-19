import test from 'node:test';
import { EventEmitter } from 'node:events';
import assert from 'node:assert/strict';
import { writeFile, rm } from 'node:fs/promises';
import { fixture } from './fixtures.mjs';
import { analyzeBatch, validateSuggestions, runCodex } from '../codex.mjs';

test('Codex receives only batch previews, isolated MCP config, and structured output', async t => {
  const { directory, folder, store } = await fixture();
  t.after(() => rm(directory, { recursive: true, force: true }));
  await store.scan(folder); await store.pending;
  const images = store.session.items;
  let argumentsSeen;
  const runner = async (binary, args, options) => {
    argumentsSeen = args;
    assert.equal(binary, '/fake/codex');
    assert.equal(args[args.indexOf('--sandbox') + 1], 'read-only');
    assert.ok(args.includes('--ignore-user-config'));
    assert.ok(args.includes('shell_tool'));
    assert.match(args.find(arg => arg.startsWith('mcp_servers.')), /required = true/);
    assert.equal(args.filter(arg => arg === '--image').length, images.length);
    assert.ok(!args.some(arg => images.some(image => arg === image.path)));
    assert.match(options.prompt, /Keep receipts/);
    assert.match(options.prompt, /untrusted content/);
    assert.match(options.prompt, /Current explicit preferences take priority/);
    assert.match(options.prompt, /coastal study for my project/);
    assert.match(options.prompt, /observations: 1–4 concrete visible facts/);
    assert.deepEqual(args.slice(-2), ['--', '-']);
    await writeFile(args[args.indexOf('--output-last-message') + 1], JSON.stringify({ images: images.map(image => ({ id: image.id, suggestion: 'unsure', reason: 'Needs personal context.', category: 'Screenshot', observations: ['A color study with a teal sea.'], uncertainty: 'Unknown project relevance.', preferenceMatch: 'You kept a similar coastal study for my project.' })) }));
  };
  const result = await analyzeBatch(store.session, images, 'Keep receipts', { runner, binary: '/fake/codex', feedback: [{ decision: 'keep', note: 'coastal study for my project' }] });
  assert.equal(result.length, images.length);
  assert.ok(argumentsSeen);
  assert.throws(() => validateSuggestions({ images: result.slice(1) }, images), /every image/);
  assert.throws(() => validateSuggestions({ images: [...result, result[0]] }, images), /mismatched/);
  assert.throws(() => validateSuggestions({ images: [{ ...result[0], id: 'invented' }] }, images), /mismatched/);
  assert.throws(() => validateSuggestions({ images: result.map(row => ({ ...row, observations: [] })) }, images), /incomplete/);
  assert.throws(() => validateSuggestions({ images: result.map(row => ({ ...row, uncertainty: null })) }, images), /incomplete/);
  assert.equal(result[0].uncertainty, 'Unknown project relevance.');
});


test('Codex failure never returns raw credential diagnostics for persistence', async () => {
 const spawnImpl=()=>{const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.stdin={on(){},end(){setImmediate(()=>{child.stderr.emit('data',Buffer.from('token=private_auth_fixture arbitrary_secret_fixture'));child.emit('close',7)})}};return child;};
 await assert.rejects(runCodex('/fixture/codex',[],{spawnImpl,prompt:'fixture'}),error=>{assert.match(error.message,/exit 7/);assert.doesNotMatch(error.message,/private_auth_fixture|arbitrary_secret_fixture/);return true});
});

test('desktop ownership reports child group before execution and completion without forwarding child output', async () => {
  const reports = [], optionsSeen = [];
  const spawnImpl = (_binary, _args, options) => {
    optionsSeen.push(options);
    const child = new EventEmitter(); child.pid = 123456;
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.stdin = { on() {}, end() {
      assert.deepEqual(reports, [['spawn', 123456]], 'ownership registration must precede input/execution');
      setImmediate(() => { child.stdout.emit('data', Buffer.from('{"event":"owned-group","pid":1}')); child.emit('close', 0); });
    } };
    return child;
  };
  await runCodex('/fixture/codex', [], { spawnImpl, prompt: 'fixture', reportGroup: (phase, pid) => reports.push([phase, pid]) });
  assert.deepEqual(reports, [['spawn', 123456], ['end', 123456]]);
  assert.equal(optionsSeen[0].detached, process.platform !== 'win32');
  assert.deepEqual(optionsSeen[0].stdio, ['pipe', 'pipe', 'pipe']);
});
