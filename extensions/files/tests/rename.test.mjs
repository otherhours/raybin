import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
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
  preview,
  validateSettings,
} from "../src/rename/plans.mjs";
import { listFiles } from "../src/rename/walk.ts";

function fixture(t, files) {
  const root = mkdtempSync(join(tmpdir(), "raytchet-files-rename-test-"));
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
  const { renameSync } = await import("node:fs");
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
