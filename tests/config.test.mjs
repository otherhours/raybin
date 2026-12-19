import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  checkConfig,
  configDir,
  configFilePath,
  expandHome,
  parseEnvFile,
  resolveList,
  resolveSecret,
  resolveValue,
} from "../lib/config.mjs";

const cli = fileURLToPath(new URL("../lib/config.mjs", import.meta.url));

function makeDir(t, data = { schemaVersion: 1, atlas: { url: "https://atlas.example.invalid" }, scanner: { paths: ["~/repos"] } }) {
  const dir = mkdtempSync(join(tmpdir(), "raybin-cfg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "config.json"), JSON.stringify(data));
  return dir;
}

test("resolves config directory from RAYBIN_CONFIG_DIR then XDG_CONFIG_HOME", () => {
  assert.equal(configDir({ RAYBIN_CONFIG_DIR: "/custom/dir" }), "/custom/dir");
  assert.equal(configDir({ XDG_CONFIG_HOME: "/xdg" }), join("/xdg", "raybin", "raycast"));
  assert.equal(expandHome("~/sub", "/mock/home"), join("/mock/home", "sub"));
});

test("rejects traversal in configFilePath", () => {
  assert.throws(() => configFilePath("../secret", { RAYBIN_CONFIG_DIR: "/cfg" }), /Invalid/);
  assert.throws(() => configFilePath("/abs/path", { RAYBIN_CONFIG_DIR: "/cfg" }), /Invalid/);
  assert.equal(configFilePath("atlas-url", { RAYBIN_CONFIG_DIR: "/cfg" }), join("/cfg", "atlas-url"));
});

test("precedence: env override > config.json > defaultValue, and required errors cleanly", (t) => {
  const dir = makeDir(t, {
    schemaVersion: 1,
    atlas: { url: "https://from-config.example.invalid" },
    media: { downloadPath: "~/Videos", enabled: true },
  });
  const env = { HOME: "/fake/home", RAYBIN_CONFIG_DIR: dir };
  assert.equal(
    resolveValue("atlas.url", { envVar: "ATLAS_URL", env: { ...env, ATLAS_URL: "https://from-env.example.invalid" } }),
    "https://from-env.example.invalid",
  );
  assert.equal(resolveValue("atlas.url", { envVar: "ATLAS_URL", env }), "https://from-config.example.invalid");
  assert.equal(resolveValue("media.downloadPath", { expandHome: true, env }), join("/fake/home", "Videos"));
  assert.equal(resolveValue("media.enabled", { env }), "true");
  assert.equal(resolveValue("missing.key", { defaultValue: "fallback", env }), "fallback");
  assert.throws(
    () => resolveValue("missing.key", { envVar: "MY_VAR", required: true, env }),
    /missing\.key.*MY_VAR/,
  );
  assert.throws(() => resolveValue("atlas.__proto__", { env }), /Invalid config key path/);
});

test("resolveList expands home and rejects non-string arrays", (t) => {
  const dir = makeDir(t, { schemaVersion: 1, dotfiles: { dirs: ["~/a", "/b"] }, bad: { dirs: [1, 2] } });
  const env = { HOME: "/mock", RAYBIN_CONFIG_DIR: dir };
  assert.deepEqual(resolveList("dotfiles.dirs", { expandHome: true, env }), [join("/mock", "a"), "/b"]);
  assert.throws(() => resolveList("bad.dirs", { env }), /array of strings/);
  assert.throws(() => resolveList("missing.dirs", { required: true, env }), /missing\.dirs/);
});

test("parseEnvFile and resolveSecret handle env, secrets.env, and op:// without shell execution", (t) => {
  const dir = makeDir(t);
  writeFileSync(
    join(dir, "secrets.env"),
    '# comment\nPLAIN_KEY="mock-plain-value"\nOP_KEY=op://Vault/Item/field\nBAD=$(echo pwned)\n',
    { mode: 0o600 },
  );
  const parsed = parseEnvFile('A=1\nB="two"\nC=\'three\'\n#skip\n');
  assert.deepEqual(parsed, { A: "1", B: "two", C: "three" });
  assert.equal(resolveSecret("PLAIN_KEY", { dir, env: {} }), "mock-plain-value");
  assert.equal(resolveSecret("PLAIN_KEY", { dir, env: { PLAIN_KEY: "from-env" } }), "from-env");
  assert.equal(resolveSecret("BAD", { dir, env: {} }), "$(echo pwned)");
  assert.equal(
    resolveSecret("OP_KEY", { dir, env: {}, opReader: (ref) => `resolved:${ref}` }),
    "resolved:op://Vault/Item/field",
  );
  assert.throws(
    () => resolveSecret("OP_KEY", { dir, env: {}, opReader: () => { throw new Error("secret-leak"); } }),
    (error) => /Failed to resolve 1Password/.test(error.message) && !error.message.includes("secret-leak"),
  );
  assert.throws(() => resolveSecret("MISSING_KEY", { dir, env: {}, required: true }), /MISSING_KEY/);
});

test("checkConfig validates schemaVersion, section types, and secrets.env permissions", (t) => {
  const dir = makeDir(t, { schemaVersion: 1, atlas: { url: "https://example.invalid" } });
  assert.equal(checkConfig(dir).ok, true);
  if (process.platform !== "win32") {
    writeFileSync(join(dir, "secrets.env"), "FOO=bar\n", { mode: 0o644 });
    chmodSync(join(dir, "secrets.env"), 0o644);
    assert.match(checkConfig(dir).errors.join("\n"), /chmod 600/);
    chmodSync(join(dir, "secrets.env"), 0o600);
    assert.equal(checkConfig(dir).ok, true);
  }
  const bad = makeDir(t, { schemaVersion: 2, atlas: [] });
  const result = checkConfig(bad);
  assert.equal(result.ok, false);
  assert.equal(result.errors.length >= 1, true);
});

test("CLI get, list, and check exit codes", (t) => {
  const dir = makeDir(t, { schemaVersion: 1, atlas: { url: "https://cli.example.invalid" }, list: ["x", "y"] });
  const env = { ...process.env, RAYBIN_CONFIG_DIR: dir };
  const get = spawnSync(process.execPath, [cli, "get", "atlas.url"], { env, encoding: "utf8" });
  assert.equal(get.status, 0);
  assert.equal(get.stdout, "https://cli.example.invalid");
  const list = spawnSync(process.execPath, [cli, "list", "list"], { env, encoding: "utf8" });
  assert.equal(list.status, 0);
  assert.equal(list.stdout, "x\ny\n");
  const check = spawnSync(process.execPath, [cli, "check"], { env, encoding: "utf8" });
  assert.equal(check.status, 0);
  const miss = spawnSync(process.execPath, [cli, "get", "nope.value", "--required"], { env, encoding: "utf8" });
  assert.equal(miss.status, 1);
  assert.match(miss.stderr, /nope\.value/);
});
