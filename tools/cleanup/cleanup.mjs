import { CleanupStore } from './store.mjs';
import { startServer } from './server.mjs';
import { launchBackground, openBrowser } from './launch.mjs';
import { resolveValue } from '../../lib/config.mjs';
import { findCodex } from './codex.mjs';

export function parseArgs(args) {
  const options = { port: 0, folder: undefined, noOpen: false, background: false, serve: false, check: false };
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--check') options.check = true;
    else if (arg === '--no-open') options.noOpen = true;
    else if (arg === '--background') options.background = true;
    else if (arg === '--serve') options.serve = true;
    else if (arg === '--port') {
      const value = args[++index];
      if (!/^\d+$/.test(value || '') || Number(value) > 65535) throw new Error('Choose a port from 0 to 65535.');
      options.port = Number(value);
    } else if (arg === '--folder') {
      if (!args[index + 1] || args[index + 1].startsWith('--')) throw new Error('Pass a folder after --folder.');
      options.folder = args[++index];
    } else if (!arg.startsWith('-') && !options.folder) options.folder = arg;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (options.background && options.serve) throw new Error('Choose one launch mode.');
  return options;
}

if (process.argv[1]?.endsWith('/cleanup.mjs')) {
  let service;
  try {
    const options = parseArgs(process.argv.slice(2));
    const configuredPort = Number(resolveValue('cleanup.port', { defaultValue: '51556' })) || 51556;
    const configuredFolder = resolveValue('cleanup.defaultTargetDir', { expandHome: true }) || undefined;
    const configuredIdle = Number(resolveValue('cleanup.idleMinutes', { defaultValue: '30' })) || 30;
    if (options.help) {
      console.log('cleanup.mjs [folder] [--no-open] [--background] [--check]\nOpen Desktop Cleanup, scan images, optionally request Codex suggestions, and move approved items to Trash.');
    } else if (options.check) {
      const home = resolveValue('cleanup.homeDir', { envVar: 'RAYBIN_CLEANUP_HOME', expandHome: true }) || 'default(~/.local/state/raybin/cleanup)';
      const codex = await findCodex();
      console.log(`homeDir=${home}`);
      console.log(`defaultTargetDir=${configuredFolder || 'unset'}`);
      console.log(`port=${configuredPort}`);
      console.log(`idleMinutes=${configuredIdle}`);
      console.log(`codex=${codex || 'missing'}`);
    } else if (options.background) {
      const { url } = await launchBackground({
        ...options,
        folder: options.folder || configuredFolder,
        port: options.port || configuredPort,
      });
      console.log(options.noOpen ? `Desktop Cleanup: ${url}` : 'Desktop Cleanup opened in your browser. You can close this terminal.');
    } else {
      if (options.serve && !process.send) throw new Error('Use --background to start an independent review.');
      let retained = false;
      if (options.serve) {
        process.on('message', message => { if (message?.type === 'retain') { retained = true; process.send({ type: 'retained' }); } });
        process.once('disconnect', () => { if (!retained) { service?.server.closeAllConnections(); service?.server.close(); } });
      }
      const store = await CleanupStore.open();
      service = await startServer(store, {
        port: options.port,
        initialFolder: options.folder || configuredFolder,
        idleTimeoutMs: configuredIdle * 60 * 1000,
      });
      const stop = () => { store.cancel(); service.server.closeAllConnections(); service.server.close(); if (process.connected) process.disconnect(); };
      process.once('SIGINT', stop); process.once('SIGTERM', stop);
      if (options.serve) process.send({ type: 'ready', url: service.url });
      else {
        console.log(`Desktop Cleanup: ${service.url}`);
        if (!options.noOpen) await openBrowser(service.url);
      }
    }
  } catch (error) {
    service?.server.close();
    if (process.connected) process.send({ type: 'error', error: error.message }, () => process.disconnect());
    else console.error(error.message);
    process.exitCode = 1;
  }
}
