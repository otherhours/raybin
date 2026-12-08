import assert from "node:assert/strict";
import test from "node:test";
import { askOpenAI, resolveProvider, rowSchema } from "../src/providers";
import { proposeRenames } from "../src/rename/propose";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("automatic selection prefers a signed-in CLI over a configured key", async () => {
  assert.deepEqual(
    await resolveProvider({ openaiKey: "fixture" }, async () => "/bin/codex"),
    { kind: "codex", binary: "/bin/codex" },
  );
  assert.deepEqual(
    await resolveProvider(
      { renameProvider: "auto" },
      async () => undefined,
      "fixture",
    ),
    { kind: "openai", model: "gpt-4.1-mini", key: "fixture" },
  );
  await assert.rejects(
    resolveProvider(
      { renameProvider: "codex", openaiKey: "fixture" },
      async () => undefined,
    ),
    /codex login/,
  );
  await assert.rejects(
    resolveProvider({ renameProvider: "auto" }, async () => undefined, ""),
    /OpenAI API key/,
  );
});
test("BYOK posts only the requested relative metadata and reads a structured response", async () => {
  const suggestions = await proposeRenames({
    files: [
      {
        path: "/private/doc.txt",
        name: "doc.txt",
        relative: "doc.txt",
        size: 1,
        ext: ".txt",
      },
    ],
    prompt: "Use readable names",
    model: "",
    host: "",
    provider: { kind: "openai", key: "fixture", model: "example" },
    fetchFn: async (url, init) => {
      assert.equal(url, "https://api.openai.com/v1/responses");
      assert.equal(init?.redirect, "error");
      assert.equal(
        new Headers(init?.headers).get("Authorization"),
        "Bearer fixture",
      );
      const body = JSON.parse(String(init?.body));
      assert.equal(body.store, false);
      assert.equal(body.text.format.strict, true);
      assert.ok(!body.input.includes("/private"));
      return Response.json({
        status: "completed",
        output: [
          {
            type: "message",
            content: [
              {
                type: "output_text",
                text: JSON.stringify({
                  renames: [
                    { from: "doc.txt", to: "Draft.txt", reason: "Readable" },
                  ],
                }),
              },
            ],
          },
        ],
      });
    },
  });
  assert.equal(suggestions[0]?.to, "Draft.txt");
});
test("failed BYOK requests surface the status without echoing provider content or a key", async () => {
  await assert.rejects(
    askOpenAI(
      { kind: "openai", key: "fixture", model: "example" },
      {
        name: "sample",
        instructions: "test",
        input: "input",
        schema: rowSchema("items", ["name"]),
      },
      async () => new Response("private-provider-content", { status: 401 }),
    ),
    (error) =>
      error instanceof Error &&
      error.message.includes("401") &&
      !/private|fixture/.test(error.message),
  );
});
test("Codex CLI adapter passes input on stdin and consumes its schema-bound result", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "raytchet-files-cli-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cli = join(dir, "codex");
  await writeFile(
    cli,
    `#!/bin/sh
set -eu
result=
schema=
while [ "$#" -gt 0 ]; do
  case "$1" in --output-last-message) result=$2; shift;; --output-schema) schema=$2; shift;; esac
  shift
done
test -f "$schema"
input=$(cat)
case "$input" in *doc.txt*) ;; *) exit 1;; esac
printf '%s' '{"renames":[{"from":"doc.txt","to":"Draft.txt","reason":"Clear"}]}' > "$result"
`,
    { mode: 0o700 },
  );
  const suggestions = await proposeRenames({
    files: [
      {
        path: "/example/doc.txt",
        name: "doc.txt",
        relative: "doc.txt",
        size: 10,
        ext: ".txt",
      },
    ],
    prompt: "Rename",
    model: "",
    host: "",
    provider: { kind: "codex", binary: cli },
  });
  assert.equal(suggestions[0]?.to, "Draft.txt");
});
