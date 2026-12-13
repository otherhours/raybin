import { lstatSync, mkdirSync, realpathSync, rmdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { isLayoutFile, isLayoutFolder } from "./layout-paths";
import type { RenameProposal } from "./rename/types";

type Identity = { dev: string; ino: string };
export type Layout = {
  // null means the path was absent at review. Fill in its identity on creation.
  parents: Record<string, Identity | null>;
  create: string[];
};

function identity(root: string, name: string, device: string) {
  const path = join(root, name);
  const info = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (!info) return null;
  if (
    !info.isDirectory() ||
    String(info.dev) !== device ||
    realpathSync(path).normalize() !== path.normalize()
  )
    throw new Error(
      "Use regular folders on the selected volume. A path is occupied, linked or unavailable.",
    );
  return { dev: String(info.dev), ino: String(info.ino) };
}

function unchanged(left: Identity | null, right: Identity | null) {
  return left?.dev === right?.dev && left?.ino === right?.ino;
}

function ancestors(path: string) {
  const result: string[] = [];
  for (let dir = dirname(path); dir !== "."; dir = dirname(dir))
    result.unshift(dir);
  return result;
}

const key = (path: string) => path.normalize().toLowerCase();

// Check each component in order, before probing a target or creating anything.
// Edits can introduce a destination but must not re-baseline a replaced folder.
export function inspectLayout(
  root: string,
  rows: RenameProposal[],
  previous?: Layout,
): Layout {
  const device = String(lstatSync(root, { bigint: true }).dev);
  const parents: Layout["parents"] = Object.create(null);
  const spellings = new Set<string>();
  const targets = new Set(rows.map((row) => key(row.to)));
  const sources = new Set<string>();
  for (const { from, to } of rows) {
    if (
      !isLayoutFile(from) ||
      !isLayoutFile(to) ||
      !isLayoutFolder(dirname(to)) ||
      basename(from) !== basename(to) ||
      sources.has(key(from))
    )
      throw new Error(
        "Invalid layout. Each file must keep its original name and appear once.",
      );
    sources.add(key(from));
    for (const dir of [...ancestors(from), ...ancestors(to)]) {
      if (Object.hasOwn(parents, dir)) continue;
      const alias = key(dir);
      if (targets.has(alias) || spellings.has(alias))
        throw new Error(
          "A folder conflicts with another proposed path. Use distinct names.",
        );
      spellings.add(alias);
      const id = identity(root, dir, device);
      if (
        previous &&
        Object.hasOwn(previous.parents, dir) &&
        !unchanged(previous.parents[dir], id)
      )
        throw new Error("A reviewed folder changed. Create a new preview.");
      parents[dir] = id;
    }
  }
  return { parents, create: [] };
}

// Exclusions and conflicts should never leave behind unused directories.
export function plannedFolders(layout: Layout, rows: RenameProposal[]) {
  const needed = new Set(rows.flatMap((row) => ancestors(row.to)));
  const create = [...needed].filter((name) => layout.parents[name] === null);
  if (create.length > 200)
    throw new Error(
      "The layout needs over 200 new folders. Ask for fewer groups or lower the file limit.",
    );
  return create;
}

export function checkLayoutParents(
  root: string,
  rootId: Identity,
  layout: Layout,
  name: string,
) {
  for (const parent of ["", ...ancestors(name)]) {
    const expected = parent ? layout.parents[parent] : rootId;
    if (!expected || !unchanged(expected, identity(root, parent, rootId.dev)))
      throw new Error(
        "A reviewed parent folder changed. Restore it before continuing.",
      );
  }
}

export function createFolders(
  root: string,
  rootId: Identity,
  layout: Layout,
  persist: () => void,
) {
  for (const dir of layout.create) {
    if (!isLayoutFolder(dir) || layout.parents[dir] !== null)
      throw new Error("Invalid folder creation in the saved plan.");
    checkLayoutParents(root, rootId, layout, dir);
    // No recursive mkdir. An entry that appeared after preview must stop apply.
    mkdirSync(join(root, dir));
    const id = identity(root, dir, rootId.dev);
    if (!id) throw new Error("A new destination folder disappeared.");
    layout.parents[dir] = id;
    persist();
  }
}

export function removeEmptyFolders(
  root: string,
  rootId: Identity,
  layout: Layout,
) {
  for (const dir of [...layout.create].reverse()) {
    if (!isLayoutFolder(dir)) continue;
    try {
      checkLayoutParents(root, rootId, layout, dir);
      const expected = layout.parents[dir];
      if (expected && unchanged(expected, identity(root, dir, rootId.dev)))
        rmdirSync(join(root, dir));
    } catch {
      // Nonempty, replaced or unavailable folders belong to the user.
    }
  }
}
