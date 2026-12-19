import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { lstat, realpath } from 'node:fs/promises';
import { dirname } from 'node:path';
import { defaultFolder, folderPath, findImages, inspectImage, privateDirectory, verifyOriginal, inside, hashFile } from './files.mjs';
import { analyzeBatch, findCodex } from './codex.mjs';
import { systemMove } from './moves.mjs';
import { resolveValue } from '../../lib/config.mjs';
import { FeedbackMemory } from './memory.mjs';

const choices = new Set(['keep', 'trash', 'unsure']);
const atomic = (path, value) => {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 }); renameSync(tmp, path);
};

export class CleanupStore {
  constructor(directory, options = {}) {
    this.directory = directory; this.options = options; this.session = null;
    this.job = null; this.busy = false; this.controller = null;
    this.memory = new FeedbackMemory(directory);
  }

  static async open(options = {}) {
    const stateHome = process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state');
    const configured = resolveValue('cleanup.homeDir', { envVar: 'RAYBIN_CLEANUP_HOME', expandHome: true });
    const directory = options.directory || configured || join(stateHome, 'raybin', 'cleanup');
    await privateDirectory(directory);
    const store = new CleanupStore(directory, options);
    try {
      const { id } = JSON.parse(readFileSync(join(directory, 'latest.json'), 'utf8'));
      if (/^[a-f0-9-]+$/.test(id)) {
        store.session = JSON.parse(readFileSync(join(directory, id, 'session.json'), 'utf8'));
        store.session.directory = join(directory, id);
      }
    } catch { /* First launch or an unavailable previous session. */ }
    return store;
  }

  save() { if (this.session) atomic(join(this.session.directory, 'session.json'), this.session); }

  async snapshot() {
    const session = this.session;
    return {
      defaultFolder: defaultFolder(), codexAvailable: Boolean(await findCodex()), busy: this.busy, job: this.job, learning: this.memory.summary(),
      session: session && {
        id: session.id, root: session.root, recursive: session.recursive, instructions: session.instructions,
        warnings: session.warnings, created: session.created, journal: join(session.directory, 'moves.jsonl'),
        canUndo: session.items.some(item => session.lastBatch?.includes(item.id) && item.trashedPath),
        items: session.items.map(({ id, name, size, modified, width, height, suggestion, reason, category, observations, uncertainty, preferenceMatch, decision, decisionNote, duplicateOf, trashedPath, error, preview }) => ({
          id, name, size, modified, width, height, suggestion, reason, category, observations, uncertainty, preferenceMatch, decision, decisionNote, duplicateOf, trashed: Boolean(trashedPath), error,
          previewAvailable: existsSync(join(session.directory, 'previews', preview)),
        })),
      },
    };
  }

  start(type, action) {
    if (this.busy) throw new Error('Wait for the current operation to finish, or stop the analysis.');
    this.busy = true; this.controller = new AbortController();
    this.job = { type, done: 0, total: 0, message: '', error: null };
    this.pending = (async () => {
      try { await action(this.controller.signal); this.job.message ||= 'Finished.'; }
      catch (error) { this.job.error = error.message; }
      finally {
        this.busy = false; this.controller = null;
        try { this.save(); } catch (error) { this.job.error = `Could not save this review: ${error.message}`; }
      }
    })();
    return this.pending;
  }

  async scan(input, recursive = false) {
    if (this.busy) throw new Error('Wait for the current operation to finish.');
    this.busy = true;
    let root, id, directory;
    try {
      root = await folderPath(input);
      id = randomUUID(); directory = join(this.directory, id);
      await privateDirectory(join(directory, 'previews'));
      this.session = { id, root, directory, recursive: Boolean(recursive), created: new Date().toISOString(), instructions: '', warnings: [], items: [], lastBatch: [] };
      this.save(); atomic(join(this.directory, 'latest.json'), { id });
    } finally { this.busy = false; }
    this.start('scan', async signal => {
      const { paths, warnings } = await findImages(root, { recursive, signal });
      this.session.warnings.push(...warnings); this.job.total = paths.length;
      const hashes = new Map();
      for (const path of paths) {
        signal.throwIfAborted();
        try {
          const item = await inspectImage(root, path, join(directory, 'previews'), { preview: this.options.preview, signal });
          if (hashes.has(item.hash)) item.duplicateOf = hashes.get(item.hash);
          else hashes.set(item.hash, item.id);
          this.session.items.push(item);
        } catch (error) { signal.throwIfAborted(); this.session.warnings.push(`${path}: ${error.message}`); }
        this.job.done++;
        if (this.job.done % 20 === 0) this.save();
      }
      this.job.message = `${this.session.items.length} images ready to review.`;
    });
  }

  analyze(instructions = '') {
    if (!this.session) throw new Error('Scan a folder first.');
    if (typeof instructions !== 'string' || instructions.length > 8000) throw new Error('Keep your preferences under 8,000 characters.');
    return this.start('analyze', async signal => {
      this.session.instructions = instructions; this.save();
      const images = this.session.items.filter(item => !item.trashedPath && !item.error && !item.decision);
      this.job.total = images.length;
      const analyzer = this.options.analyzer || analyzeBatch;
      for (let index = 0; index < images.length; index += 8) {
        signal.throwIfAborted();
        const batch = images.slice(index, index + 8);
        const results = await analyzer(this.session, batch, instructions, { signal, feedback: this.memory.context(batch) });
        signal.throwIfAborted();
        for (const row of results) {
          const item = batch.find(image => image.id === row.id);
          if (!item) throw new Error('Review returned an unknown image.');
          item.suggestion = row.suggestion; item.reason = row.reason; item.category = row.category;
          item.observations = row.observations || []; item.uncertainty = row.uncertainty || ''; item.preferenceMatch = row.preferenceMatch || '';
        }
        this.job.done += batch.length; this.save();
      }
      this.job.message = images.length ? 'Suggestions are ready. Your choices take priority.' : 'No undecided images to analyze. Reset a choice to include it again.';
    });
  }

  mark(ids, decision, { source = 'manual', note } = {}) {
    if (this.busy) throw new Error('Wait for the current operation to finish.');
    if (decision !== null && !choices.has(decision)) throw new Error('Choose Keep, Trash, or Unsure.');
    if (!['manual', 'suggestion'].includes(source)) throw new Error('Invalid choice source.');
    if (note !== undefined && (typeof note !== 'string' || note.length > 500 || ids?.length !== 1 || !decision)) throw new Error('Add a note of up to 500 characters to one reviewed image.');
    const items = this.getItems(ids);
    for (const item of items) {
      if (item.trashedPath) throw new Error('Restore this image before changing its choice.');
      if (source === 'suggestion' && item.suggestion !== decision) throw new Error('This suggestion has changed. Refresh before accepting it.');
    }
    for (const item of items) {
      item.decision = decision; item.decisionSource = decision ? source : null;
      item.decisionNote = decision ? (note ?? item.decisionNote ?? '') : '';
      this.memory.remember(item, decision, { source, note: item.decisionNote });
    }
    this.memory.save();
    this.save();
  }

  learning(options) {
    if (this.busy) throw new Error('Wait for the current operation to finish.');
    this.memory.configure(options);
  }

  getItems(ids) {
    if (!this.session || !Array.isArray(ids) || ids.length === 0 || ids.length > 5000 || new Set(ids).size !== ids.length) throw new Error('Choose images from the current review.');
    return ids.map(id => {
      const item = this.session.items.find(image => image.id === id);
      if (!item) throw new Error('An image is no longer in the current review.');
      return item;
    });
  }

  move(ids) {
    const items = this.getItems(ids);
    if (items.some(item => item.decision !== 'trash' || item.trashedPath)) throw new Error('Only images you have explicitly marked Trash can be moved.');
    return this.start('trash', async () => {
      const request = [];
      this.session.lastBatch = [];
      for (const item of items) {
        try {
          await verifyOriginal(this.session, item);
          request.push({ id: item.id, path: item.path, ino: item.ino, size: item.size, mtimeMs: item.mtimeMs });
        } catch (error) { item.error = error.message; }
      }
      await this.performMove('trash', request);
    });
  }

  undo() {
    if (!this.session) throw new Error('There is no cleanup to undo.');
    const items = this.session.items.filter(item => this.session.lastBatch?.includes(item.id) && item.trashedPath);
    if (!items.length) throw new Error('There is no cleanup to undo.');
    return this.start('restore', async () => {
      const requests = [];
      for (const item of items) {
        try {
          const info = await lstat(item.trashedPath);
          if (!info.isFile() || info.isSymbolicLink() || await hashFile(item.trashedPath) !== item.hash) throw new Error('The file in Trash has changed or is unavailable.');
          if (!inside(this.session.root, await realpath(dirname(item.path)))) throw new Error('The original folder has moved or changed.');
          try { await lstat(item.path); throw new Error('The original filename is occupied. Rename that file before undoing.'); }
          catch (error) { if (error.code !== 'ENOENT') throw error; }
          requests.push({ id: item.id, path: item.trashedPath, destination: item.path });
        } catch (error) { item.error = `${item.name}: ${error.message}`; }
      }
      await this.performMove('restore', requests);
    });
  }

  async performMove(action, items) {
    const journal = join(this.session.directory, 'moves.jsonl');
    appendFileSync(journal, JSON.stringify({ at: new Date().toISOString(), action, status: 'requested', items }) + '\n', { mode: 0o600 });
    this.job.total = items.length;
    if (items.length) await (this.options.mover || systemMove)({ action, root: this.session.root, items }, async result => {
      const item = this.session.items.find(image => image.id === result.id);
      if (!item || !items.some(request => request.id === result.id)) throw new Error('Unknown image in move result.');
      appendFileSync(journal, JSON.stringify({ at: new Date().toISOString(), action, status: result.error ? 'failed' : 'moved', original: item.path, ...result }) + '\n', { mode: 0o600 });
      if (result.error) item.error = result.error;
      else {
        item.trashedPath = action === 'trash' ? result.destination : null;
        item.error = null;
        if (action === 'trash') this.session.lastBatch.push(item.id);
        else {
          item.decision = 'keep'; item.decisionSource = 'manual'; item.decisionNote = 'Restored with Undo cleanup.';
          this.memory.remember(item, 'keep', { note: item.decisionNote }); this.memory.save(); item.suggestion = null;
        }
      }
      this.job.done++; this.save();
    });
    const failures = this.session.items.filter(item => item.error && (action === 'trash' ? item.decision === 'trash' : this.session.lastBatch?.includes(item.id)));
    this.job.message = `${this.job.done} images processed.${failures.length ? ` ${failures.length} could not be moved; check their cards.` : ''}`;
  }

  cancel() {
    if (this.busy && ['scan', 'analyze'].includes(this.job.type)) this.controller.abort(new Error('Stopped. Completed work is saved.'));
  }

  previewPath(id) {
    const item = this.session?.items.find(image => image.id === id);
    if (!item || !/^[a-f0-9-]+\.jpg$/.test(item.preview)) throw new Error('Image is not in this review.');
    const path = join(this.session.directory, 'previews', item.preview);
    if (!existsSync(path)) throw new Error('Preview is unavailable.');
    return path;
  }
}
