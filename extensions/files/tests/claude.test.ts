import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  generate,
  providerLabel,
  resolveProvider,
  rowSchema,
} from "../src/providers";
import { readClaudeResult } from "../src/providers/claude";

test("Claude selection uses its own model and never falls back to a key", async () => {
  const provider = await resolveProvider(
    {
      renameProvider: "claude",
      codexModel: "ignored",
      claudeModel: " sonnet ",
    },
    async (name) => "/bin/" + name,
  );
  assert.deepEqual(provider, {
    kind: "claude",
    binary: "/bin/claude",
    model: "sonnet",
  });
  assert.equal(providerLabel(provider), "Claude Code CLI · sonnet");
  await assert.rejects(
    resolveProvider({ renameProvider: "claude" }, async () => undefined, "key"),
    /claude auth login/,
  );
});

const success = {
  type: "result",
  subtype: "success",
  is_error: false,
  structured_output: { moves: [] },
};

test("Claude only accepts successful structured results", () => {
  for (const invalid of [
    { ...success, subtype: "error_max_turns" },
    { ...success, is_error: true },
    { ...success, structured_output: undefined, result: "unstructured" },
    { ...success, structured_output: [] },
  ])
    assert.throws(() => readClaudeResult(JSON.stringify(invalid)));
});

test("Claude receives the schema as JSON and file data only on stdin", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "raybin-files-claude-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const binary = join(dir, "claude");
  const provider = { kind: "claude" as const, binary, model: "sonnet" };
  const task = {
    name: "organize_files",
    schema: rowSchema("moves", ["file", "destination", "reason"]),
    instructions: "Organize",
    input: "private-file.txt",
  };
  await writeFile(
    binary,
    `#!/bin/sh
set -eu
printf '%s\\n' "$@" > "$0.args"
cat > "$0.input"
printf '%s' '${JSON.stringify(success)}'
`,
    { mode: 0o700 },
  );
  assert.deepEqual(JSON.parse(await generate(provider, task)), { moves: [] });
  const args = (await readFile(binary + ".args", "utf8")).split("\n");
  const value = (flag: string) => args[args.indexOf(flag) + 1];
  for (const flag of [
    "--print",
    "--safe-mode",
    "--no-session-persistence",
    "--strict-mcp-config",
  ])
    assert.ok(args.includes(flag));
  assert.equal(value("--tools"), "");
  assert.equal(value("--disallowedTools"), "mcp__*");
  assert.equal(value("--permission-mode"), "dontAsk");
  assert.equal(value("--model"), "sonnet");
  assert.equal(value("--output-format"), "json");
  assert.deepEqual(JSON.parse(value("--json-schema")), task.schema);
  assert.ok(!args.join(" ").includes(task.input));
  assert.equal(
    await readFile(binary + ".input", "utf8"),
    task.instructions + "\n\n" + task.input,
  );

  await writeFile(binary, "#!/bin/sh\necho private-error >&2\nexit 1\n");
  await assert.rejects(
    generate(provider, task),
    (error) =>
      error instanceof Error &&
      error.message.includes("Claude Code") &&
      !error.message.includes("private"),
  );

  await writeFile(binary, "#!/bin/sh\nexec sleep 10\n");
  await assert.rejects(
    generate(provider, { ...task, signal: AbortSignal.timeout(100) }),
    { name: "TimeoutError" },
  );
});
