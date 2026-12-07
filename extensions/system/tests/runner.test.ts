import assert from "node:assert/strict";
import test from "node:test";
import { parseReport, sshArguments } from "../src/runner";

test("reads a complete report and preserves an unavailable package count", () => {
  const report = parseReport(
    "raytchet-system-runner-v1\nhost\nactive\n18.0\n8G free\nunavailable\n",
  );
  assert.equal(report.pending, "unavailable");
  assert.equal(report.state, "active");
  assert.throws(() => parseReport("login banner\n" + report.hostname));
});
test("SSH accepts an alias and rejects options and shell fragments", () => {
  assert.ok(sshArguments("my-runner").includes("my-runner"));
  for (const host of ["-X", "host;echo", "user@host", ""])
    assert.throws(() => sshArguments(host));
});
