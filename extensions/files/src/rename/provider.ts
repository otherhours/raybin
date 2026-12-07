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
  | { kind: "codex"; binary: string }
  | { kind: "openai"; key: string; model: string }
  | { kind: "ollama"; model: string };
type Preferences = {
  renameProvider?: string;
  openaiKey?: string;
  openaiModel?: string;
  renameModel?: string;
};
export class ProviderError extends Error {}

async function signedInCodex() {
  const dirs = [
    join(homedir(), ".local/bin"),
    ...(process.env.PATH || "").split(delimiter),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
  const candidates = new Set([
    ...dirs.filter(isAbsolute).map((dir) => join(dir, "codex")),
    "/Applications/Codex.app/Contents/Resources/codex",
    "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
  ]);
  for (const binary of candidates) {
    try {
      await access(binary, constants.X_OK);
      if (!(await stat(binary)).isFile()) continue;
      await run(binary, ["login", "status"], { timeout: 5000, cwd: tmpdir() });
      return binary;
    } catch {
      /* Check the next installation. */
    }
  }
}

export async function resolveProvider(
  prefs: Preferences,
  lookup = signedInCodex,
  envKey = process.env.OPENAI_API_KEY,
): Promise<Provider> {
  const mode = prefs.renameProvider || "auto";
  if (mode === "ollama")
    return { kind: "ollama", model: prefs.renameModel?.trim() || "llama3.2" };
  if (mode === "auto" || mode === "codex") {
    const binary = await lookup();
    if (binary) return { kind: "codex", binary };
    if (mode === "codex")
      throw new ProviderError(
        "Install Codex CLI and run codex login, then reopen Rename Files.",
      );
  }
  const key = prefs.openaiKey?.trim() || envKey?.trim();
  if (!key || key.startsWith("op://"))
    throw new ProviderError(
      "Sign in with codex login or set an OpenAI API key in Files preferences.",
    );
  return {
    kind: "openai",
    key,
    model: prefs.openaiModel?.trim() || "gpt-4.1-mini",
  };
}

const schema = {
  type: "object",
  additionalProperties: false,
  required: ["renames"],
  properties: {
    renames: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["from", "to", "reason"],
        properties: {
          from: { type: "string" },
          to: { type: "string" },
          reason: { type: "string" },
        },
      },
    },
  },
};

export async function askCodex(binary: string, prompt: string) {
  const dir = await mkdtemp(join(tmpdir(), "raytchet-files-rename-"));
  try {
    const schemaPath = join(dir, "schema.json"),
      resultPath = join(dir, "result.json");
    await writeFile(schemaPath, JSON.stringify(schema), { mode: 0o600 });
    const args = [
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
      "-",
    ];
    const request = run(binary, args, {
      cwd: dir,
      timeout: 120000,
      killSignal: "SIGKILL",
      maxBuffer: 2 * 1024 * 1024,
    });
    request.child.stdin?.on("error", () => {
      /* The process result reports early exit. */
    });
    request.child.stdin?.end(prompt);
    await request;
    return await readFile(resultPath, "utf8");
  } catch {
    throw new ProviderError(
      "Codex could not complete the preview. Check codex login, CLI updates and connectivity, then retry.",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

type OutputItem = { type: string; content?: { type: string; text?: string }[] };
export async function askOpenAI(
  provider: Extract<Provider, { kind: "openai" }>,
  instructions: string,
  input: string,
  fetchFn = fetch,
) {
  const response = await fetchFn("https://api.openai.com/v1/responses", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(120000),
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + provider.key,
    },
    body: JSON.stringify({
      model: provider.model,
      instructions,
      input,
      store: false,
      text: {
        format: {
          type: "json_schema",
          name: "rename_plan",
          strict: true,
          schema,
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
    throw new ProviderError("OpenAI did not return a complete rename plan.");
  return output;
}
