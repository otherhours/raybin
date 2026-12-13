import { lstat, readdir, realpath } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { extract } from "../content";
import {
  excludedLayoutDirectory,
  isLayoutFile,
  isLayoutFolder,
} from "../layout-paths";
import { isSafeRelativePath } from "./sanitize";
import type { FileEntry } from "./types";

export type WalkOptions = {
  folderPath: string;
  recursive?: boolean;
  layout?: boolean;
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
    layout,
    includeHidden,
    maxFiles = 50,
    selected,
    previewBytes = 0,
    signal,
  } = options;
  const folder = await realpath(options.folderPath);
  if (
    layout &&
    (folder.split("/").some(excludedLayoutDirectory) ||
      (await lstat(options.folderPath)).isSymbolicLink())
  )
    throw new Error(
      "Choose a folder outside packages, dependencies and Git metadata, without a symbolic link.",
    );
  const device = layout ? (await lstat(folder)).dev : undefined;
  const folders: string[] = [];
  const entries: string[] = [];
  if (selected) {
    for (const name of new Set(selected)) {
      if (
        !isSafeRelativePath(name) ||
        dirname(name) !== "." ||
        (layout && !isLayoutFile(name))
      )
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
      if (layout && (await lstat(path)).dev !== device)
        throw new Error("A folder changed volumes. Refresh the file list.");
      const children = await readdir(path, { withFileTypes: true });
      for (const child of children) {
        if (
          child.name === "Thumbs.db" ||
          child.name === ".DS_Store" ||
          (!includeHidden && child.name.startsWith("."))
        )
          continue;
        const name = join(dir, child.name);
        if (child.isFile()) {
          if (layout ? isLayoutFile(name) : isSafeRelativePath(name))
            entries.push(name);
          continue;
        }
        if (!child.isDirectory()) continue;
        if (layout) {
          if (!isLayoutFolder(name)) continue;
          signal?.throwIfAborted();
          const subfolder = join(folder, name);
          const info = await lstat(subfolder);
          if (
            !info.isDirectory() ||
            info.dev !== device ||
            (await realpath(subfolder)) !== subfolder
          )
            continue;
          folders.push(name);
          if (folders.length > 200)
            throw new Error(
              "More than 200 folders. Choose a smaller folder or turn off subfolders.",
            );
        } else if (
          [".git", "node_modules"].includes(child.name) ||
          /\.(app|bundle|photoslibrary)$/i.test(child.name)
        ) {
          continue;
        }
        if (recursive) pending.push(name);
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
    if (!info.isFile() || (layout && info.dev !== device))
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
  return {
    files,
    folders: folders.sort(),
    omitted: entries.length - files.length,
  };
}

export async function listFiles(options: WalkOptions) {
  return (await scanFiles({ previewBytes: 400, ...options })).files;
}
