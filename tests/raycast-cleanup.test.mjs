import assert from "node:assert/strict";
import { createCipheriv, randomBytes, scryptSync } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { applications, differences, plan, readExport, writePair } from "../tools/raycast-cleanup.mjs";

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "raybin-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const apps = join(dir, "Applications");
  mkdirSync(join(apps, "Editor.app"), { recursive: true });
  mkdirSync(join(apps, "Utilities", "Helper.app"), { recursive: true });
  const settings = {
    schemaVersion: 1,
    general: { openAtLogin: true, globalHotkey: { key: "space" }, rootSearchSensitivity: "medium",
      windowMode: "expanded", popToRootTimeout: 30, showFavoritesInCompactMode: true },
    internalExtensions: ["ai", "window-management", "system", "raycast-core", "applications",
      "clipboard-history", "calculator", "file-search", "script-commands", "unknown"]
      .map(k => ({ id: "e:r:" + k, enabled: true, meta: { extra: "preserve" } })),
    commands: [
      { id: "c:r:clipboard-history::-::history", extensionId: "e:r:clipboard-history", alias: "cb", enabled: true },
      { id: "c:r:script-commands::*::scriptCommand::=::/example", extensionId: "e:r:script-commands", enabled: true },
      { id: "c:r:raycast-core::-::confetti", extensionId: "e:r:raycast-core", enabled: false },
    ],
    nodeExtensions: [{ id: "e:n:example/custom", enabled: true, localStorage: { test: "private" } }],
  };
  const rows = applications(settings, [apps]);
  const selected = new Set(rows.filter(row => row.id.endsWith("/Editor.app")).map(row => row.id));
  return { dir, settings, apps, rows, selected };
}

function apply(s, patch) {
  const out = { ...s, general: patch.general };
  for (const table of ["internalExtensions", "nodeExtensions", "commands"]) {
    out[table] = [...new Map([...s[table], ...patch[table]].map(r => [r.id, r])).values()];
  }
  return out;
}

test("keeps daily apps, recovery commands, shortcuts and custom tools, then converges", t => {
  const { settings, apps, rows, selected } = fixture(t);
  const original = structuredClone(settings);
  const { before, after } = plan(settings, rows, selected);
  assert.deepEqual(settings, original);
  assert.equal(after.general.rootSearchSensitivity, "high");
  assert.deepEqual(after.general.globalHotkey, settings.general.globalHotkey);
  assert.deepEqual(after.nodeExtensions, []);
  for (const row of after.commands) {
    assert.doesNotMatch(row.id, /Editor\.app|clipboard-history::-::history$|searchFiles|scriptCommand::|importSettingsAndData|exportSettingsAndData|openSettings|confetti/);
  }
  assert.equal(after.commands.find(r => r.id.endsWith("Helper.app")).enabled, false);
  const updated = apply(settings, after);
  const group = name => updated.internalExtensions.find(r => r.id === "e:r:" + name);
  for (const k of ["ai", "system", "window-management"]) assert.equal(group(k).enabled, false);
  for (const k of ["calculator", "file-search", "clipboard-history", "unknown"]) assert.equal(group(k).enabled, true);
  assert.equal(group("file-search").meta.showInRootSearch, false);
  assert.equal(group("file-search").meta.extra, "preserve");
  assert.deepEqual(differences(updated, after), []);
  assert.ok(differences(settings, after).includes("Helper.app"));
  const again = plan(updated, applications(updated, [apps]), selected);
  assert.deepEqual(again.before, again.after);
  const restored = apply(updated, before);
  assert.deepEqual(restored.general, original.general);
  assert.equal(restored.commands.find(r => r.id.endsWith("Helper.app")).enabled, true);
  assert.equal(restored.commands.find(r => r.id.endsWith("confetti")).enabled, false);
  assert.equal(restored.internalExtensions.find(r => r.id === "e:r:ai").enabled, true);
  assert.deepEqual(restored.nodeExtensions, original.nodeExtensions);
});

test("respects existing exclusions, restores selected apps and rejects an empty selection", t => {
  const { settings, rows, apps, selected } = fixture(t);
  settings.commands.push({ ...rows[0], enabled: false, alias: "edit" });
  const current = applications(settings, [apps]);
  assert.equal(current[0].enabled, false);
  const { before, after } = plan(settings, current, selected);
  const changed = patch => patch.commands.find(r => r.alias === "edit");
  assert.equal(changed(before).enabled, false);
  assert.equal(changed(after).enabled, true);
  assert.throws(() => plan(settings, current, new Set()), /at least one/);
  assert.throws(() => plan(after, current, selected), /full Raycast export/);
});

// Independent synthetic input. No user archives or fixed passphrases in fixtures.
function backup(dir, settings, pass) {
  const salt = randomBytes(16), iv = randomBytes(16);
  const meta = gzipSync(JSON.stringify({
    schemaVersion: 3, appVersion: "2.16.2.0",
    encryption: { salt: salt.toString("hex"), iv: iv.toString("hex") },
  }));
  const n = Buffer.alloc(4);
  n.writeUInt32LE(meta.length);
  const cipher = createCipheriv("aes-256-gcm", scryptSync(pass, salt, 32), iv);
  const body = gzipSync(JSON.stringify({ settings, notes: ["excluded"], clipboard: ["excluded"] }));
  const path = join(dir, "source.rayconfig");
  writeFileSync(path, Buffer.concat([
    Buffer.from("RAYCFG3\n"), n, meta, cipher.update(body), cipher.final(), cipher.getAuthTag(),
  ]));
  return path;
}

test("builds a private settings-only pair with independent encryption and preserves the source", t => {
  const { dir, settings, rows, selected } = fixture(t);
  const pass = randomBytes(32);
  const file = backup(dir, settings, pass);
  const bytes = readFileSync(file);
  const source = readExport(file, pass);
  const result = plan(source.settings, rows, selected);
  const out = writePair(dir, source, result, pass);
  const salts = new Set([source.header.encryption.salt]);
  for (const [name, expected] of [["Minimal", result.after], ["Undo", result.before]]) {
    const path = join(out, name + ".rayconfig");
    const saved = readExport(path, pass);
    assert.deepEqual(saved.categories, ["settings"]);
    assert.deepEqual(saved.settings, expected);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    salts.add(saved.header.encryption.salt);
  }
  assert.equal(salts.size, 3);
  assert.equal(statSync(out).mode & 0o777, 0o700);
  assert.deepEqual(readFileSync(file), bytes);
});

test("rejects wrong passphrases, tampering, malformed and ambiguous inputs", t => {
  const { dir, settings } = fixture(t);
  const pass = randomBytes(32);
  const file = backup(dir, settings, pass);
  assert.throws(() => readExport(file, randomBytes(32)), /passphrase/);
  const bytes = readFileSync(file);
  bytes[bytes.length - 1] ^= 1;
  writeFileSync(file, bytes);
  assert.throws(() => readExport(file, pass), /damaged/);
  writeFileSync(file, bytes.subarray(0, 14));
  assert.throws(() => readExport(file, pass), /header/);
  settings.commands.push(settings.commands[0]);
  backup(dir, settings, pass);
  assert.throws(() => readExport(file, pass), /ambiguous/);
  assert.deepEqual(readdirSync(dir).sort(), ["Applications", "source.rayconfig"]);
});
