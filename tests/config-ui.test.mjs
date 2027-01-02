import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { startConfigServer } from "../tools/config-ui/server.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const raybinPath = join(root, "bin", "raybin");
const binPath = join(root, "bin", "raybin-config");
const scriptPath = join(root, "scripts", "configure-raybin.sh");

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "raybin-cfgui-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("config-ui server enforces token/origin, initializes files, saves validated configs, and protects secrets", async (t) => {
  const dir = tempDir(t);
  const service = await startConfigServer({
    configDir: dir,
    port: 0,
    checkRunner: async () => ({ config: { ok: true, errors: [] }, scripts: [{ name: "demo.sh", ok: true, output: "" }] }),
  });
  t.after(() => {
    service.server.closeAllConnections();
    service.server.close();
  });

  const base = `http://${service.host}`;
  const auth = { Authorization: `Bearer ${service.token}`, "Content-Type": "application/json" };

  // Unauthorized without token
  const unauth = await fetch(`${base}/api/state`);
  assert.equal(unauth.status, 401);

  // Origin check
  const badOrigin = await fetch(`${base}/api/state`, {
    headers: { Authorization: `Bearer ${service.token}`, Origin: "http://evil.invalid" },
  });
  assert.equal(badOrigin.status, 403);

  // HTML served on /
  const html = await fetch(`${base}/`);
  assert.equal(html.status, 200);
  assert.match(await html.text(), /Raybin Config/);

  // Init starter files
  const initResp = await fetch(`${base}/api/init`, { method: "POST", headers: auth, body: "{}" });
  assert.equal(initResp.status, 200);
  const initData = await initResp.json();
  assert.ok(initData.created.includes("config.json"));

  // Save valid config & reject insecure atlas.url
  const badCfg = await fetch(`${base}/api/config`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ config: { ...initData.state.config, atlas: { url: "http://insecure.invalid" } } }),
  });
  assert.equal(badCfg.status, 400);

  const goodCfg = await fetch(`${base}/api/config`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({
      config: { ...initData.state.config, atlas: { url: "https://atlas.example.invalid", launcher: "" } },
    }),
  });
  assert.equal(goodCfg.status, 200);

  // Save atlas-url
  const atlasResp = await fetch(`${base}/api/atlas-url`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ url: "https://atlas-file.example.invalid" }),
  });
  assert.equal(atlasResp.status, 200);
  assert.equal(readFileSync(join(dir, "atlas-url"), "utf8").trim(), "https://atlas-file.example.invalid");

  // Save scanner presets & icons map
  const presetsResp = await fetch(`${base}/api/scanner-presets`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ scannerPresets: { presets: { work: ["~/work"] }, excludeGlobs: ["**/dist/**"] } }),
  });
  assert.equal(presetsResp.status, 200);

  const iconsResp = await fetch(`${base}/api/icons-map`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ iconsMap: { entries: [{ icon: "demo.icns", app: "Demo.app" }] } }),
  });
  assert.equal(iconsResp.status, 200);

  // Save secret: chmod 600 and never echoed back
  const secretValue = "op://Private/Example/mock-ref";
  const secretResp = await fetch(`${base}/api/secrets`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ key: "LASTFM_API_KEY", value: secretValue }),
  });
  assert.equal(secretResp.status, 200);
  const secretText = await secretResp.text();
  assert.equal(secretText.includes(secretValue), false);
  const parsed = JSON.parse(secretText);
  const entry = parsed.secrets.entries.find((e) => e.key === "LASTFM_API_KEY");
  assert.equal(entry.configured, true);
  assert.equal(entry.isOpRef, true);
  if (process.platform !== "win32") {
    assert.equal(statSync(join(dir, "secrets.env")).mode & 0o777, 0o600);
  }

  // Doctor endpoint
  const checkResp = await fetch(`${base}/api/check`, { method: "POST", headers: auth, body: "{}" });
  assert.equal(checkResp.status, 200);
  assert.equal((await checkResp.json()).checks.config.ok, true);

  // Malformed JSON and non-object JSON return clean 400 validation errors
  const badJson = await fetch(`${base}/api/config`, { method: "POST", headers: auth, body: "{invalid" });
  assert.equal(badJson.status, 400);
  assert.deepEqual(await badJson.json(), { error: "Invalid JSON request body." });

  const nonObject = await fetch(`${base}/api/config`, { method: "POST", headers: auth, body: "null" });
  assert.equal(nonObject.status, 400);
  assert.deepEqual(await nonObject.json(), { error: "Expected a JSON object request body." });

  // Unexpected internal errors never expose exception details or stack traces
  const failingService = await startConfigServer({
    configDir: dir,
    port: 0,
    checkRunner: async () => {
      throw new Error("secret internal path /private/example");
    },
  });
  t.after(() => {
    failingService.server.closeAllConnections();
    failingService.server.close();
  });
  const failResp = await fetch(`http://${failingService.host}/api/check`, {
    method: "POST",
    headers: { Authorization: `Bearer ${failingService.token}`, "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(failResp.status, 500);
  const failText = await failResp.text();
  assert.equal(failText.includes("secret internal path"), false);
  assert.deepEqual(JSON.parse(failText), { error: "Internal server error." });

  // CLI wrappers & Raycast launcher --check
  const env = { ...process.env, RAYBIN_CONFIG_DIR: dir };
  assert.equal(spawnSync(raybinPath, ["--check"], { env }).status, 0);
  assert.equal(spawnSync(binPath, ["--check"], { env }).status, 0);
  assert.equal(spawnSync(scriptPath, ["--check"], { env }).status, 0);

  // Symlinked bin/raybin invoked via absolute path and PATH
  const linkDir = tempDir(t);
  const linkedRaybin = join(linkDir, "raybin");
  symlinkSync(raybinPath, linkedRaybin);
  assert.equal(spawnSync(linkedRaybin, ["--check"], { env }).status, 0);
  const pathEnv = { ...env, PATH: `${linkDir}:${process.env.PATH}` };
  assert.equal(spawnSync("raybin", ["--check"], { env: pathEnv }).status, 0);
  assert.equal(spawnSync(raybinPath, ["--help"], { env, encoding: "utf8" }).status, 0);
});

test("launcher scripts find node in mise shims under a minimal Raycast PATH", (t) => {
  const dir = tempDir(t);
  const cfgDir = join(dir, "cfg");
  const fakeHome = join(dir, "home");
  const shimsDir = join(fakeHome, ".local", "share", "mise", "shims");
  mkdirSync(cfgDir, { recursive: true });
  writeFileSync(join(cfgDir, "config.json"), JSON.stringify({ schemaVersion: 1 }));
  mkdirSync(shimsDir, { recursive: true });
  symlinkSync(process.execPath, join(shimsDir, "node"));

  const env = {
    HOME: fakeHome,
    PATH: "/usr/bin:/bin",
    RAYBIN_CONFIG_DIR: cfgDir,
  };
  const scriptRes = spawnSync(scriptPath, ["--check"], { env, encoding: "utf8" });
  assert.equal(scriptRes.status, 0, scriptRes.stderr);
  const binRes = spawnSync(binPath, ["--check"], { env, encoding: "utf8" });
  assert.equal(binRes.status, 0, binRes.stderr);
});
