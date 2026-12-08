export type FileEntry = {
  /** Absolute path to the file. */
  path: string;
  /** Path relative to the scanned folder (posix separators). */
  relative: string;
  /** Basename including extension. */
  name: string;
  /** Lowercase extension including dot, or empty. */
  ext: string;
  size: number;
  /** Optional truncated UTF-8 preview for text-like files. */
  preview?: string;
  issue?: string;
};

export type RenameProposal = {
  /** Current path relative to the folder. */
  from: string;
  /** Proposed path relative to the folder (same directory, new basename). */
  to: string;
  reason?: string;
};

export type PlanStatus = "ok" | "skip" | "conflict" | "invalid";

export type RenamePlanItem = {
  fromPath: string;
  toPath: string;
  fromName: string;
  toName: string;
  reason?: string;
  status: PlanStatus;
  message?: string;
};

export type RenamePlan = {
  folder: string;
  dryRun: boolean;
  items: RenamePlanItem[];
};

export type ProposeRenamesOptions = {
  files: FileEntry[];
  prompt: string;
  model: string;
  host: string;
  /** Injected for tests; defaults to global fetch. */
  fetchFn?: typeof fetch;
};
