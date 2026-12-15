import test from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  defaultSettings,
  executeSaved,
  loadHistory,
  withLock,
  preview,
  validateSettings,
} from "../src/rename/plans.mjs";
import { buildPlan, orderOkItems } from "../src/rename/apply.ts";
import { listFiles } from "../src/rename/walk.ts";

function fixture(t, files) {
  const root = mkdtempSync(join(tmpdir(), "raybin-files-rename-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const folder = join(root, "files");
  const state = join(root, "config", "rename");
  mkdirSync(folder);
  mkdirSync(state, { recursive: true });
  for (const [name, text] of Object.entries(files))
    writeFileSync(join(folder, name), text);
  return { folder, state };
}

test("preview asks once, preserves local short text previews, and apply uses saved proposals", async (t) => {
  const { folder, state } = fixture(t, {
    "draft.txt": "A short local preview",
  });
  let calls = 0;
  const record = await preview(folder, state, {
    settings: defaultSettings,
    propose: async ({ files }) => {
      calls++;
      assert.equal(files[0].preview, "A short local preview");
      return [{ from: "draft.txt", to: "Reviewed.txt", reason: "Clear title" }];
    },
  });
  assert.equal(calls, 1);
  assert.equal(
    readFileSync(join(folder, "draft.txt"), "utf8"),
    "A short local preview",
  );
  assert.equal(statSync(join(state, `${record.id}.json`)).mode & 0o777, 0o600);
  const applied = executeSaved("apply", record.id, state);
  assert.equal(applied.applied, 1);
  assert.equal(calls, 1);
  assert.equal(
    readFileSync(join(folder, "Reviewed.txt"), "utf8"),
    "A short local preview",
  );
  assert.throws(() => executeSaved("apply", record.id, state));
  const undone = executeSaved("undo", record.id, state);
  assert.equal(undone.state, "undone");
  assert.equal(undone.canUndo, false);
  assert.equal(
    readFileSync(join(folder, "draft.txt"), "utf8"),
    "A short local preview",
  );
});

test("apply rejects edited sources and newly occupied targets without changing names", async (t) => {
  const { folder, state } = fixture(t, { "draft.txt": "original" });
  const record = await preview(folder, state, {
    settings: defaultSettings,
    propose: async () => [{ from: "draft.txt", to: "Reviewed.txt" }],
  });
  writeFileSync(join(folder, "Reviewed.txt"), "do not overwrite");
  assert.throws(
    () => executeSaved("apply", record.id, state),
    /occupied|source changed/,
  );
  assert.equal(readFileSync(join(folder, "draft.txt"), "utf8"), "original");
  assert.equal(
    readFileSync(join(folder, "Reviewed.txt"), "utf8"),
    "do not overwrite",
  );
  rmSync(join(folder, "Reviewed.txt"));
  writeFileSync(join(folder, "draft.txt"), "changed after preview");
  assert.throws(
    () => executeSaved("apply", record.id, state),
    /edited or replaced/,
  );
  assert.deepEqual(readdirSync(folder), ["draft.txt"]);
});

test("undo refuses edits made after applying", async (t) => {
  const { folder, state } = fixture(t, { "before.txt": "original" });
  const record = await preview(folder, state, {
    settings: defaultSettings,
    propose: async () => [{ from: "before.txt", to: "after.txt" }],
  });
  executeSaved("apply", record.id, state);
  writeFileSync(join(folder, "after.txt"), "user edits");
  assert.throws(
    () => executeSaved("undo", record.id, state),
    /edited or replaced/,
  );
  assert.equal(readFileSync(join(folder, "after.txt"), "utf8"), "user edits");
});

test("saved chains, cycles, and case-only moves retain the existing primitive behavior", async (t) => {
  for (const scenario of [
    {
      files: { "a.txt": "A", "b.txt": "B" },
      proposals: [
        { from: "a.txt", to: "b.txt" },
        { from: "b.txt", to: "c.txt" },
      ],
    },
    {
      files: { "a.txt": "A", "b.txt": "B" },
      proposals: [
        { from: "a.txt", to: "b.txt" },
        { from: "b.txt", to: "a.txt" },
      ],
    },
    {
      files: { "photo.jpg": "photo" },
      proposals: [{ from: "photo.jpg", to: "Photo.jpg" }],
    },
  ]) {
    const { folder, state } = fixture(t, scenario.files);
    const record = await preview(folder, state, {
      settings: defaultSettings,
      propose: async () => scenario.proposals,
    });
    const applied = executeSaved("apply", record.id, state);
    assert.equal(applied.applied, Object.keys(scenario.files).length);
    executeSaved("undo", record.id, state);
    assert.deepEqual(
      readdirSync(folder).sort(),
      Object.keys(scenario.files).sort(),
    );
    for (const [name, text] of Object.entries(scenario.files))
      assert.equal(readFileSync(join(folder, name), "utf8"), text);
  }
});

test("interrupted cycle journal recovers its actual temporary filename before undo", async (t) => {
  const { folder, state } = fixture(t, { "a.txt": "A", "b.txt": "B" });
  const record = await preview(folder, state, {
    settings: defaultSettings,
    propose: async () => [
      { from: "a.txt", to: "b.txt" },
      { from: "b.txt", to: "a.txt" },
    ],
  });
  const temporary = ".__rename_tmp__fixture__a.txt";
  renameSync(join(folder, "a.txt"), join(folder, temporary));
  record.beforePositions = { ...record.positions };
  record.activeLog = `${record.id}.apply.fixture.json`;
  record.state = "applying";
  record.canApply = false;
  writeFileSync(
    join(state, record.activeLog),
    JSON.stringify({ renames: [{ from: temporary, to: "a.txt" }] }),
  );
  writeFileSync(join(state, `${record.id}.json`), JSON.stringify(record));
  const undone = executeSaved("undo", record.id, state);
  assert.equal(undone.state, "undone");
  assert.equal(readFileSync(join(folder, "a.txt"), "utf8"), "A");
  assert.equal(readFileSync(join(folder, "b.txt"), "utf8"), "B");
});

test("local model errors stay generic and operation parameters are fixed", async (t) => {
  const { folder, state } = fixture(t, { "a.txt": "private local content" });
  await assert.rejects(
    preview(folder, state, {
      settings: defaultSettings,
      propose: async () => {
        throw new Error("Model echoed private local content");
      },
    }),
    (error) => !error.message.includes("private local content"),
  );
  assert.throws(() => validateSettings({ host: "https://remote.example.com" }));
  assert.throws(() => validateSettings({ maxFiles: 10000 }));
});

test("files changed while Ollama is preparing proposals cannot become the accepted baseline", async (t) => {
  const { folder, state } = fixture(t, { "before.txt": "original" });
  await assert.rejects(
    preview(folder, state, {
      settings: defaultSettings,
      propose: async () => {
        writeFileSync(
          join(folder, "before.txt"),
          "edited during the model request",
        );
        return [{ from: "before.txt", to: "after.txt" }];
      },
    }),
    /changed while the model/,
  );
  assert.deepEqual(readdirSync(folder), ["before.txt"]);
  assert.deepEqual(readdirSync(state), []);
});

test("a dangling symlink at the proposed destination is preserved", async (t) => {
  const { folder, state } = fixture(t, { "original.txt": "original" });
  const { symlinkSync, readlinkSync } = await import("node:fs");
  const record = await preview(folder, state, {
    settings: defaultSettings,
    propose: async () => [{ from: "original.txt", to: "next.txt" }],
  });
  symlinkSync("missing.txt", join(folder, "next.txt"));
  assert.throws(() => executeSaved("apply", record.id, state), /occupied/);
  assert.equal(readlinkSync(join(folder, "next.txt")), "missing.txt");
});

test("Codex previews omit excerpts by default and applying a saved plan doesn't consult the provider", async (t) => {
  const { folder, state } = fixture(t, { "before.txt": "private excerpt" });
  let calls = 0;
  const provider = { kind: "codex", binary: "/example/codex" };
  const record = await preview(folder, state, {
    settings: defaultSettings,
    provider,
    propose: async ({ files }) => {
      calls++;
      assert.equal(files[0].preview, undefined);
      return [{ from: "before.txt", to: "after.txt" }];
    },
  });
  executeSaved("apply", record.id, state);
  executeSaved("undo", record.id, state);
  assert.equal(calls, 1);
  assert.equal(record.provider, "codex");
  await preview(folder, state, {
    settings: defaultSettings,
    provider,
    includeExcerpts: true,
    propose: async ({ files }) => {
      assert.equal(files[0].preview, "private excerpt");
      return [];
    },
  });
});

test("file discovery respects recursion, hidden entries, exclusions, symlinks and the sorted limit", async (t) => {
  const { folder } = fixture(t, { "z.txt": "", ".hidden": "", "Thumbs.db": "" });
  for (const directory of ["sub", ".private", "sub/node_modules", "sub/.git"]) {
    mkdirSync(join(folder, directory));
    writeFileSync(join(folder, directory, "entry.txt"), "");
  }
  symlinkSync(join(folder, "sub"), join(folder, "linked-dir"));
  symlinkSync(join(folder, "z.txt"), join(folder, "linked-file"));
  const names = async (options) =>
    (await listFiles({ folderPath: folder, ...options })).map((entry) => entry.relative);

  assert.deepEqual(await names({}), ["z.txt"]);
  assert.deepEqual(await names({ recursive: true, maxFiles: 1 }), ["sub/entry.txt"]);
  assert.deepEqual(await names({ recursive: true, includeHidden: true }), [
    ".hidden", ".private/entry.txt", "sub/entry.txt", "z.txt",
  ]);
});

test("a damaged sibling does not block History, legacy plans or Undo", async (t) => {
  const { folder, state } = fixture(t, { "draft.txt": "original" });
  const plan = await preview(folder, state, {
    propose: async () => [{ from: "draft.txt", to: "ready.txt" }],
  });
  const applied = executeSaved("apply", plan.id, state);
  applied.version = 1;
  delete applied.kind;
  writeFileSync(join(state, plan.id + ".json"), JSON.stringify(applied));

  const bad = [randomUUID(), randomUUID(), randomUUID()];
  const interrupted = join(state, bad[0] + ".json");
  writeFileSync(interrupted, '{"kind":"move",');
  writeFileSync(join(state, bad[1] + ".json"), " ".repeat(2 * 1024 * 1024 + 1));
  writeFileSync(
    join(state, bad[2] + ".json"),
    JSON.stringify({ ...applied, id: bad[2], updatedAt: null }),
  );
  const history = await loadHistory(state, "rename");
  assert.deepEqual(history.records.map((p) => p.id), [plan.id]);
  assert.deepEqual(history.unavailable.sort(), bad.slice().sort());
  assert.equal(readFileSync(interrupted, "utf8"), '{"kind":"move",');
  assert.deepEqual((await loadHistory(state, "move")).records, []);
  assert.equal(executeSaved("undo", plan.id, state).state, "undone");
  assert.equal(readFileSync(join(folder, "draft.txt"), "utf8"), "original");
});

test("missing and truncated journals stay recoverable until restored", async (t) => {
  const { folder, state } = fixture(t, { "a.txt": "original" });
  const record = await preview(folder, state, {
    propose: async () => [{ from: "a.txt", to: "b.txt" }],
  });
  record.beforePositions = { ...record.positions };
  record.activeLog = record.id + ".apply.fixture.json";
  record.state = "applying";
  record.canApply = false;
  const path = join(state, record.id + ".json");
  const journal = join(state, record.activeLog);
  const interrupted = JSON.stringify(record);
  writeFileSync(path, interrupted);
  renameSync(join(folder, "a.txt"), join(folder, "b.txt"));
  for (const truncated of [false, true]) {
    if (truncated) writeFileSync(journal, "{");
    assert.deepEqual(await loadHistory(state, "rename"), {
      records: [],
      unavailable: [record.id],
    });
    assert.equal(readFileSync(path, "utf8"), interrupted);
    assert.equal(readFileSync(join(folder, "b.txt"), "utf8"), "original");
  }

  writeFileSync(
    journal,
    JSON.stringify({ renames: [], pending: { from: "b.txt", to: "a.txt" } }),
  );
  const retried = await loadHistory(state, "rename");
  assert.deepEqual(retried.unavailable, []);
  assert.equal(retried.records[0].recovered, true);
  assert.equal(retried.records[0].canUndo, true);
  assert.equal(executeSaved("undo", record.id, state).state, "undone");
  assert.equal(readFileSync(join(folder, "a.txt"), "utf8"), "original");
});

test("a busy History rejects asynchronously and preserves the owner's lock", async (t) => {
  const { state } = fixture(t, {});
  const lock = join(state, ".operation-lock");
  await withLock(state, async () => {
    const original = readFileSync(lock, "utf8");
    const pending = loadHistory(state, "rename");
    await assert.rejects(pending, /already running/);
    assert.equal(readFileSync(lock, "utf8"), original);
    await assert.rejects(withLock(state, () => assert.fail("ran twice")), /already running/);
  });
  await assert.rejects(
    withLock(state, () => { throw new Error("fixture failure"); }),
    /fixture failure/,
  );
  assert.deepEqual(await loadHistory(state, "rename"), { records: [], unavailable: [] });
});

test("cancelling a pending preview lets History retry without persisting a plan", async (t) => {
  const { folder, state } = fixture(t, { "draft.txt": "original" });
  const controller = new AbortController();
  let started;
  const ready = new Promise((resolve) => { started = resolve; });
  const pending = withLock(state, () => preview(folder, state, {
    signal: controller.signal,
    includeExcerpts: false,
    propose: ({ signal }) => new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      started();
    }),
  }));
  await ready;
  try {
    await assert.rejects(loadHistory(state, "rename"), /already running/);
  } finally {
    controller.abort();
    await assert.rejects(pending, { name: "AbortError" });
  }
  assert.deepEqual(await loadHistory(state, "rename"), { records: [], unavailable: [] });
  assert.deepEqual(readdirSync(state), []);
  assert.equal(readFileSync(join(folder, "draft.txt"), "utf8"), "original");
});

test("long cycles and independent moves apply and undo without touching occupied temporary names", async (t) => {
  for (const length of [190, 200]) {
    const a = "a".repeat(length - 4) + ".txt";
    const b = "b".repeat(length - 4) + ".txt";
    const occupied = `.__rename_tmp__${process.pid}_0`;
    const { folder, state } = fixture(t, {
      [a]: "A",
      [b]: "B",
      "note.txt": "Note",
      [occupied]: "Keep",
    });
    const dangling = `.__rename_tmp__${process.pid}_1`;
    symlinkSync("missing", join(folder, dangling));
    const original = readdirSync(folder).sort();
    const saved = await preview(folder, state, {
      propose: async () => [
        { from: a, to: b },
        { from: b, to: a },
        { from: "note.txt", to: "ready.txt" },
      ],
    });
    assert.equal(saved.eligible, 3);
    const applied = executeSaved("apply", saved.id, state);
    assert.equal(applied.applied, 3);
    assert.equal(readFileSync(join(folder, a), "utf8"), "B");
    assert.equal(readFileSync(join(folder, b), "utf8"), "A");
    assert.equal(readFileSync(join(folder, "ready.txt"), "utf8"), "Note");
    assert.equal(executeSaved("undo", saved.id, state).state, "undone");
    assert.deepEqual(readdirSync(folder).sort(), original);
    assert.equal(readFileSync(join(folder, a), "utf8"), "A");
    assert.equal(readFileSync(join(folder, b), "utf8"), "B");
    assert.equal(readFileSync(join(folder, "note.txt"), "utf8"), "Note");
    assert.equal(readFileSync(join(folder, occupied), "utf8"), "Keep");
  }
});

test("a pending temporary hop for a 200-character name is recoverable after interruption", async (t) => {
  const a = "a".repeat(196) + ".txt";
  const b = "b".repeat(196) + ".txt";
  const { folder, state } = fixture(t, { [a]: "A", [b]: "B" });
  const record = await preview(folder, state, {
    propose: async () => [{ from: a, to: b }, { from: b, to: a }],
  });
  const [hop] = orderOkItems(buildPlan(folder, record.approved, false).items);
  assert.equal(hop.fromName, a);
  assert.ok(hop.toName.length <= 200);
  record.beforePositions = { ...record.positions };
  record.activeLog = record.id + ".apply.fixture.json";
  record.state = "applying";
  record.canApply = false;
  writeFileSync(join(state, record.id + ".json"), JSON.stringify(record));
  writeFileSync(
    join(state, record.activeLog),
    JSON.stringify({ renames: [], pending: { from: hop.toName, to: a } }),
  );
  renameSync(hop.fromPath, hop.toPath);
  const history = await loadHistory(state, "rename");
  assert.deepEqual(history.unavailable, []);
  assert.equal(history.records[0].positions[a], hop.toName);
  assert.equal(history.records[0].canUndo, true);
  assert.equal(executeSaved("undo", record.id, state).state, "undone");
  assert.deepEqual(readdirSync(folder).sort(), [a, b]);
  assert.equal(readFileSync(join(folder, a), "utf8"), "A");
  assert.equal(readFileSync(join(folder, b), "utf8"), "B");
});

test("temporary hops reserve unrelated destinations and each other", async (t) => {
  const { folder } = fixture(t, { a: "A", b: "B", c: "C", d: "D", e: "E" });
  const target = `.__rename_tmp__${process.pid}_0`;
  const rows = [
    { from: "a", to: "b" }, { from: "b", to: "a" },
    { from: "c", to: "d" }, { from: "d", to: "c" },
    { from: "e", to: target },
  ];
  const steps = orderOkItems(buildPlan(folder, rows, false).items);
  const hops = steps.filter((item) => item.message === "cycle break");
  assert.equal(hops.length, 2);
  assert.equal(new Set(hops.map((item) => item.toName)).size, 2);
  assert.ok(hops.every((item) => item.toName !== target));
});
