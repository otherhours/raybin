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
