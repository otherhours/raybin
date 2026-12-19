import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", "tests", "test", "fixtures"]);
const CODE_EXT = /\.(?:sh|mjs|cjs|js|ts|tsx|json|swift)$/;

const FORBIDDEN = [
  { name: "absolute macOS user path", pattern: /\/Users\/[A-Za-z0-9._-]+/ },
  { name: "legacy wick repo path", pattern: /(?:~|\$HOME)\/repos\/wick\b/ },
  { name: "legacy infra repo path", pattern: /(?:~|\$HOME)\/repos\/infra\b/ },
  { name: "personal hugios namespace", pattern: /\bhugios\b/i },
  { name: "personal handle", pattern: /\bhyugin\b/i },
  { name: "vendor AdGuard team ID", pattern: /\bTC3Q7MAJXF\b/ },
  { name: "private 192.168.x IP", pattern: /\b192\.168\.\d{1,3}\.\d{1,3}\b/ },
  { name: "private 10.x IP", pattern: /\b10\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/ },
  { name: "tailnet 100.64-127.x IP", pattern: /\b100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}\b/ },
  { name: "non-example smb URL", pattern: /\bsmb:\/\/(?![\s"'`\\\[])(?!example\.|nas\.example\.invalid)[A-Za-z0-9][A-Za-z0-9.-]*/i },
];

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
    } else if (entry.isFile() && CODE_EXT.test(entry.name) && entry.name !== "package-lock.json") {
      out.push(full);
    }
  }
  return out;
}

test("public source files contain no hardcoded personal paths, hosts, or legacy Wick references", () => {
  const roots = ["scripts", "lib", "tools", "extensions"]
    .map((name) => join(root, name))
    .filter((path) => statSync(path, { throwIfNoEntry: false })?.isDirectory());
  const violations = [];
  for (const dir of roots) {
    for (const file of walk(dir)) {
      const content = readFileSync(file, "utf8");
      const rel = relative(root, file);
      for (const rule of FORBIDDEN) {
        if (rule.pattern.test(content)) {
          violations.push(`${rel}: matched ${rule.name}`);
        }
      }
    }
  }
  assert.deepEqual(violations, [], `Public hygiene violations:\n${violations.join("\n")}`);
});

test("every Raycast script in scripts/ declares schemaVersion 1 and is executable", () => {
  const scriptsDir = join(root, "scripts");
  const scripts = readdirSync(scriptsDir).filter((name) => name.endsWith(".sh"));
  assert.ok(scripts.length >= 2);
  for (const name of scripts) {
    const file = join(scriptsDir, name);
    const content = readFileSync(file, "utf8");
    assert.match(content, /^# @raycast\.schemaVersion 1$/m, `${name} missing @raycast.schemaVersion 1`);
    assert.match(content, /^# @raycast\.title .+$/m, `${name} missing @raycast.title`);
    assert.match(content, /^# @raycast\.mode .+$/m, `${name} missing @raycast.mode`);
    if (process.platform !== "win32") {
      assert.ok((statSync(file).mode & 0o111) !== 0, `${name} must be executable`);
    }
  }
});
