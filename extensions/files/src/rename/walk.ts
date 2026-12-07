import { closeSync, openSync, readSync, statSync } from "fs";
import { basename, extname, join } from "path";
import { readdir } from "node:fs/promises";
import type { FileEntry } from "./types.js";

const TEXT_EXTENSIONS = new Set([
  ".txt",
  ".md",
  ".markdown",
  ".csv",
  ".json",
  ".yml",
  ".yaml",
  ".xml",
  ".html",
  ".htm",
  ".log",
  ".rtf",
]);

const EXCLUDED_DIRECTORIES = new Set(["node_modules", ".git"]);
const EXCLUDED_NAMES = new Set([".DS_Store", "Thumbs.db"]);

export type WalkOptions = {
  folderPath: string;
  recursive?: boolean;
  includeHidden?: boolean;
  maxFiles?: number;
  /** Bytes of UTF-8 preview for text-like files (0 disables). */
  previewBytes?: number;
};

export async function listFiles(options: WalkOptions): Promise<FileEntry[]> {
  const {
    folderPath,
    recursive = false,
    includeHidden = false,
    maxFiles = 50,
    previewBytes = 400,
  } = options;

  const entries: string[] = [];
  const pending = [""];
  while (pending.length > 0) {
    const directory = pending.pop()!;
    const children = await readdir(join(folderPath, directory), {
      withFileTypes: true,
    }).catch(() => []);
    for (const child of children) {
      if (
        EXCLUDED_NAMES.has(child.name) ||
        (!includeHidden && child.name.startsWith("."))
      ) continue;
      const relative = join(directory, child.name);
      if (child.isFile()) {
        entries.push(relative);
      } else if (
        recursive && child.isDirectory() && !EXCLUDED_DIRECTORIES.has(child.name)
      ) {
        pending.push(relative);
      }
    }
  }

  entries.sort((a, b) => a.localeCompare(b));
  const limited = entries.slice(0, maxFiles);
  const files: FileEntry[] = [];

  for (const relative of limited) {
    const abs = join(folderPath, relative);
    let size = 0;
    try {
      size = statSync(abs).size;
    } catch {
      continue;
    }
    const name = basename(abs);
    const ext = extname(name).toLowerCase();
    const entry: FileEntry = { path: abs, relative, name, ext, size };
    if (previewBytes > 0 && TEXT_EXTENSIONS.has(ext) && size > 0) {
      entry.preview = readPreview(abs, previewBytes);
    }
    files.push(entry);
  }

  return files;
}

function readPreview(filePath: string, maxBytes: number): string | undefined {
  try {
    const buf = Buffer.alloc(maxBytes);
    const fd = openSync(filePath, "r");
    let bytes: number;
    try {
      bytes = readSync(fd, buf, 0, maxBytes, 0);
    } finally {
      closeSync(fd);
    }
    const slice = buf.subarray(0, bytes);
    // Skip obvious binary
    for (let i = 0; i < slice.length; i++) {
      if (slice[i] === 0) return undefined;
    }
    return slice.toString("utf8").replace(/\s+/g, " ").trim();
  } catch {
    return undefined;
  }
}
