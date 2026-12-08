import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  defaultSettings,
  preview,
  executeSaved,
  reviseRow,
  loadRecord,
} from "../src/rename/plans.mjs";
import { readAntigravityResult } from "../src/providers/antigravity";
import { generate, resolveProvider, rowSchema } from "../src/providers";
import { summarize } from "../src/summaries";

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "raytchet-files-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const folder = join(root, "inbox"),
    state = join(root, "plans");
  mkdirSync(folder);
  mkdirSync(state);
  mkdirSync(join(folder, "Receipts"));
  for (const name of ["a.txt", "b.txt", "c.txt"])
    writeFileSync(join(folder, name), name);
  return { folder, state };
}
test("Finder scope, manual edit, skip, stale revision, apply and undo", async (t) => {
  const { folder, state } = fixture(t);
  const record = await preview(folder, state, {
    settings: defaultSettings,
    selected: ["a.txt", "b.txt"],
    propose: async ({ files }) => {
      assert.deepEqual(
        files.map((f) => f.relative),
        ["a.txt", "b.txt"],
      );
      return [
        { from: "a.txt", to: "b.txt" },
        { from: "b.txt", to: "next.txt" },
      ];
    },
  });
  const skipped = reviseRow(state, record.id, 0, "b.txt", { included: false });
  assert.equal(skipped.eligible, 0);
  const edited = reviseRow(state, record.id, 1, "a.txt", {
    name: "custom.txt",
  });
  assert.equal(edited.eligible, 1);
  assert.throws(() => executeSaved("apply", record.id, state, 0), /edited/);
  executeSaved("apply", record.id, state, 2);
  assert.equal(readFileSync(join(folder, "custom.txt"), "utf8"), "a.txt");
  assert.equal(readFileSync(join(folder, "b.txt"), "utf8"), "b.txt");
  executeSaved("undo", record.id, state);
  assert.equal(readFileSync(join(folder, "a.txt"), "utf8"), "a.txt");
});
test("move destinations stay constrained, undo checks collisions and directory replacement", async (t) => {
  const { folder, state } = fixture(t);
  const args = {
    kind: "move",
    destinations: ["Receipts"],
    settings: defaultSettings,
    propose: async () => [{ from: "a.txt", to: "Receipts/a.txt" }],
  };
  await assert.rejects(
    preview(folder, state, {
      ...args,
      propose: async () => [{ from: "a.txt", to: "Elsewhere/a.txt" }],
    }),
    /unsupported/,
  );
  const r = await preview(folder, state, args);
  const dest = join(folder, "Receipts");
  renameSync(dest, dest + "2");
  symlinkSync(dest + "2", dest);
  assert.throws(() => executeSaved("apply", r.id, state), /symlink/);
  rmSync(dest);
  renameSync(dest + "2", dest);
  executeSaved("apply", r.id, state);
  writeFileSync(join(folder, "a.txt"), "new");
  assert.throws(() => executeSaved("undo", r.id, state), /occupied/);
  assert.equal(readFileSync(join(folder, "a.txt"), "utf8"), "new");
  rmSync(join(folder, "a.txt"));
  executeSaved("undo", r.id, state);
  assert.equal(readFileSync(join(folder, "a.txt"), "utf8"), "a.txt");
});
test("interrupted move is recoverable between filesystem change and journal completion", async (t) => {
  const { folder, state } = fixture(t);
  const r = await preview(folder, state, {
    kind: "move",
    destinations: ["Receipts"],
    propose: async () => [{ from: "a.txt", to: "Receipts/a.txt" }],
  });
  Object.assign(r, {
    state: "applying",
    beforePositions: r.positions,
    activeLog: r.id + ".apply.fixture.json",
  });
  writeFileSync(join(state, r.id + ".json"), JSON.stringify(r));
  writeFileSync(
    join(state, r.activeLog),
    JSON.stringify({
      renames: [],
      pending: { from: "Receipts/a.txt", to: "a.txt" },
    }),
  );
  renameSync(join(folder, "a.txt"), join(folder, "Receipts/a.txt"));
  assert.equal(loadRecord(state, r.id).canUndo, true);
  executeSaved("undo", r.id, state);
  assert.equal(readFileSync(join(folder, "a.txt"), "utf8"), "a.txt");
});
test("old version 1 records still apply and undo offline", async (t) => {
  const { folder, state } = fixture(t);
  const r = await preview(folder, state, {
    propose: async () => [{ from: "a.txt", to: "old.txt" }],
  });
  r.version = 1;
  delete r.revision;
  delete r.kind;
  delete r.destinationIds;
  writeFileSync(join(state, r.id + ".json"), JSON.stringify(r));
  executeSaved("apply", r.id, state);
  executeSaved("undo", r.id, state);
  assert.equal(readFileSync(join(folder, "a.txt"), "utf8"), "a.txt");
});
test("summaries correlate IDs, skip unreadable content, limit input, and support cancellation", async (t) => {
  const { folder } = fixture(t);
  const paths = ["a.txt", "unknown.bin", "c.txt"].map((n) => join(folder, n));
  writeFileSync(paths[0], "x".repeat(11000));
  writeFileSync(paths[1], "binary");
  const provider = { kind: "ollama" as const, model: "test" };
  const controller = new AbortController();
  const rows = await summarize(
    paths,
    provider,
    "",
    controller.signal,
    async (_, task) => {
      assert.ok(!task.input.includes(folder));
      assert.equal(JSON.parse(task.input)[0].text.length, 8192);
      return JSON.stringify({
        summaries: [
          { id: "2", summary: "C" },
          { id: "0", summary: "A" },
        ],
      });
    },
  );
  assert.deepEqual(
    rows.map((r) => r.text || r.issue),
    ["A", "Unsupported file type", "C"],
  );
  controller.abort();
  await assert.rejects(
    summarize(paths, provider, "", controller.signal),
    /abort/i,
  );
});
test("Antigravity requires a completed structured result and honors its own model selection", async () => {
  assert.equal(
    JSON.parse(
      readAntigravityResult(
        '{"event":"init"}\n{"event":"result","result":{"status":"SUCCESS","structured_output":{"items":[]}}}',
      ),
    ).items.length,
    0,
  );
  assert.throws(() =>
    readAntigravityResult('{"event":"result","result":{"status":"ERROR"}}'),
  );
  assert.deepEqual(
    await resolveProvider(
      { renameProvider: "antigravity", antigravityModel: "custom" },
      async (name) => "/bin/" + name,
    ),
    { kind: "antigravity", binary: "/bin/agy", model: "custom" },
  );
  await assert.rejects(
    resolveProvider({}, async () => undefined, "key"),
    /codex login/,
  );
});
test("Ollama posts the task schema and identifies unavailable local models", async () => {
  const provider = { kind: "ollama" as const, model: "local" };
  const task = {
    name: "test",
    schema: rowSchema("items", ["name"]),
    instructions: "test",
    input: "sample",
  };
  const raw = await generate(provider, task, async (url, init) => {
    assert.equal(url, "http://127.0.0.1:11434/api/chat");
    assert.deepEqual(JSON.parse(String(init?.body)).format, task.schema);
    return Response.json({ message: { content: '{"items":[]}' } });
  });
  assert.deepEqual(JSON.parse(raw), { items: [] });
  await assert.rejects(
    resolveProvider(
      { renameProvider: "ollama" },
      undefined,
      undefined,
      async () => new Response(null, { status: 404 }),
    ),
    /Install/,
  );
});
