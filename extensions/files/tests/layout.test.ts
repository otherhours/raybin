import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  defaultSettings,
  executeSaved,
  loadRecord,
  preview,
  reviseRow,
} from "../src/rename/plans.mjs";
import type { RenameProposal } from "../src/rename/types";

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "raybin-layout-")));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const folder = join(root, "Downloads");
  const state = join(root, "plans");
  const path = (name: string) => join(folder, name);
  mkdirSync(path("Inbox"), { recursive: true });
  mkdirSync(state);
  writeFileSync(path("Inbox/bill.pdf"), "bill");
  writeFileSync(path("draft.txt"), "draft");
  const options = {
    kind: "move" as const,
    suggestLayout: true,
    settings: { ...defaultSettings, recursive: true },
  };
  const plan = (rows: RenameProposal[]) =>
    preview(folder, state, { ...options, propose: async () => rows });
  return { state, folder, path, options, plan };
}

const receipt = { from: "Inbox/bill.pdf", to: "Finance/Receipts/bill.pdf" };
const draft = { from: "draft.txt", to: "Notes/draft.txt" };

test("layout preview, edit and skip are read-only until the reviewed revision is applied", async (t) => {
  const { path, state, plan } = fixture(t);
  const r = await plan([receipt, draft]);
  assert.deepEqual(r.layout?.create, ["Finance", "Finance/Receipts", "Notes"]);
  assert.equal(existsSync(path("Finance")), false);
  reviseRow(state, r.id, 0, draft.from, { included: false });
  const edited = reviseRow(state, r.id, 1, receipt.from, {
    destination: "Work/Bills",
  });
  assert.deepEqual(edited.layout?.create, ["Work", "Work/Bills"]);
  assert.equal(edited.eligible, 1);
  assert.equal(existsSync(path("Work")), false);
  assert.throws(() => executeSaved("apply", r.id, state, 0), /edited/);
  const applied = executeSaved("apply", r.id, state, 2);
  assert.equal(applied.applied, 1);
  assert.equal(readFileSync(path("Work/Bills/bill.pdf"), "utf8"), "bill");
  assert.deepEqual(readdirSync(path("")).sort(), [
    "Inbox",
    "Work",
    "draft.txt",
  ]);
  assert.equal(loadRecord(state, r.id).canUndo, true);
  executeSaved("undo", r.id, state);
  assert.equal(readFileSync(path(receipt.from), "utf8"), "bill");
  assert.deepEqual(readdirSync(path("")).sort(), ["Inbox", "draft.txt"]);
});

test("a real planner request through a stub CLI uses the reviewed scope and saved moves run offline", async (t) => {
  const { folder, state, path, options } = fixture(t);
  const cli = join(state, "fixture-cli");
  writeFileSync(
    cli,
    `#!/bin/sh
set -eu
while [ "$1" != "--output-last-message" ]; do shift; done
input=$(cat)
case "$input" in *'"folders":["Inbox"]'*) ;; *) exit 1;; esac
case "$input" in *'"excerpt"'*|*'raybin-layout-'*) exit 2;; esac
printf '%s' '{"moves":[{"file":"f0","destination":"Inbox/Work","reason":"Project note"}]}' > "$2"
`,
    { mode: 0o700 },
  );
  const args = {
    ...options,
    provider: { kind: "codex" as const, binary: cli },
    expectedFiles: ["draft.txt", "Inbox/bill.pdf"],
    expectedFolders: ["Inbox"],
  };
  await assert.rejects(
    preview(folder, state, { ...args, expectedFolders: [] }),
    /list changed/,
  );
  const r = await preview(folder, state, args);
  assert.deepEqual(r.layout?.create, ["Inbox/Work"]);
  rmSync(cli);
  executeSaved("apply", r.id, state);
  writeFileSync(path("Inbox/Work/keep.txt"), "new");
  executeSaved("undo", r.id, state);
  assert.equal(readFileSync(path("Inbox/Work/keep.txt"), "utf8"), "new");
  assert.equal(readFileSync(path(draft.from), "utf8"), "draft");
});

test("conflicts can be resolved without changing any files or creating unused folders", async (t) => {
  const { plan, state, path } = fixture(t);
  writeFileSync(path("bill.pdf"), "other");
  const r = await plan([receipt, { from: "bill.pdf", to: receipt.to }]);
  assert.equal(r.eligible, 1);
  assert.equal(r.items[1].status, "conflict");
  const fixed = reviseRow(state, r.id, 0, "bill.pdf", {
    destination: "Inbox/Notes",
  });
  assert.equal(fixed.eligible, 2);
  executeSaved("apply", r.id, state, 1);
  assert.equal(readFileSync(path(receipt.to), "utf8"), "bill");
  assert.equal(readFileSync(path("Inbox/Notes/bill.pdf"), "utf8"), "other");
  executeSaved("undo", r.id, state);
  assert.equal(readFileSync(path("bill.pdf"), "utf8"), "other");
  assert.deepEqual(readdirSync(path("Inbox")), ["bill.pdf"]);
});

test("layout rejects renames, unsafe parents, aliases and file/folder conflicts", async (t) => {
  const { plan, state, path } = fixture(t);
  symlinkSync(state, path("Linked"));
  for (const to of [
    "Folder/new.txt",
    "../draft.txt",
    "A/../B/draft.txt",
    "Linked/Sub/draft.txt",
    "App.app/draft.txt",
    ".hidden/draft.txt",
  ])
    await assert.rejects(plan([{ ...draft, to }]));
  await assert.rejects(
    plan([draft, { ...receipt, to: "notes/bill.pdf" }]),
    /conflicts/,
  );
  await assert.rejects(
    plan([draft, { ...receipt, to: draft.to + "/bill.pdf" }]),
    /conflicts/,
  );
  const r = await plan([draft]);
  for (const destination of ["../../Out", "X/../Y", "/Out", ".git", "Linked/X"])
    assert.throws(() => reviseRow(state, r.id, 0, draft.from, { destination }));
  assert.equal(loadRecord(state, r.id).revision, 0);
  assert.equal(existsSync(path("Notes")), false);
});

test("late links, new directories and replaced parents stop the whole batch before creation", async (t) => {
  const { plan, state, path } = fixture(t);
  const r = await plan([draft, receipt]);
  symlinkSync(state, path("Finance"));
  assert.throws(() => executeSaved("apply", r.id, state), /linked/);
  rmSync(path("Finance"));
  mkdirSync(path("Finance"));
  assert.throws(() => executeSaved("apply", r.id, state), /changed/);
  const r2 = await plan([draft, receipt]);
  renameSync(path("Finance"), path("Old"));
  mkdirSync(path("Finance"));
  assert.throws(() => executeSaved("apply", r2.id, state), /changed/);
  assert.equal(existsSync(path("Notes")), false);
  assert.equal(existsSync(join(state, "Receipts")), false);
  assert.equal(readFileSync(path(draft.from), "utf8"), "draft");
});

test("stale files prevent apply, and interrupted layout moves recover with directory identities", async (t) => {
  const { plan, state, path } = fixture(t);
  const old = await plan([receipt]);
  writeFileSync(path(receipt.from), "new bill");
  assert.throws(() => executeSaved("apply", old.id, state), /edited/);
  assert.equal(existsSync(path("Finance")), false);
  const r = await plan([receipt]);
  const applied = executeSaved("apply", r.id, state);
  // Simulate a crash between the file move and completion of its journal entry.
  const activeLog = r.id + ".apply.simulated.json";
  writeFileSync(
    join(state, activeLog),
    JSON.stringify({
      renames: [],
      pending: { from: receipt.to, to: receipt.from },
    }),
  );
  writeFileSync(
    join(state, r.id + ".json"),
    JSON.stringify({
      ...applied,
      state: "applying",
      activeLog,
    }),
  );
  assert.equal(loadRecord(state, r.id).recovered, true);
  writeFileSync(path(receipt.from), "new file");
  assert.throws(() => executeSaved("undo", r.id, state), /occupied/);
  rmSync(path(receipt.from));
  executeSaved("undo", r.id, state);
  assert.equal(readFileSync(path(receipt.from), "utf8"), "new bill");
  assert.equal(existsSync(path("Finance")), false);
});

test("layout checks destination identities during analysis and across skip/include", async (t) => {
  const { plan, state, path, folder, options } = fixture(t);
  const row = { ...draft, to: "Inbox/draft.txt" };
  const replace = (old: string) => {
    renameSync(path("Inbox"), path(old));
    mkdirSync(path("Inbox"));
  };
  await assert.rejects(
    preview(folder, state, {
      ...options,
      propose: async () => {
        replace("One");
        return [row];
      },
    }),
    /reviewed folder changed/,
  );
  const record = await plan([row]);
  reviseRow(state, record.id, 0, draft.from, { included: false });
  replace("Two");
  assert.throws(
    () => reviseRow(state, record.id, 1, draft.from, { included: true }),
    /reviewed folder changed/,
  );
  assert.equal(readFileSync(path("draft.txt"), "utf8"), "draft");
});

test("layout rejects case-ambiguous sources before trying to resolve a swap", async (t) => {
  const { plan, path } = fixture(t);
  mkdirSync(path("Y"));
  mkdirSync(path("X"));
  const pairs = ["X/a", "X/A", "Y/A", "Y/a"];
  for (const from of pairs) writeFileSync(path(from), from);
  if (readdirSync(path("X")).length < 2)
    return t.skip("Case-insensitive filesystem");
  await assert.rejects(
    plan(
      pairs.map((from) => ({
        from,
        to: (from.startsWith("X") ? "Y" : "X") + from.slice(1),
      })),
    ),
    /Invalid layout/,
  );
});

test("interrupted batches undo only completed moves, even if an untouched file changes", async (t) => {
  const { plan, path, state } = fixture(t);
  const r = await plan([receipt, draft]);
  const applied = executeSaved("apply", r.id, state);
  // Restore one source and its original position in a simulated partial journal.
  renameSync(path(draft.to), path(draft.from));
  writeFileSync(path(draft.from), "updated draft");
  const activeLog = r.id + ".apply.simulated.json";
  writeFileSync(
    join(state, activeLog),
    JSON.stringify({
      renames: [{ from: receipt.to, to: receipt.from }],
    }),
  );
  writeFileSync(
    join(state, r.id + ".json"),
    JSON.stringify({
      ...applied,
      state: "applying",
      activeLog,
    }),
  );
  assert.equal(loadRecord(state, r.id).applied, 1);
  executeSaved("undo", r.id, state);
  assert.equal(readFileSync(path(receipt.from), "utf8"), "bill");
  assert.equal(readFileSync(path(draft.from), "utf8"), "updated draft");
  assert.equal(existsSync(path("Finance")), false);
  assert.equal(existsSync(path("Notes")), false);
});
