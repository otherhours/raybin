import { mkdtemp, mkdir, writeFile, copyFile, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CleanupStore } from '../store.mjs';

export async function fixture(options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'raybin-cleanup-test-'));
  const folder = join(directory, 'Images');
  const trash = join(directory, 'Test Trash');
  await mkdir(folder); await mkdir(trash);
  const contents = Buffer.from('fixture-image-one');
  await writeFile(join(folder, '01 reference.png'), contents);
  await writeFile(join(folder, '02 reference copy.png'), contents);
  await writeFile(join(folder, '03 receipt.jpg'), 'fixture-receipt');
  await writeFile(join(folder, 'notes.txt'), 'not an image');
  const preview = async (source, destination) => { await copyFile(source, destination); return { width: 800, height: 600 }; };
  const analyzer = async (_session, images) => images.map(item => ({ id: item.id, suggestion: item.duplicateOf ? 'trash' : 'keep', reason: item.duplicateOf ? 'Exact extra duplicate.' : 'A useful reference.', category: 'Reference', observations: ['A coastal color study.'], uncertainty: 'Its usefulness depends on your current projects.', preferenceMatch: '' }));
  const mover = async (request, onResult) => {
    for (const item of request.items) {
      const destination = request.action === 'trash' ? join(trash, item.id) : item.destination;
      try { await rename(item.path, destination); await onResult({ id: item.id, destination }); }
      catch (error) { await onResult({ id: item.id, error: error.message }); }
    }
  };
  const store = await CleanupStore.open({ directory: join(directory, 'Review'), preview, analyzer, mover, ...options });
  return { directory, folder, trash, store };
}
