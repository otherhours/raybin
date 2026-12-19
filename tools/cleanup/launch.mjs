import { fork, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

export async function openBrowser(url) {
  await promisify(execFile)(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { timeout: 15000 });
}

function waitFor(worker, type, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const done = (error, value) => {
      clearTimeout(timer); worker.off('message', message); worker.off('exit', exited); worker.off('error', failed);
      error ? reject(error) : resolve(value);
    };
    const message = value => {
      if (value?.type === 'error') done(new Error(value.error));
      else if (value?.type === type) done(null, value);
    };
    const exited = () => done(new Error('Desktop Cleanup stopped before launch completed.'));
    const failed = error => done(error);
    const timer = setTimeout(() => done(new Error('Desktop Cleanup did not start in time.')), timeoutMs);
    worker.on('message', message); worker.once('exit', exited); worker.once('error', failed);
  });
}

export async function launchBackground({ folder, noOpen = false, port = 51556, env = process.env } = {}, { opener = openBrowser } = {}) {
  let running;
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/launch`, { signal: AbortSignal.timeout(1000), redirect: 'error' });
    const result = await response.json();
    if (response.ok && result.app === 'raybin-cleanup') running = result;
  } catch { /* Start a new service. */ }
  if (running) {
    if (running.demo) throw new Error('Close the demo service before opening a live review.');
    if (folder) {
      const url = new URL(running.url), parameters = new URLSearchParams(url.hash.slice(1));
      parameters.set('folder', folder); url.hash = parameters.toString(); running.url = String(url);
    }
    if (!noOpen) await opener(running.url);
    return running;
  }
  const worker = fork(fileURLToPath(new URL('./cleanup.mjs', import.meta.url)), ['--serve', '--port', String(port), ...(folder ? ['--folder', folder] : [])], {
    detached: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], execArgv: [], env,
  });
  try {
    const { url } = await waitFor(worker, 'ready');
    if (!noOpen) await opener(url);
    const retained = waitFor(worker, 'retained'); worker.send({ type: 'retain' }); await retained;
    worker.disconnect(); worker.unref(); return { url, pid: worker.pid };
  } catch (error) { worker.kill(); worker.unref(); throw error; }
}
