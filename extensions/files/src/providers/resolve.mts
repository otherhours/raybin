import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
export type Provider =
  | { kind: "codex" | "claude" | "antigravity"; binary: string; model?: string }
  | { kind: "openai"; key: string; model: string }
  | { kind: "ollama"; model: string };
type Preferences = {
  codexModel?: string;
  claudeModel?: string;
  antigravityModel?: string;
  renameProvider?: string;
  openaiKey?: string;
  openaiModel?: string;
  renameModel?: string;
};
export class ProviderError extends Error {}

async function findCLI(name: "codex" | "claude" | "agy") {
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
      if (name !== "agy")
        await run(binary, [name === "codex" ? "login" : "auth", "status"], {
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
  if (mode === "claude") {
    const binary = await lookup("claude");
    if (!binary)
      throw new ProviderError(
        "Install or update Claude Code and run claude auth login, then reopen the Files command.",
      );
    return {
      kind: "claude",
      binary,
      model: prefs.claudeModel?.trim() || undefined,
    };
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
