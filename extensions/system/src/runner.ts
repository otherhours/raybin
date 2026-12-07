import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export function sshArguments(host: string) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/.test(host)) {
    throw new Error("Set a valid SSH alias in System preferences.");
  }
  return [
    "-T",
    "-o",
    "BatchMode=yes",
    "-o",
    "StrictHostKeyChecking=yes",
    "-o",
    "ConnectTimeout=8",
    host,
    "/bin/sh -s",
  ];
}

export function parseReport(output: string) {
  const [marker, hostname, state, version, disk, pending, ...extra] = output
    .trimEnd()
    .split(/\r?\n/);
  if (
    marker !== "raytchet-system-runner-v1" ||
    !hostname ||
    !state ||
    !version ||
    !disk ||
    !/^(?:\d+|unavailable)$/.test(pending ?? "") ||
    extra.length
  ) {
    throw new Error("The host returned an incomplete runner report.");
  }
  return { hostname, state, version, disk, pending };
}

export async function readRunner(
  host: string,
  assets: string,
  signal: AbortSignal,
) {
  const args = sshArguments(host);
  const probe = await readFile(join(assets, "runner-report.sh"), "utf8");
  const output = await new Promise<string>((resolve, reject) => {
    const process = execFile(
      "/usr/bin/ssh",
      args,
      { timeout: 25000, maxBuffer: 65536, signal },
      (error, stdout, stderr) =>
        error
          ? reject(new Error(stderr.trim() || error.message))
          : resolve(stdout),
    );
    process.stdin?.on("error", () => {
      /* execFile reports a closed connection. */
    });
    process.stdin?.end(probe);
  });
  return parseReport(output);
}
