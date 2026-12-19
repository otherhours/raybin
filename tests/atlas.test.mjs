import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const script = fileURLToPath(new URL("../scripts/open-atlas.sh", import.meta.url));
test("launches an explicit Atlas executable even when its path contains spaces", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-script-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const launcher = join(dir, "open my atlas");
  writeFileSync(launcher, "#!/bin/sh\necho atlas-opened\n", { mode: 0o700 });
  const env = {
    ...process.env,
    XDG_CONFIG_HOME: dir,
    ATLAS_LAUNCHER: launcher,
    ATLAS_URL: "",
  };
  assert.equal(
    execFileSync(script, { env, encoding: "utf8" }).trim(),
    "atlas-opened",
  );
});
test("rejects a non-HTTPS hosted URL before invoking the OS opener", () => {
  const result = spawnSync(script, {
    env: { ...process.env, ATLAS_URL: "file:///example" },
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /HTTPS/i);
});

test("reads atlas.url from raybin/raycast/config.json and rejects legacy non-HTTPS values", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-cfg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "config.json"), JSON.stringify({ schemaVersion: 1, atlas: { url: "https://from-json.example.invalid" } }));
  const env = { ...process.env, RAYBIN_CONFIG_DIR: dir, ATLAS_URL: "", ATLAS_LAUNCHER: "" };
  assert.equal(spawnSync(script, ["--check"], { env }).status, 0);
  writeFileSync(join(dir, "config.json"), JSON.stringify({ schemaVersion: 1, atlas: { url: "http://insecure.example.invalid" } }));
  const insecure = spawnSync(script, ["--check"], { env, encoding: "utf8" });
  assert.equal(insecure.status, 1);
  assert.match(insecure.stderr, /https/i);
});

test("reads fallback atlas-url file from raybin/raycast dir", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-file-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "atlas-url"), "https://from-file.example.invalid\n");
  const env = { ...process.env, RAYBIN_CONFIG_DIR: dir, ATLAS_URL: "", ATLAS_LAUNCHER: "" };
  assert.equal(spawnSync(script, ["--check"], { env }).status, 0);
});

test("checking an Atlas destination never opens it or executes the configured launcher", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-check-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const launcher = join(dir, "test launcher");
  writeFileSync(launcher, "#!/bin/sh\nexit 42\n", { mode: 0o700 });
  const env = { ...process.env, ATLAS_URL: "", ATLAS_LAUNCHER: launcher, XDG_CONFIG_HOME: dir };
  assert.equal(spawnSync(script, ["--check"], { env }).status, 0);
  assert.equal(spawnSync(script, ["--check"], { env: { ...env, ATLAS_URL: "https://example.invalid" } }).status, 0);
  assert.equal(spawnSync(script, ["--check"], { env: { ...env, ATLAS_LAUNCHER: join(dir, "absent") } }).status, 1);
});
