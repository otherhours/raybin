import { antigravityInvocation, readAntigravityResult } from "./antigravity";
import { ollamaChat } from "./ollama";
import { execFile } from "node:child_process";
import { constants } from "node:fs";
import {
  access,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
export type Provider =
  | { kind: "codex" | "antigravity"; binary: string; model?: string }
  | { kind: "openai"; key: string; model: string }
  | { kind: "ollama"; model: string };
type Preferences = {
  codexModel?: string;
  antigravityModel?: string;
  renameProvider?: string;
  openaiKey?: string;
  openaiModel?: string;
  renameModel?: string;
};
export class ProviderError extends Error {}

async function findCLI(name: "codex" | "agy") {
  const dirs = [
    join(homedir(), ".local/bin"),
    ...(process.env.PATH || "").split(delimiter),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
  const candidates = new Set([
    ...dirs.filter(isAbsolute).map((dir) => join(dir, name)),
    ...(name === "codex"
      ? [
          "/Applications/Codex.app/Contents/Resources/codex",
          "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
        ]
      : []),
  ]);
  for (const binary of candidates) {
    try {
      await access(binary, constants.X_OK);
      if (!(await stat(binary)).isFile()) continue;
      if (name === "codex")
        await run(binary, ["login", "status"], {
          timeout: 5000,
          cwd: tmpdir(),
        });
      return binary;
    } catch {
      /* Check the next installation. */
    }
  }
}

export async function resolveProvider(
  prefs: Preferences,
  lookup = findCLI,
  envKey = process.env.OPENAI_API_KEY,
  fetchFn = fetch,
): Promise<Provider> {
  const mode = prefs.renameProvider || "codex";
  if (mode === "ollama") {
    const model = prefs.renameModel?.trim() || "llama3.2";
    let response: Response;
    try {
      response = await fetchFn("http://127.0.0.1:11434/api/show", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(5000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model }),
      });
    } catch {
      throw new ProviderError(
        "Cannot reach local Ollama. Start Ollama and reopen the command.",
      );
    }
    if (response.status === 404)
      throw new ProviderError(
        "Ollama is running. Install " +
          model +
          " or select an installed model.",
      );
    if (!response.ok)
      throw new ProviderError("Ollama could not inspect the selected model.");
    const info = await response.json();
    if (info.remote_model || info.remote_host || /(?:-|:)cloud$/i.test(model))
      throw new ProviderError(
        "Select a locally installed model for Local Ollama.",
      );
    return { kind: "ollama", model };
  }
  if (mode === "auto" || mode === "codex") {
    const binary = await lookup("codex");
    if (binary)
      return {
        kind: "codex",
        binary,
        ...(prefs.codexModel?.trim() && { model: prefs.codexModel.trim() }),
      };
    if (mode === "codex")
      throw new ProviderError(
        "Install Codex CLI and run codex login, then reopen the Files command.",
      );
  }
  if (mode === "antigravity") {
    const binary = await lookup("agy");
    if (!binary)
      throw new ProviderError("Install Antigravity CLI and sign in using agy.");
    return {
      kind: "antigravity",
      binary,
      model: prefs.antigravityModel?.trim() || undefined,
    };
  }
  if (mode !== "auto" && mode !== "openai")
    throw new ProviderError("Choose an LLM provider in Files preferences.");
  const key = prefs.openaiKey?.trim() || envKey?.trim();
  if (!key || key.startsWith("op://"))
    throw new ProviderError("Set an OpenAI API key in Files preferences.");
  return {
    kind: "openai",
    key,
    model: prefs.openaiModel?.trim() || "gpt-4.1-mini",
  };
}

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
  const dir = await mkdtemp(join(tmpdir(), "raytchet-files-rename-"));
  try {
    const schemaPath = join(dir, "schema.json"),
      resultPath = join(dir, "result.json");
    await writeFile(schemaPath, JSON.stringify(task.schema), { mode: 0o600 });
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
            ...(provider.model ? ["--model", provider.model] : []),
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
            ...(provider.model ? ["--model", provider.model] : []),
          ];
    const invocation =
      provider.kind === "antigravity"
        ? antigravityInvocation(provider.binary, args)
        : { executable: provider.binary, args };
    const request = run(invocation.executable, invocation.args, {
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
      provider.kind === "codex"
        ? content
        : JSON.stringify({ event: "user", message: { content } }) + "\n",
    );
    const { stdout } = await request;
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
