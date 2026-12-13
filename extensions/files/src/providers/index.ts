import { antigravityInvocation, readAntigravityResult } from "./antigravity";
import { claudeArgs, readClaudeResult } from "./claude";
import { ollamaChat } from "./ollama";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { ProviderError, type Provider } from "./resolve.mjs";

export { ProviderError, resolveProvider, type Provider } from "./resolve.mjs";

const run = promisify(execFile);

export function rowSchema(name: string, fields: string[]) {
  return {
    type: "object",
    additionalProperties: false,
    required: [name],
    properties: {
      [name]: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: fields,
          properties: Object.fromEntries(
            fields.map((field) => [field, { type: "string" }]),
          ),
        },
      },
    },
  };
}
export interface Task {
  name: string;
  schema: ReturnType<typeof rowSchema>;
  instructions: string;
  input: string;
  signal?: AbortSignal;
}

export function providerLabel(provider: Provider) {
  const names = {
    codex: "Codex CLI",
    claude: "Claude Code CLI",
    antigravity: "Antigravity CLI",
    ollama: "Local Ollama",
    openai: "OpenAI API",
  };
  return names[provider.kind] + " · " + (provider.model || "CLI default");
}

async function askCLI(
  provider: Extract<Provider, { binary: string }>,
  task: Task,
) {
  const dir = await mkdtemp(join(tmpdir(), "raybin-files-rename-"));
  const resultPath = join(dir, "result.json");

  async function invocation() {
    if (provider.kind === "claude")
      return {
        executable: provider.binary,
        args: claudeArgs(task.schema, provider.model),
      };

    const schemaPath = join(dir, "schema.json");
    await writeFile(schemaPath, JSON.stringify(task.schema), { mode: 0o600 });
    const model = provider.model ? ["--model", provider.model] : [];
    const args =
      provider.kind === "codex"
        ? [
            "exec",
            "--ignore-user-config",
            "--skip-git-repo-check",
            "--ephemeral",
            "--sandbox",
            "read-only",
            "--disable",
            "shell_tool",
            "--disable",
            "multi_agent",
            "--disable",
            "plugins",
            "--disable",
            "hooks",
            "-c",
            'web_search="disabled"',
            "-c",
            'approval_policy="never"',
            "--output-schema",
            schemaPath,
            "--output-last-message",
            resultPath,
            ...model,
            "-",
          ]
        : [
            "--input-format",
            "stream-json",
            "--mode",
            "plan",
            "--sandbox",
            "--disable-slash-commands",
            "--settings",
            JSON.stringify({
              permissions: {
                deny: [
                  "read_file(*)",
                  "write_file(*)",
                  "read_url(*)",
                  "execute_url(*)",
                  "command(*)",
                  "mcp(*)",
                  "unsandboxed(*)",
                ],
              },
              toolPermission: "strict",
            }),
            "--output-format",
            "stream-json",
            "--json-schema",
            schemaPath,
            "--print-timeout",
            "110s",
            ...model,
          ];
    return provider.kind === "antigravity"
      ? antigravityInvocation(provider.binary, args)
      : { executable: provider.binary, args };
  }

  try {
    const { executable, args } = await invocation();
    const request = run(executable, args, {
      signal: task.signal,
      cwd: dir,
      timeout: 120000,
      killSignal: "SIGKILL",
      maxBuffer: 2 * 1024 * 1024,
    });
    request.child.stdin?.on("error", () => {
      /* The process result reports early exit. */
    });
    const content = task.instructions + "\n\n" + task.input;
    request.child.stdin?.end(
      provider.kind === "antigravity"
        ? JSON.stringify({ event: "user", message: { content } }) + "\n"
        : content,
    );
    const { stdout } = await request;
    if (provider.kind === "claude") return readClaudeResult(stdout);
    if (provider.kind === "antigravity") return readAntigravityResult(stdout);
    return await readFile(resultPath, "utf8");
  } catch {
    task.signal?.throwIfAborted();
    throw new ProviderError(
      providerLabel(provider) +
        " could not finish. Check CLI sign-in, model, version, and connectivity.",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

type OutputItem = { type: string; content?: { type: string; text?: string }[] };
export async function askOpenAI(
  provider: Extract<Provider, { kind: "openai" }>,
  task: Task,
  fetchFn = fetch,
) {
  const response = await fetchFn("https://api.openai.com/v1/responses", {
    method: "POST",
    redirect: "error",
    signal: deadline(task.signal),
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + provider.key,
    },
    body: JSON.stringify({
      model: provider.model,
      instructions: task.instructions,
      input: task.input,
      store: false,
      text: {
        format: {
          type: "json_schema",
          name: task.name,
          strict: true,
          schema: task.schema,
        },
      },
    }),
  });
  if (!response.ok)
    throw new ProviderError(
      `OpenAI returned HTTP ${response.status}. Check your API key, model access and billing.`,
    );
  const data: { status?: string; output?: OutputItem[] } =
    await response.json();
  const output = data.output
    ?.filter((item) => item.type === "message")
    .flatMap((item) => item.content || [])
    .filter((c) => c.type === "output_text")
    .map((c) => c.text)
    .join("");
  if (data.status !== "completed" || !output)
    throw new ProviderError("OpenAI did not return a complete result.");
  return output;
}

export function deadline(signal?: AbortSignal, ms = 120000) {
  const timeout = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([timeout, signal]) : timeout;
}

export async function generate(
  provider: Provider,
  task: Task,
  fetchFn = fetch,
  host = "http://127.0.0.1:11434",
) {
  task.signal?.throwIfAborted();
  if (provider.kind === "openai") return askOpenAI(provider, task, fetchFn);
  if (provider.kind === "ollama") {
    const result = await ollamaChat({
      host,
      model: provider.model,
      fetchFn,
      signal: task.signal,
      format: task.schema,
      messages: [
        { role: "system", content: task.instructions },
        { role: "user", content: task.input },
      ],
    }).catch((error) => {
      task.signal?.throwIfAborted();
      throw new ProviderError(error.message);
    });
    return result.content;
  }
  return askCLI(provider, task);
}
