import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/upgrade-homebrew.sh", import.meta.url));

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), "raybin brew & logs-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  function stub(name, body) {
    const path = join(home, name);
    writeFileSync(path, "#!/bin/sh\n" + body, { mode: 0o700 });
    return path;
  }
  const brew = stub("brew", `
    echo "$*" >> "$HOME/calls"
    echo "output from $1" >&2
    if [ "$FAIL" = "$1" ]; then exit 42; fi
  `);
  stub("osascript", 'echo "$*" > "$HOME/notification"');
  const run = (args, env = {}) => spawnSync(script, args, {
    encoding: "utf8",
    env: { HOME: home, TMPDIR: home, PATH: home + ":/usr/bin:/bin", ...env },
  });
  return { home, brew, stub, run, read: name => readFileSync(join(home, name), "utf8") };
}

test("hands a one-shot job to launchd without running brew in Raycast", {
  skip: process.platform !== "darwin" && "requires macOS plutil",
}, t => {
  const { home, brew, stub, run, read } = fixture(t);
  stub("launchctl", `
    case "$1" in
      bootstrap)
        [ "$2" = "gui/$(id -u)" ] || exit 2
        if [ "$STATE" ]; then echo "bootstrap failed" >&2; exit 5; fi
        plutil -convert json -o "$HOME/job" "$3" ;;
      print) [ "$STATE" = running ] ;;
      *) exit 2 ;;
    esac
  `);
  const result = run([]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /started/);
  const job = JSON.parse(read("job"));
  assert.equal(job.RunAtLoad, true);
  assert.equal(job.LaunchOnlyOnce, true);
  assert.deepEqual(job.ProgramArguments, [
    "/bin/sh", script, "--run", brew, join(home, "Library/Logs/Raybin/homebrew.log"), "Raybin", "false", "false",
  ]);
  assert.throws(() => read("calls"), { code: "ENOENT" });
  assert.match(run([], { STATE: "running" }).stdout, /already running/);
  const failure = run([], { STATE: "failed" });
  assert.equal(failure.status, 1);
  assert.match(failure.stderr, /bootstrap failed/);
});

for (const fail of ["", "update", "upgrade"]) {
  test(`background worker ${fail ? "stops on failed " + fail : "updates before upgrading"}`, t => {
    const { home, brew, run, read } = fixture(t);
    const result = run(["--run", brew, join(home, "log")], { FAIL: fail });
    assert.equal(result.status, fail ? 42 : 0, result.stderr);
    assert.equal(read("calls"), fail === "update" ? "update\n" : "update\nupgrade\n");
    assert.match(read("log"), /output from update/);
    const message = fail ? `brew ${fail} failed (42)` : "Homebrew upgrade complete";
    assert.ok(read("log").includes(message));
    assert.ok(read("notification").includes(message));
  });
}
