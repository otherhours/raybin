import { basename, dirname, posix } from "path";

const MAX_BASENAME_LENGTH = 200;
const RESERVED = new Set(["", ".", ".."]);

/** True if the name looks like a single path segment (no traversal). */
export function isSafeBasename(name: string): boolean {
  if (RESERVED.has(name)) return false;
  if (name.includes("/") || name.includes("\\") || name.includes("\0"))
    return false;
  if (name !== name.trim()) return false;
  if (name.length > MAX_BASENAME_LENGTH) return false;
  // Reject Windows-ish reserved device names just in case
  const stem = name.split(".")[0]?.toUpperCase() ?? "";
  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/.test(stem)) return false;
  return true;
}

/** Relative path under the folder root: no absolute, no `..`, posix separators. */
export function isSafeRelativePath(rel: string): boolean {
  if (!rel || rel.includes("\0")) return false;
  if (rel.startsWith("/") || rel.startsWith("\\")) return false;
  if (rel.includes("\\")) return false;
  const parts = rel.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) return false;
  const base = parts[parts.length - 1] ?? "";
  return isSafeBasename(base);
}

/**
 * Normalize a proposed basename: strip path junk, collapse whitespace,
 * and ensure the original extension is preserved when the model drops it.
 */
export function sanitizeBasename(
  proposed: string,
  originalName: string,
): string | null {
  let name = proposed.replace(/[\u0000-\u001f]/g, "").trim();
  name = name.replace(/[/\\]+/g, "-");
  name = name.replace(/\s+/g, " ");
  // Strip leading dots that would hide the file unintentionally
  name = name.replace(/^\.+/, "");
  if (!name) return null;

  const originalExt = extensionOf(originalName);
  const proposedExt = extensionOf(name);
  if (originalExt && proposedExt.toLowerCase() !== originalExt.toLowerCase()) {
    // Model changed or dropped the extension — restore the original one.
    const stem = name
      .slice(0, name.length - proposedExt.length)
      .replace(/[. ]+$/, "");
    name = `${stem || "renamed"}${originalExt}`;
  }

  if (name.length > MAX_BASENAME_LENGTH) {
    const ext = extensionOf(name);
    const stemBudget = MAX_BASENAME_LENGTH - ext.length;
    if (stemBudget < 1) return null;
    name = `${name.slice(0, stemBudget)}${ext}`;
  }

  if (!isSafeBasename(name)) return null;
  return name;
}

/**
 * Build a safe target relative path. Always keeps the original directory;
 * only the basename may change (model path segments are ignored except basename).
 */
export function sanitizeTargetRelative(
  proposed: string,
  originalRelative: string,
): string | null {
  if (!isSafeRelativePath(originalRelative)) return null;
  const originalBase = basename(originalRelative);
  // Allow "nested/New Name.md" or just "New Name.md" — use basename only.
  const proposedBase = basename(proposed.replace(/\\/g, "/"));
  const sanitized = sanitizeBasename(proposedBase, originalBase);
  if (!sanitized) return null;
  const dir = dirname(originalRelative).replace(/\\/g, "/");
  if (dir === "." || dir === "") return sanitized;
  const joined = posix.join(dir, sanitized);
  if (!isSafeRelativePath(joined)) return null;
  return joined;
}

export function extensionOf(name: string): string {
  const base = name.includes("/")
    ? name.slice(name.lastIndexOf("/") + 1)
    : name;
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot);
}

export function isCaseOnlyRelative(from: string, to: string): boolean {
  return from !== to && from.toLowerCase() === to.toLowerCase();
}
