import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { catalog, plan } from "../tools/raycast-profile/catalog.mjs";
import { readExport, writeExport } from "../tools/raycast-profile/archive.mjs";

import {
  capture,
  checkLauncher,
  validateBindings,
} from "../tools/raycast-profile/audit.mjs";
import { checkDependencies } from "../tools/raycast-profile/dependencies.mjs";
import { ProviderError } from "../extensions/files/src/providers/resolve.mts";

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "raytchet-profile-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const extensions = join(dir, "extensions"),
    apps = join(dir, "apps");
  mkdirSync(apps);
  mkdirSync(extensions);
  mkdirSync(join(extensions, "files"));
  mkdirSync(join(apps, "Good.app"));
  mkdirSync(join(apps, "Other.app"));
  writeFileSync(
    join(extensions, "files", "package.json"),
    JSON.stringify({
      name: "files",
      title: "Files",
      author: "me",
      commands: [
        { name: "rename", title: "Rename" },
        { name: "move", title: "Move" },
      ],
    }),
  );
  const source = {
    header: { schemaVersion: 3, appVersion: "2.15.1.0" },
    store: [],
    settings: {
      schemaVersion: 1,
      general: {
        openAtLogin: true,
        showInMenuBar: true,
        windowMode: "compact",
      },
      commands: [
        {
          id: "c:n:me/files::-::move",
          extensionId: "e:n:me/files",
          enabled: true,
          alias: "mv",
        },
      ],
      internalExtensions: [],
      nodeExtensions: [
        { id: "e:n:me/files", enabled: false, meta: { preserve: "value" } },
      ],
      frecency: [],
    },
  };
  return {
    source,
    dir,
    apps,
    options: { extensionDir: extensions, appRoots: [apps], scriptRoots: [] },
  };
}
function merge(s, p) {
  const result = structuredClone(s);
  result.general = { ...result.general, ...p.general };
  for (const key of ["commands", "internalExtensions", "nodeExtensions"]) {
    const rows = new Map(result[key].map((row) => [row.id, row]));
    for (const row of p[key]) rows.set(row.id, row);
    result[key] = [...rows.values()];
  }
  return result;
}

test("selected commands enable their parent, exclude siblings, preserve settings and converge", (t) => {
  const { source, apps, options } = fixture(t);
  const keep = new Set([
    "local:me/files/rename",
    "setting:openAtLogin",
    "app:" + join(apps, "Good.app"),
  ]);
  const result = plan(source, catalog(source, options), keep);
  assert.deepEqual(result.missing, []);
  const forward = result.patch("after");
  assert.equal(forward.general.windowMode, "compact");
  assert.equal(forward.general.showInMenuBar, false);
  assert.equal(forward.nodeExtensions[0].enabled, true);
  assert.equal(forward.nodeExtensions[0].meta.preserve, "value");
  assert.equal(forward.commands.find((r) => r.alias === "mv").enabled, false);
  assert.ok(
    forward.commands.some((r) => r.id.endsWith("/Other.app") && !r.enabled),
  );
  assert.ok(!("themes" in forward));
  const updated = { ...source, settings: merge(source.settings, forward) };
  assert.equal(
    plan(updated, catalog(updated, options), keep).changes.length,
    0,
  );
  const restored = {
    ...source,
    settings: merge(updated.settings, result.patch("before")),
  };
  const before = catalog(source, options),
    after = catalog(restored, options);
  for (const [k, row] of before.entries)
    assert.equal(after.entries.get(k).enabled, row.enabled, k);
  for (const [id, row] of before.parents)
    assert.equal(after.parents.get(id).enabled, row.enabled, id);
});

test("missing choices are visible, whole features keep child settings", (t) => {
  const { source, options } = fixture(t);
  const r = plan(
    source,
    catalog(source, options),
    new Set(["app:/Missing.app", "feature:file-search"]),
  );
  assert.deepEqual(r.missing, ["app:/Missing.app"]);
  assert.ok(
    !r.patch("after").commands.some((x) => x.extensionId === "e:r:file-search"),
  );
});

test("plain and password-protected settings imports round-trip with private permissions", async (t) => {
  const { source, dir } = fixture(t);
  for (const password of [undefined, "fixture-passphrase"]) {
    const path = join(
      dir,
      password ? "protected.rayconfig" : "plain.rayconfig",
    );
    writeExport(path, { ...source, password }, source.settings);
    const reread = await readExport(path, () => password);
    assert.deepEqual(reread.settings, source.settings);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    if (password)
      await assert.rejects(
        readExport(path, () => "wrong"),
        /password/,
      );
  }
});

test("capture uses effective enablement and stores only approved IDs and bindings", (t) => {
  const { source, options, apps } = fixture(t);
  const gone = join(apps, "Removed.app");
  source.settings.commands.push({
    id: "c:r:applications::*::application::=::" + gone,
    extensionId: "e:r:applications",
    enabled: true,
    alias: "stale",
  });
  source.settings.nodeExtensions[0].meta.openaiKey = "PRIVATE_FIXTURE";
  const key = "builtin:dictionary/defineWord";
  const row = {
    id: "c:r:dictionary::-::defineWord",
    extensionId: "e:r:dictionary",
    enabled: true,
    alias: "dict",
    macosHotkey: chord("d"),
    windowsHotkey: { private: "PRIVATE_FIXTURE" },
    meta: { secret: "PRIVATE_FIXTURE" },
  };
  source.settings.commands.push(row);
  const inventory = catalog(source, options);
  const profile = capture(inventory);
  assert.ok(profile.allow.includes(key));
  assert.ok(profile.allow.includes("setting:openAtLogin"));
  assert.ok(profile.allow.includes("app:" + join(apps, "Good.app")));
  assert.ok(!profile.allow.includes("app:" + gone));
  assert.ok(!profile.allow.includes("local:me/files/move"));
  assert.equal(profile.bindings.length, 1);
  assert.equal(profile.bindings[0].alias, "dict");
  assert.doesNotMatch(JSON.stringify(profile), /PRIVATE_FIXTURE|stale/);
  assert.doesNotThrow(() =>
    validateBindings(profile.bindings, new Set(profile.allow)),
  );
  assert.throws(() =>
    validateBindings(
      [profile.bindings[0], profile.bindings[0]],
      new Set(profile.allow),
    ),
  );
  const findings = checkLauncher(inventory, profile);
  assert.equal(findings.length, 1);
  assert.match(findings[0], /Alias on disabled command.*Move/);
});

function chord(key) {
  return {
    kind: {
      type: "SingleStep",
      shortcut: {
        key: {
          type: "LayoutDependent",
          keyType: { type: "Character", equivalent: key },
        },
        modifiers: [{ modifier: "Command" }, { modifier: "Shift" }],
      },
    },
    locality: "Global",
  };
}

test("check distinguishes missing, disabled and unexpected items and compares macOS bindings", (t) => {
  const { source, options, apps } = fixture(t);
  const move = source.settings.commands[0];
  source.settings.nodeExtensions[0].enabled = true;
  move.macosHotkey = chord("m");
  source.settings.commands.push({
    id: "c:r:quicklinks::*::quicklink::=::fixture",
    extensionId: "e:r:quicklinks",
    enabled: true,
    alias: "link",
  });
  const profile = capture(catalog(source, options));
  move.macosHotkey.kind.shortcut.modifiers.reverse();
  assert.deepEqual(checkLauncher(catalog(source, options), profile), []);
  rmSync(join(apps, "Good.app"), { recursive: true });
  mkdirSync(join(apps, "New.app"));
  source.settings.general.showInMenuBar = false;
  delete move.alias;
  source.settings.commands.at(-1).macosHotkey = chord("m");
  source.settings.commands.at(-1).alias = "new-link";
  const issues = checkLauncher(catalog(source, options), profile).join("\n");
  assert.match(issues, /Missing · .*Good.app/);
  assert.match(issues, /Unexpectedly enabled · New/);
  assert.match(issues, /Disabled · Show Raycast in the menu bar/);
  assert.match(issues, /Changed alias · Files · Move.*mv.*unassigned/);
  assert.match(issues, /Changed alias .*link.*new-link/);
  assert.match(issues, /Duplicate hotkey .*Move/);
  assert.doesNotMatch(issues, /Changed hotkey · Files · Move/);
});

test("disabled parent, removed manifest and stale exports cannot pass as installed commands", (t) => {
  const { source, options } = fixture(t);
  source.settings.nodeExtensions[0].enabled = true;
  const profile = capture(catalog(source, options));
  source.settings.nodeExtensions[0].enabled = false;
  assert.ok(
    checkLauncher(catalog(source, options), profile).some((s) =>
      s.includes("Disabled · Files · Rename"),
    ),
  );
  rmSync(join(options.extensionDir, "files"), { recursive: true });
  const inventory = catalog(source, options);
  assert.ok(
    checkLauncher(inventory, profile).some((s) =>
      s.includes("Missing · local:me/files/rename"),
    ),
  );
  assert.ok(!capture(inventory).allow.includes("extension:e:n:me/files"));
});

test("provider checks run once for enabled and approved Files commands and respect exported preferences", async (t) => {
  const { source, options } = fixture(t);
  const path = join(options.extensionDir, "files", "package.json");
  writeFileSync(
    path,
    JSON.stringify({
      name: "raytchet-files",
      author: "otherhours",
      commands: [{ name: "rename-files" }, { name: "organize-folder" }],
    }),
  );
  const id = "e:n:otherhours/raytchet-files";
  const meta = {
    renameProvider: "ollama",
    renameModel: "qwen-test",
    openaiKey: "PRIVATE_FIXTURE",
  };
  source.settings.nodeExtensions.push({ id, enabled: true, meta });
  const inventory = catalog(source, options);
  const profile = capture(inventory);
  let calls = 0;
  const provider = async (p) => {
    assert.deepEqual(p, { renameModel: "qwen-test", renameProvider: "ollama" });
    calls++;
  };
  assert.deepEqual(await checkDependencies(inventory, profile, { provider }), {
    findings: [],
    unverified: [],
  });
  await checkDependencies(inventory, { allow: [] }, { provider });
  source.settings.nodeExtensions.at(-1).enabled = false;
  await checkDependencies(catalog(source, options), profile, { provider });
  assert.equal(calls, 1);
  meta.renameProvider = "openai";
  source.settings.nodeExtensions.at(-1).enabled = true;
  const report = await checkDependencies(catalog(source, options), profile, {
    provider: async () => {
      throw new ProviderError("Set an OpenAI API key in Files preferences.");
    },
  });
  assert.equal(report.findings.length, 0);
  assert.match(report.unverified[0], /Verify the OpenAI key/);
});

test("capture ignores unregistered scripts, check detects an approved script that vanishes", async (t) => {
  const { source, options, dir } = fixture(t);
  const path = join(dir, "open-atlas.sh");
  writeFileSync(
    path,
    "# @raycast.schemaVersion 1\n# @raycast.title Open Atlas\n# @raycast.packageName Raytchet\n",
  );
  options.scriptRoots = [dir];
  const id = "c:r:script-commands::*::scriptCommand::=::" + path;
  source.settings.commands.push({
    id,
    extensionId: "e:r:script-commands",
    enabled: true,
    alias: "atlas",
  });
  const inventory = catalog(source, options);
  const profile = capture(inventory);
  const report = await checkDependencies(inventory, profile, {
    atlasReady: () => false,
  });
  assert.match(report.findings[0], /Open Atlas/);
  const deregistered = catalog(source, { ...options, scriptRoots: [] });
  assert.ok(
    checkLauncher(deregistered, profile).some((s) =>
      s.includes("Missing · open-atlas.sh"),
    ),
  );
  assert.equal(
    await checkDependencies(deregistered, profile, {
      atlasReady: () => assert.fail(),
    }).then((r) => r.findings.length),
    0,
  );
});

test("only active bindings can collide, and explicit macOS null supersedes a legacy hotkey", (t) => {
  const { source, options } = fixture(t);
  source.settings.nodeExtensions[0].enabled = true;
  const move = source.settings.commands[0];
  move.hotkey = chord("m");
  move.macosHotkey = null;
  source.settings.commands.push({
    id: "c:n:me/files::-::rename",
    extensionId: move.extensionId,
    enabled: true,
    alias: "MV",
    hotkey: chord("m"),
  });
  const inventory = catalog(source, options);
  const profile = capture(inventory);
  const findings = checkLauncher(inventory, profile);
  assert.equal(findings.length, 1);
  assert.match(findings[0], /Duplicate alias/);
  assert.ok(!profile.bindings.find((b) => b.item.endsWith("/move")).hotkey);
});

test("checks the launcher hotkey for drift and collisions with active commands", (t) => {
  const { source, options } = fixture(t);
  source.settings.nodeExtensions[0].enabled = true;
  source.settings.general.globalHotkey = chord("r");
  const profile = capture(catalog(source, options));
  source.settings.general.globalHotkey = chord("m");
  source.settings.commands[0].macosHotkey = chord("m");
  const report = checkLauncher(catalog(source, options), profile).join("\n");
  assert.match(report, /Changed launcher hotkey/);
  assert.match(report, /Duplicate hotkey .*Open Raycast/);
});
