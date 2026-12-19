import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

export function moveInvocation() {
  return {
    command: '/usr/bin/swift',
    args: [
      '-module-cache-path',
      join(tmpdir(), 'raybin-cleanup-swift-cache'),
      fileURLToPath(new URL('./trash.swift', import.meta.url)),
    ],
  };
}

export async function systemMove(request, onResult) {
  if (process.platform !== 'darwin') throw new Error('Moving images to Trash requires macOS.');
  const invocation = moveInvocation();
  const child = spawn(invocation.command, invocation.args, {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let errors = '';
  child.stderr.on('data', chunk => { errors = (errors + chunk).slice(-4000); });
  const finished = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', code => code === 0 ? resolve() : reject(new Error(errors.trim() || 'macOS could not complete the move.')));
  });
  // Consume the rejection while the line reader is still draining stdout.
  finished.catch(() => {});
  child.stdin.on('error', () => {});
  child.stdin.end(JSON.stringify(request));
  for await (const line of createInterface({ input: child.stdout })) {
    if (line.trim()) await onResult(JSON.parse(line));
  }
  await finished;
}
