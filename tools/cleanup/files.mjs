import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readdir, realpath, stat, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const extensions = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.heic', '.heif', '.tif', '.tiff', '.bmp']);
export const defaultFolder = () => join(homedir(), 'Desktop');

export function inside(root, path) {
  const rel = relative(root, path);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`));
}

export async function folderPath(input) {
  if (typeof input !== 'string' || !input.trim()) throw new Error('Choose a folder to scan.');
  const path = input.startsWith('~/') ? join(homedir(), input.slice(2)) : resolve(input);
  const root = await realpath(path);
  if (!(await stat(root)).isDirectory()) throw new Error('Choose a folder, rather than a file.');
  return root;
}

export async function findImages(root, { recursive = false, limit = 5000, signal } = {}) {
  const paths = [], warnings = [];
  let truncated = false;
  async function walk(dir) {
    signal?.throwIfAborted();
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); }
    catch (error) { warnings.push(`${relative(root, dir) || root}: ${error.message}`); return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      signal?.throwIfAborted();
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory() && recursive) await walk(path);
      else if (entry.isFile() && extensions.has(extname(entry.name).toLowerCase())) {
        if (paths.length >= limit) { truncated = true; return; }
        paths.push(path);
      }
      if (truncated) return;
    }
  }
  await walk(root);
  if (truncated) warnings.push(`Showing the first ${limit} images. Scan a smaller folder to review the rest.`);
  return { paths, warnings };
}

export async function hashFile(path, signal) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path, { signal })) hash.update(chunk);
  return hash.digest('hex');
}

export function fingerprint(info) {
  return { dev: info.dev, ino: info.ino, size: info.size, mtimeMs: info.mtimeMs };
}

export function sameFile(a, b) {
  return ['dev', 'ino', 'size', 'mtimeMs'].every(key => a[key] === b[key]);
}

export async function makePreview(source, destination, { signal } = {}) {
  if (process.platform !== 'darwin') throw new Error('Image previews require macOS.');
  await run('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80', '-Z', '1600', source, '--out', destination], { signal, timeout: 45000 });
  const { stdout } = await run('/usr/bin/sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', destination], { signal, timeout: 10000 });
  return {
    width: Number(stdout.match(/pixelWidth:\s*(\d+)/)?.[1]) || null,
    height: Number(stdout.match(/pixelHeight:\s*(\d+)/)?.[1]) || null,
  };
}

export async function inspectImage(root, path, previews, { preview = makePreview, signal } = {}) {
  const before = await lstat(path);
  if (!before.isFile() || before.isSymbolicLink() || !inside(root, await realpath(path))) throw new Error('Image is no longer a regular file in the chosen folder.');
  const id = randomUUID();
  const item = {
    id, name: relative(root, path), path, ...fingerprint(before),
    modified: before.mtime.toISOString(), hash: await hashFile(path, signal),
    preview: `${id}.jpg`, suggestion: null, reason: '', category: '', decision: null,
    duplicateOf: null, trashedPath: null, error: null,
  };
  if (before.size > 100 * 1024 * 1024) item.error = 'Image exceeds the 100 MB preview limit.';
  else {
    try { Object.assign(item, await preview(path, join(previews, item.preview), { signal })); }
    catch (error) { signal?.throwIfAborted(); item.error = `Preview unavailable: ${error.message}`; }
  }
  if (!sameFile(item, await lstat(path))) throw new Error('Image changed while it was being scanned. Scan again.');
  return item;
}

export async function verifyOriginal(session, item) {
  if (!inside(session.root, item.path) || !inside(session.root, await realpath(dirname(item.path)))) throw new Error(`${item.name}: folder location changed. Scan again.`);
  const current = await lstat(item.path);
  if (!current.isFile() || current.isSymbolicLink() || !sameFile(item, current) || await hashFile(item.path) !== item.hash) {
    throw new Error(`${item.name}: file changed since the scan. Scan again before moving it.`);
  }
}

export async function chooseFolder() {
  if (process.platform !== 'darwin') throw new Error('Enter the folder path in the field.');
  const { stdout } = await run('/usr/bin/osascript', ['-e', 'POSIX path of (choose folder with prompt "Choose images to review with Raybin")'], { timeout: 120000 });
  return stdout.trim();
}

export async function privateDirectory(path) { await mkdir(path, { recursive: true, mode: 0o700 }); }
