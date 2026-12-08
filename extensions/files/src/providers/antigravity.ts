import { homedir } from "node:os";
import { join } from "node:path";

// agy's per-session permissions govern model tools. Its personal hooks, plugins
// and MCP definitions are loaded separately from those permissions on macOS.
export function antigravityInvocation(binary: string, args: string[]) {
  const config = join(homedir(), ".gemini", "config");
  const profile =
    '(version 1)(allow default)(deny file-read* (literal (param "HOOKS")) (literal (param "MCP")) (subpath (param "PLUGINS")))';
  return {
    executable: "/usr/bin/sandbox-exec",
    args: [
      "-D",
      "HOOKS=" + join(config, "hooks.json"),
      "-D",
      "MCP=" + join(config, "mcp_config.json"),
      "-D",
      "PLUGINS=" + join(config, "plugins"),
      "-p",
      profile,
      binary,
      ...args,
    ],
  };
}
export function readAntigravityResult(stdout: string) {
  for (const line of stdout.trim().split("\n").reverse()) {
    const event = JSON.parse(line);
    if (event.event !== "result") continue;
    if (event.result?.status === "SUCCESS" && event.result.structured_output)
      return JSON.stringify(event.result.structured_output);
    break;
  }
  throw new Error("Antigravity returned an incomplete result.");
}
