import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { planIcons, run as runIcons } from "../tools/apply-app-icons.mjs";
import { isTargetFile, scanFile, scanFolder } from "../tools/scanner/scanner.mjs";
import { runCli as runScannerCli } from "../tools/scanner/cli.mjs";
import { appendToDownloadLog, downloadVideo, fetchPlaylistEntries, getDownloadedVideoIds, isValidYouTubeUrl, loadYtdlConfig } from "../tools/youtube-dl/lib.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const script = (name) => join(root, "scripts", name);

function tempDir(t, prefix = "raybin-w1-") {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeCfg(dir, data) {
  writeFileSync(join(dir, "config.json"), JSON.stringify({ schemaVersion: 1, ...data }));
}

function mockProc() {
  const proc = new EventEmitter();
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();
  return proc;
}

test("repair-cursor checks drift and repairs symlinks + rules/skills trees", (t) => {
  const dir = tempDir(t);
  const cfgDir = join(dir, "cfg");
  const src = join(dir, "cursor-src");
  const user = join(dir, "cursor-user");
  const home = join(dir, "cursor-home");
  mkdirSync(cfgDir, { recursive: true });
  mkdirSync(join(src, "rules"), { recursive: true });
  writeFileSync(join(src, "settings.json"), '{"a":1}\n');
  writeFileSync(join(src, "keybindings.json"), "[]\n");
  writeFileSync(join(src, "rules", "r.md"), "rule\n");
  writeCfg(cfgDir, {
    dotfiles: { cursorConfigDir: src, cursorUserDir: user, cursorHomeDir: home },
  });
  const env = { ...process.env, RAYBIN_CONFIG_DIR: cfgDir };

  assert.equal(spawnSync(script("repair-cursor.sh"), ["--check"], { env }).status, 1);
  if (spawnSync("sh", ["-c", "command -v rsync"]).status === 0) {
    const repair = spawnSync(script("repair-cursor.sh"), ["repair"], { env, encoding: "utf8" });
    assert.equal(repair.status, 0, repair.stderr);
    assert.equal(spawnSync(script("repair-cursor.sh"), ["--check"], { env }).status, 0);
  } else {
    mkdirSync(user, { recursive: true });
    symlinkSync(join(src, "settings.json"), join(user, "settings.json"));
    symlinkSync(join(src, "keybindings.json"), join(user, "keybindings.json"));
    mkdirSync(join(home, "rules"), { recursive: true });
    writeFileSync(join(home, "rules", "r.md"), "rule\n");
    assert.equal(spawnSync(script("repair-cursor.sh"), ["--check"], { env }).status, 0);
  }
});

test("karabiner-drift enforces containment, reports drift, and restores HEAD", (t) => {
  const dir = tempDir(t);
  const cfgDir = join(dir, "raycfg");
  const repo = join(dir, "dotfiles");
  const kara = join(repo, "karabiner");
  mkdirSync(cfgDir, { recursive: true });
  mkdirSync(kara, { recursive: true });
  execFileSync("git", ["init", "-q", repo]);
  execFileSync("git", ["-C", repo, "config", "user.email", "test@example.invalid"]);
  execFileSync("git", ["-C", repo, "config", "user.name", "Test"]);
  writeFileSync(join(kara, "karabiner.json"), '{"v":1}\n');
  execFileSync("git", ["-C", repo, "add", "."]);
  execFileSync("git", ["-C", repo, "commit", "-qm", "init"]);
  writeCfg(cfgDir, { dotfiles: { configDir: repo, karabinerConfigDir: kara } });
  const env = { ...process.env, RAYBIN_CONFIG_DIR: cfgDir };

  assert.equal(spawnSync(script("karabiner-drift.sh"), ["check"], { env }).status, 0);
  writeFileSync(join(kara, "karabiner.json"), '{"v":2}\n');
  const drift = spawnSync(script("karabiner-drift.sh"), ["check"], { env, encoding: "utf8" });
  assert.equal(drift.status, 1);
  assert.match(drift.stdout, /karabiner\.json/);
  assert.equal(spawnSync(script("karabiner-drift.sh"), ["--check"], { env }).status, 0);
  assert.equal(spawnSync(script("karabiner-drift.sh"), ["restore"], { env }).status, 0);
  assert.equal(readFileSync(join(kara, "karabiner.json"), "utf8"), '{"v":1}\n');

  writeCfg(cfgDir, { dotfiles: { configDir: repo, karabinerConfigDir: dir } });
  assert.equal(spawnSync(script("karabiner-drift.sh"), ["check"], { env }).status, 1);
});

test("apply-app-icons rejects path traversal and plans ready/missing entries", (t) => {
  const dir = tempDir(t);
  const cfgDir = join(dir, "cfg");
  const iconsDir = join(dir, "icons");
  const appsDir = join(dir, "Apps");
  mkdirSync(cfgDir, { recursive: true });
  mkdirSync(iconsDir, { recursive: true });
  mkdirSync(join(appsDir, "Demo.app"), { recursive: true });
  writeFileSync(join(iconsDir, "demo.icns"), "icns");
  const mapFile = join(cfgDir, "apps-icons.map.json");
  writeFileSync(mapFile, JSON.stringify({
    entries: [
      { icon: "demo.icns", app: "Demo.app" },
      { icon: "missing.icns", app: "Demo.app" },
    ],
  }));
  writeCfg(cfgDir, {
    dotfiles: { iconsDir, iconsMapFile: mapFile, appSearchDirs: [appsDir], fileiconBin: join(dir, "missing-fileicon") },
  });
  const env = { ...process.env, RAYBIN_CONFIG_DIR: cfgDir };
  const planned = planIcons(env);
  assert.equal(planned.actions[0].ready, true);
  assert.equal(planned.actions[1].ready, false);
  assert.equal(runIcons("dry-run", env), 0);
  assert.equal(runIcons("check", env), 0);

  writeFileSync(mapFile, JSON.stringify({ entries: [{ icon: "../escape.icns", app: "Demo.app" }] }));
  assert.throws(() => planIcons(env), /escapes iconsDir/);
});

test("update-raybin reports clean/dirty state without mutating", (t) => {
  const dir = tempDir(t);
  const cfgDir = join(dir, "cfg");
  const repo = join(dir, "repo");
  mkdirSync(cfgDir, { recursive: true });
  mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", repo]);
  execFileSync("git", ["-C", repo, "config", "user.email", "test@example.invalid"]);
  execFileSync("git", ["-C", repo, "config", "user.name", "Test"]);
  writeFileSync(join(repo, "a.txt"), "hello\n");
  execFileSync("git", ["-C", repo, "add", "."]);
  execFileSync("git", ["-C", repo, "commit", "-qm", "init"]);
  writeCfg(cfgDir, { raybinDir: repo });
  const env = { ...process.env, RAYBIN_CONFIG_DIR: cfgDir };

  const check = spawnSync(script("update-raybin.sh"), ["--check"], { env, encoding: "utf8" });
  assert.equal(check.status, 0);
  assert.match(check.stdout, /dirty=no/);

  writeFileSync(join(repo, "a.txt"), "changed\n");
  const refuse = spawnSync(script("update-raybin.sh"), ["apply"], { env, encoding: "utf8" });
  assert.equal(refuse.status, 1);
  assert.match(refuse.stderr, /local changes/);
});

test("scanner detects synthetic tokens, skips op:// and env refs, and loads JSON presets", (t) => {
  const dir = tempDir(t);
  const cfgDir = join(dir, "cfg");
  const target = join(dir, "target");
  mkdirSync(cfgDir, { recursive: true });
  mkdirSync(target, { recursive: true });

  // Build synthetic values dynamically so static secret scanners do not flag test fixtures.
  const fakeAws = "AKIA" + "0123456789ABCDEF";
  const fakeGh = "ghp_" + "a1B2c3D4e5F6g7H8i9J0".repeat(2);
  const sample = [
    `const a = process.env.API_KEY;`,
    `OPENAI_API_KEY=op://Private/Example/key`,
    `const aws = "${fakeAws}";`,
    `const gh = "${fakeGh}";`,
  ].join("\n");
  const findings = scanFile("sample.env", sample);
  assert.deepEqual(findings.map((f) => f.type), ["aws-access-key", "github-token"]);
  assert.ok(!findings.some((f) => f.previewRedacted.includes(fakeGh)));

  writeFileSync(join(target, "notes.txt"), `leak=${fakeAws}\n`);
  writeFileSync(join(cfgDir, "scanner-presets.json"), JSON.stringify({ presets: { demo: [target] } }));
  writeCfg(cfgDir, { scanner: { presetsFile: join(cfgDir, "scanner-presets.json") } });
  const env = { ...process.env, RAYBIN_CONFIG_DIR: cfgDir };

  assert.equal(runScannerCli(["--check"], env), 0);
  const folder = scanFolder({ folderPath: target });
  assert.equal(folder.totalMatches, 1);
  assert.equal(runScannerCli(["demo"], env), 1);

  assert.equal(isTargetFile("/tmp/.env.local"), true);
  assert.equal(isTargetFile("/tmp/config.yaml"), true);
  assert.equal(isTargetFile("/tmp/configXyaml"), false);
  assert.equal(isTargetFile("/tmp/settings.json"), true);
  assert.equal(isTargetFile("/tmp/unrelated.bin"), false);
});

test("youtube-dl validates URLs, requires downloadPath, rejects bad smbUrl, and tracks log IDs", async (t) => {
  const dir = tempDir(t);
  const cfgDir = join(dir, "cfg");
  const out = join(dir, "downloads");
  mkdirSync(cfgDir, { recursive: true });
  mkdirSync(out, { recursive: true });

  assert.equal(isValidYouTubeUrl("https://www.youtube.com/watch?v=abc123"), true);
  assert.equal(isValidYouTubeUrl("https://example.invalid/watch?v=abc123"), false);
  assert.throws(() => loadYtdlConfig({ RAYBIN_CONFIG_DIR: cfgDir }), /media\.downloadPath/);

  writeCfg(cfgDir, { media: { downloadPath: out, smbUrl: "https://not-smb.invalid" } });
  assert.throws(() => loadYtdlConfig({ RAYBIN_CONFIG_DIR: cfgDir }), /smb:\/\//);

  writeCfg(cfgDir, { media: { downloadPath: out, browser: "safari", ytdlpPath: "/bin/false" } });
  const cfg = loadYtdlConfig({ RAYBIN_CONFIG_DIR: cfgDir });
  assert.equal(cfg.downloadPath, out);
  assert.equal(cfg.browser, "safari");

  appendToDownloadLog(out, { id: "vid1", title: "First" });
  assert.equal(getDownloadedVideoIds(out).has("vid1"), true);

  const entries = await fetchPlaylistEntries(cfg, cfg.watchLaterUrl, {
    spawnFn: () => {
      const p = mockProc();
      queueMicrotask(() => {
        p.stdout.emit("data", Buffer.from("vid1|||First\nvid2|||Second\n"));
        p.emit("close", 0);
      });
      return p;
    },
  });
  assert.deepEqual(entries, [{ id: "vid1", title: "First" }, { id: "vid2", title: "Second" }]);

  const saved = await downloadVideo(cfg, "https://youtu.be/vid2", out, undefined, {
    spawnFn: (_bin, args) => {
      const outTpl = args[args.indexOf("-o") + 1];
      const tempFile = outTpl.replace("%(title)s.%(ext)s", "video.mkv");
      const p = mockProc();
      queueMicrotask(() => {
        writeFileSync(tempFile, "mock-video");
        p.stdout.emit("data", Buffer.from(`Merging formats into "${tempFile}"\n`));
        p.emit("close", 0);
      });
      return p;
    },
  });
  assert.equal(readFileSync(saved, "utf8"), "mock-video");
});
