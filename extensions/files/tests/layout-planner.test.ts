import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { isLayoutFile, isLayoutFolder } from "../src/layout-paths";
import { proposeLayout } from "../src/organize";
import { scanFiles } from "../src/rename/walk";

const provider = { kind: "ollama" as const, model: "test" };
const sample = {
  path: "/private/Inbox/receipt.txt",
  relative: "Inbox/receipt.txt",
  name: "receipt.txt",
  ext: ".txt",
  size: 100,
};
const move = {
  file: "f0",
  destination: "Finance/Receipts",
  reason: "Payment record",
};

test("layout inventory includes empty folders, respects recursion and omits unsafe paths", async (t) => {
  const folderPath = mkdtempSync(join(tmpdir(), "raybin-layout-"));
  t.after(() => rmSync(folderPath, { recursive: true, force: true }));
  for (const dir of [
    "Inbox",
    "App.app",
    "node_modules",
    ".private",
    "Library.photoslibrary",
    "bad:name",
  ]) {
    mkdirSync(join(folderPath, dir));
    writeFileSync(join(folderPath, dir, "a.txt"), "private");
  }
  mkdirSync(join(folderPath, "Inbox", "Empty"));
  writeFileSync(join(folderPath, "z.txt"), "private");
  writeFileSync(join(folderPath, "bad\nname"), "");
  symlinkSync("Inbox", join(folderPath, "Alias"));
  symlinkSync("z.txt", join(folderPath, "Link"));
  const options = { folderPath, layout: true, includeHidden: true };
  const top = await scanFiles(options);
  assert.deepEqual(top.folders, ["Inbox"]);
  assert.deepEqual(
    top.files.map((file) => file.relative),
    ["z.txt"],
  );
  const tree = await scanFiles({ ...options, recursive: true, maxFiles: 1 });
  assert.deepEqual(tree.folders, ["Inbox", "Inbox/Empty"]);
  assert.equal(tree.omitted, 1);
  assert.equal(tree.files[0].relative, "Inbox/a.txt");
  assert.equal(tree.files[0].preview, undefined);
  mkdirSync(join(folderPath, "Library.photoslibrary", "Originals"));
  for (const root of [
    "Library.photoslibrary/Originals",
    "node_modules",
    "Alias",
  ])
    await assert.rejects(
      scanFiles({ ...options, folderPath: join(folderPath, root) }),
      /outside packages/,
    );
  for (let i = 0; i < 200; i++) mkdirSync(join(folderPath, "folder" + i));
  await assert.rejects(scanFiles(options), /200 folders/);
});

test("layout request sends relative inventory and resolves duplicate basenames by ID", async () => {
  const files = [
    sample,
    { ...sample, relative: "Old/receipt.txt", preview: "Excerpt" },
  ];
  const folders = ["Inbox", "Old", "Finance", "Empty"];
  const controller = new AbortController();
  const result = await proposeLayout(
    provider,
    files,
    folders,
    "Group by purpose",
    controller.signal,
    async (_, task) => {
      assert.equal(task.signal, controller.signal);
      assert.deepEqual(JSON.parse(task.input), {
        folders,
        instruction: "Group by purpose",
        files: [
          { id: "f0", name: "Inbox/receipt.txt", size: 100 },
          { id: "f1", name: "Old/receipt.txt", size: 100, excerpt: "Excerpt" },
        ],
      });
      assert.deepEqual(task.schema.required, ["moves"]);
      return JSON.stringify({
        moves: [
          { ...move, file: "f1" },
          { ...move, destination: "Inbox" },
        ],
      });
    },
  );
  assert.deepEqual(result, [
    {
      from: "Old/receipt.txt",
      to: "Finance/Receipts/receipt.txt",
      reason: "Payment record",
    },
  ]);
});

test("layout planner refuses malformed, duplicate, unknown and unsafe moves", async () => {
  const invalid = [
    "",
    ".",
    "..",
    "/absolute",
    "C:\\folder",
    "A/../B",
    "A/./B",
    "A//B",
    "A/",
    "A/.hidden",
    "App.APP/Files",
    "A/node_modules",
    "B/Bad:Name",
    "A/\nA",
    "A/\u202eB",
    "A/B/C/D/E/F/G",
    "文".repeat(100),
  ];
  assert.ok(isLayoutFolder("A/B/C/D/E/F"));
  assert.ok(isLayoutFile("Finance/2026/Receipt.pdf"));
  const files = [sample, { ...sample, relative: "b.txt" }];
  for (const raw of [
    "bad json",
    '{"moves":{}}',
    JSON.stringify({ moves: [move, move] }),
    ...[
      ...invalid.map((destination) => ({ ...move, destination })),
      { ...move, destination: null },
      { ...move, file: "f2" },
      { ...move, reason: 1 },
      { ...move, rename: "other.txt" },
    ].map((row) => JSON.stringify({ moves: [row] })),
  ]) {
    await assert.rejects(
      proposeLayout(provider, files, [], "", undefined, async () => raw),
      raw,
    );
  }
});

test("layout planner aborts before submission and bounds request size", async () => {
  const never = async () => assert.fail("Unexpected provider request");
  await assert.rejects(
    proposeLayout(provider, [sample], [], "", AbortSignal.abort(), never),
    /abort/i,
  );
  await assert.rejects(
    proposeLayout(
      provider,
      [{ ...sample, preview: "文".repeat(50_000) }],
      [],
      "",
      undefined,
      never,
    ),
    /128 KiB/,
  );
});
