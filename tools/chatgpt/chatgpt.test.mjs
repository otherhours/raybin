import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import test from "node:test";
import { conversationsFromExport, messageText, renderReview, writeReview } from "./chatgpt.mjs";

const execFileAsync = promisify(execFile);

const sample = JSON.stringify([
  {
    id: "conv-1",
    title: "Pack the bag",
    update_time: 1750000000,
    mapping: {
      root: { id: "root", parent: null, children: ["user"] },
      user: {
        id: "user",
        parent: "root",
        children: ["bot"],
        message: { author: { role: "user" }, content: { content_type: "text", parts: ["What do I pack?"] } },
      },
      bot: {
        id: "bot",
        parent: "user",
        children: ["sys"],
        message: { author: { role: "assistant" }, content: { content_type: "text", parts: ["A coat."] } },
      },
      sys: {
        id: "sys",
        parent: "bot",
        children: [],
        message: { author: { role: "system" }, content: { content_type: "text", parts: ["hidden"] } },
      },
    },
  },
  { id: "empty", title: "Nothing", mapping: {} },
]);

test("messageText skips system and empty parts", () => {
  assert.equal(messageText({ author: { role: "system" }, content: { parts: ["no"] } }), "");
  assert.deepEqual(messageText({ author: { role: "user" }, content: { parts: ["hi", { ignore: true }] } }), {
    role: "user",
    text: "hi",
  });
});

test("conversations keep user and assistant order", () => {
  const threads = conversationsFromExport(sample);
  assert.equal(threads.length, 1);
  assert.equal(threads[0].id, "conv-1");
  assert.equal(threads[0].title, "Pack the bag");
  assert.equal(threads[0].updated, "2025-06-15");
  assert.match(threads[0].markdown, /\*\*You\*\*\n\nWhat do I pack\?/);
  assert.match(threads[0].markdown, /\*\*ChatGPT\*\*\n\nA coat\./);
  assert.equal(threads[0].markdown.includes("hidden"), false);
});

test("review page escapes a title that looks like markup", async () => {
  const dir = await mkdtemp(join(tmpdir(), "chatgpt-"));
  const raw = JSON.stringify([
    {
      id: "x",
      title: "</script><script>alert(1)</script>",
      update_time: 1750000000,
      mapping: {
        a: {
          id: "a",
          message: { author: { role: "user" }, content: { parts: ["hi"] } },
          children: [],
        },
      },
    },
  ]);
  const path = join(dir, "conversations.json");
  await writeFile(path, raw);
  const written = await writeReview(path, dir);
  const page = await readFile(written.path, "utf8");
  assert.equal(page.includes("</script><script>alert"), false);
  assert.match(page, /\\u003c\/script\\u003e/);
  assert.match(page, /chatgpt-approved\.json/);
  await rm(dir, { recursive: true, force: true });
});

test("review reads a zip", async () => {
  const dir = await mkdtemp(join(tmpdir(), "chatgpt-zip-"));
  const jsonPath = join(dir, "conversations.json");
  await writeFile(jsonPath, sample);
  const zipPath = join(dir, "export.zip");
  await execFileAsync("python3", ["-c", "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1],'w'); z.write(sys.argv[2], 'conversations.json'); z.close()", zipPath, jsonPath]);
  const written = await writeReview(zipPath, dir);
  assert.equal(written.threads, 1);
  await rm(dir, { recursive: true, force: true });
});

test("renderReview mentions the save path", () => {
  const page = renderReview([{ id: "1", title: "Hi", updated: "2026-10-04", markdown: "x\n" }], "/tmp/chatgpt-approved.json");
  assert.match(page, /\/tmp\/chatgpt-approved\.json/);
});
