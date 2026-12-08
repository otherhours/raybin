import { lstat, readdir, realpath } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { extract } from "../content";
import { isSafeRelativePath } from "./sanitize";
import type { FileEntry } from "./types";

export type WalkOptions = {
  folderPath: string;
  recursive?: boolean;
  includeHidden?: boolean;
  maxFiles?: number;
  selected?: string[];
  previewBytes?: number;
  helper?: string;
  signal?: AbortSignal;
};

export async function scanFiles(options: WalkOptions) {
  const {
    recursive,
    includeHidden,
    maxFiles = 50,
    selected,
    previewBytes = 0,
    signal,
  } = options;
  const folder = await realpath(options.folderPath);
  const entries: string[] = [];
  if (selected) {
    for (const name of new Set(selected)) {
      if (!isSafeRelativePath(name) || dirname(name) !== ".")
        throw new Error("Choose files from one folder.");
      entries.push(name);
    }
  } else {
    const pending = [""];
    while (pending.length) {
      signal?.throwIfAborted();
      const dir = pending.pop()!;
      const path = join(folder, dir);
      if ((await realpath(path)) !== path) continue;
      const children = await readdir(path, { withFileTypes: true });
      for (const child of children) {
        if (
          child.name === "Thumbs.db" ||
          child.name === ".DS_Store" ||
          (!includeHidden && child.name.startsWith("."))
        )
          continue;
        const name = join(dir, child.name);
        if (child.isFile() && isSafeRelativePath(name)) entries.push(name);
        else if (
          recursive &&
          child.isDirectory() &&
          ![".git", "node_modules"].includes(child.name) &&
          !/\.(app|bundle|photoslibrary)$/i.test(child.name)
        )
          pending.push(name);
      }
    }
  }
  entries.sort((a, b) => a.localeCompare(b));
  const files: FileEntry[] = [];
  for (const relative of entries.slice(0, maxFiles)) {
    signal?.throwIfAborted();
    const path = join(folder, relative);
    if ((await realpath(dirname(path))) !== dirname(path))
      throw new Error("A selected folder changed. Choose it again.");
    const info = await lstat(path);
    if (!info.isFile())
      throw new Error(
        "Choose regular files. A selected entry changed or is a link.",
      );
    const excerpt = previewBytes
      ? await extract(path, previewBytes, options.helper, signal)
      : {};
    files.push({
      path,
      relative,
      name: basename(path),
      ext: extname(path).toLowerCase(),
      size: info.size,
      preview: excerpt.text,
      issue: excerpt.issue,
    });
  }
  return { files, omitted: entries.length - files.length };
}

export async function listFiles(options: WalkOptions) {
  return (await scanFiles({ previewBytes: 400, ...options })).files;
}
