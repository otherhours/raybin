// Safe mode keeps normal CLI sign-in while excluding personal hooks, plugins,
// instructions, memory, and MCP servers. Organization policies may still apply.
export function claudeArgs(schema: object, model?: string) {
  return [
    "--print",
    "--safe-mode",
    "--no-session-persistence",
    "--tools",
    "",
    "--strict-mcp-config",
    "--disallowedTools",
    "mcp__*",
    "--permission-mode",
    "dontAsk",
    "--output-format",
    "json",
    "--json-schema",
    JSON.stringify(schema),
    ...(model ? ["--model", model] : []),
  ];
}

export function readClaudeResult(stdout: string) {
  const result = JSON.parse(stdout);
  if (
    result?.type !== "result" ||
    result.subtype !== "success" ||
    result.is_error !== false ||
    !result.structured_output ||
    typeof result.structured_output !== "object" ||
    Array.isArray(result.structured_output)
  )
    throw new Error("Claude Code returned an incomplete result.");
  return JSON.stringify(result.structured_output);
}
