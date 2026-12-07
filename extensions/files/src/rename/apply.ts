import {
  existsSync,
  lstatSync,
  mkdirSync,
  renameSync,
  statSync,
  writeFileSync,
} from "fs";
import { dirname, join } from "path";
import { isSafeRelativePath } from "./sanitize.js";
import type { RenamePlan, RenamePlanItem, RenameProposal } from "./types.js";

export function buildPlan(
  folder: string,
  proposals: RenameProposal[],
  dryRun: boolean,
): RenamePlan {
  // Assume every non-identity rename vacates its source, then drop any that
  // conflict/invalid. Repeat until stable so a rejected b→taken cannot
  // greenlight a→b and overwrite b's contents.
  //
  // Vacating is tracked by exact relative source paths; occupancy uses inode
  // identity so case-insensitive volumes still allow case-only renames while
  // case-sensitive volumes cannot treat Photo.jpg as freeing photo.jpg.
  let movingAway = new Set(
    proposals.filter((p) => p.from !== p.to).map((p) => p.from),
  );

  let items: RenamePlanItem[] = [];

  for (;;) {
    items = [];
    const claimedTargets = new Set<string>();
    const claimedSources = new Set<string>();
    const nextMovingAway = new Set<string>();

    for (const proposal of proposals) {
      const fromPath = join(folder, proposal.from);
      const toPath = join(folder, proposal.to);

      if (
        !isSafeRelativePath(proposal.from) ||
        !isSafeRelativePath(proposal.to)
      ) {
        items.push({
          fromPath,
          toPath,
          fromName: proposal.from,
          toName: proposal.to,
          reason: proposal.reason,
          status: "invalid",
          message: "unsafe relative path",
        });
        continue;
      }

      if (!existsSync(fromPath)) {
        items.push({
          fromPath,
          toPath,
          fromName: proposal.from,
          toName: proposal.to,
          reason: proposal.reason,
          status: "invalid",
          message: "source file missing",
        });
        continue;
      }

      if (proposal.from === proposal.to) {
        items.push({
          fromPath,
          toPath,
          fromName: proposal.from,
          toName: proposal.to,
          reason: proposal.reason,
          status: "skip",
          message: "name unchanged",
        });
        continue;
      }

      const fromKey = proposal.from.toLowerCase();
      if (claimedSources.has(fromKey)) {
        items.push({
          fromPath,
          toPath,
          fromName: proposal.from,
          toName: proposal.to,
          reason: proposal.reason,
          status: "conflict",
          message: "duplicate source in plan",
        });
        continue;
      }

      const toKey = proposal.to.toLowerCase();
      const targetOccupied =
        pathExistsAsDifferentEntry(fromPath, toPath) &&
        !isOccupiedByMover(folder, toPath, movingAway);

      if (claimedTargets.has(toKey) || targetOccupied) {
        items.push({
          fromPath,
          toPath,
          fromName: proposal.from,
          toName: proposal.to,
          reason: proposal.reason,
          status: "conflict",
          message: claimedTargets.has(toKey)
            ? "duplicate target in plan"
            : "target already exists",
        });
        continue;
      }

      claimedTargets.add(toKey);
      claimedSources.add(fromKey);
      nextMovingAway.add(proposal.from);
      items.push({
        fromPath,
        toPath,
        fromName: proposal.from,
        toName: proposal.to,
        reason: proposal.reason,
        status: "ok",
      });
    }

    if (sameStringSet(movingAway, nextMovingAway)) {
      break;
    }
    movingAway = nextMovingAway;
  }

  return { folder, dryRun, items };
}

function sameStringSet(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const value of a) {
    if (!b.has(value)) return false;
  }
  return true;
}

/** True when `toPath` exists and is not the same directory entry as `fromPath`. */
export function pathExistsAsDifferentEntry(
  fromPath: string,
  toPath: string,
): boolean {
  const target = lstatSync(toPath, { throwIfNoEntry: false });
  if (!target) return false;
  if (target.isSymbolicLink()) return true;
  try {
    const fromStat = statSync(fromPath);
    const toStat = statSync(toPath);
    return fromStat.dev !== toStat.dev || fromStat.ino !== toStat.ino;
  } catch {
    return existsSync(toPath);
  }
}

/** True when `toPath`'s inode matches a source that is moving away. */
function isOccupiedByMover(
  folder: string,
  toPath: string,
  movingAway: Set<string>,
): boolean {
  let toStat: ReturnType<typeof statSync>;
  try {
    toStat = lstatSync(toPath);
    if (!toStat.isFile()) return false;
  } catch {
    return false;
  }

  for (const relative of movingAway) {
    const awayPath = join(folder, relative);
    try {
      const awayStat = statSync(awayPath);
      if (awayStat.dev === toStat.dev && awayStat.ino === toStat.ino) {
        return true;
      }
    } catch {
      // Source vanished between plan passes; ignore.
    }
  }
  return false;
}

export type ApplyResult = {
  applied: number;
  skipped: number;
  conflicts: number;
  invalid: number;
  undoLogPath?: string;
  error?: string;
};

type UndoEntry = { from: string; to: string };

export function applyPlan(plan: RenamePlan, undoLogPath?: string): ApplyResult {
  const result: ApplyResult = {
    applied: 0,
    skipped: 0,
    conflicts: 0,
    invalid: 0,
  };

  const undo: UndoEntry[] = [];
  const createdAt = new Date().toISOString();

  const persistUndo = (): void => {
    if (!undoLogPath || undo.length === 0) return;
    mkdirSync(dirname(undoLogPath), { recursive: true });
    writeFileSync(
      undoLogPath,
      JSON.stringify(
        {
          folder: plan.folder,
          createdAt,
          // Undo by renaming `from` (new name) back to `to` (original).
          renames: undo,
        },
        null,
        2,
      ) + "\n",
      "utf8",
    );
    result.undoLogPath = undoLogPath;
  };

  for (const item of plan.items) {
    if (item.status === "skip") {
      result.skipped++;
      continue;
    }
    if (item.status === "conflict") {
      result.conflicts++;
      continue;
    }
    if (item.status === "invalid") {
      result.invalid++;
      continue;
    }
    if (plan.dryRun) {
      result.applied++;
    }
  }

  if (plan.dryRun) {
    return result;
  }

  const ordered = orderOkItems(plan.items.filter((i) => i.status === "ok"));

  for (const item of ordered) {
    try {
      assertSafeToRename(item.fromPath, item.toPath);
      renameWithCaseSupport(item.fromPath, item.toPath);
      undo.push({ from: item.toName, to: item.fromName });
      result.applied++;
      persistUndo();
    } catch (err) {
      persistUndo();
      result.error = err instanceof Error ? err.message : String(err);
      throw Object.assign(
        new Error(
          `Rename failed after ${result.applied} change(s): ${result.error}` +
            (result.undoLogPath ? ` (undo log: ${result.undoLogPath})` : ""),
        ),
        { cause: err },
      );
    }
  }

  return result;
}

/** Refuse POSIX rename overwrite / missing source at apply time. */
export function assertSafeToRename(fromPath: string, toPath: string): void {
  if (!existsSync(fromPath)) {
    throw new Error(`source missing: ${fromPath}`);
  }
  if (pathExistsAsDifferentEntry(fromPath, toPath)) {
    throw new Error(`refusing to overwrite existing path: ${toPath}`);
  }
}

/**
 * Order renames so vacating moves run before claimants.
 * If A's target is B's source, B runs first. Cycles use a temp hop.
 */
export function orderOkItems(items: RenamePlanItem[]): RenamePlanItem[] {
  if (items.length <= 1) return [...items];

  const remaining = new Set(items);
  const ordered: RenamePlanItem[] = [];

  while (remaining.size > 0) {
    // Match buildPlan: vacated targets are case-insensitive (macOS volumes).
    const ready = [...remaining].filter(
      (item) =>
        ![...remaining].some(
          (other) =>
            other !== item &&
            other.fromName.toLowerCase() === item.toName.toLowerCase(),
        ),
    );

    if (ready.length === 0) {
      const victim = [...remaining][0]!;
      remaining.delete(victim);
      const tempBase = uniqueTemporaryBasename(
        dirname(victim.fromPath),
        victim.fromName,
      );
      const tempName = temporaryRelative(victim.fromName, tempBase);
      const tempPath = join(dirname(victim.fromPath), tempBase);
      ordered.push({
        ...victim,
        toPath: tempPath,
        toName: tempName,
        message: "cycle break",
      });
      remaining.add({
        ...victim,
        fromPath: tempPath,
        fromName: tempName,
      });
      continue;
    }

    ready.sort((a, b) => a.fromName.localeCompare(b.fromName));
    for (const item of ready) {
      remaining.delete(item);
      ordered.push(item);
    }
  }

  return ordered;
}

function uniqueTemporaryBasename(dir: string, fromRelative: string): string {
  const base = fromRelative.includes("/")
    ? fromRelative.slice(fromRelative.lastIndexOf("/") + 1)
    : fromRelative;
  for (let n = 0; n < 1000; n++) {
    const candidate =
      n === 0
        ? `.__rename_tmp__${process.pid}__${base}`
        : `.__rename_tmp__${process.pid}_${n}__${base}`;
    if (!existsSync(join(dir, candidate))) return candidate;
  }
  throw new Error(`could not allocate free temp name for ${fromRelative}`);
}

function temporaryRelative(fromRelative: string, tempBase: string): string {
  const slash = fromRelative.lastIndexOf("/");
  if (slash < 0) return tempBase;
  return `${fromRelative.slice(0, slash + 1)}${tempBase}`;
}

/** Case-only renames need a temp hop on case-insensitive volumes (macOS default). */
export function renameWithCaseSupport(fromPath: string, toPath: string): void {
  if (fromPath !== toPath && fromPath.toLowerCase() === toPath.toLowerCase()) {
    const tempPath = uniqueCaseTempPath(fromPath);
    renameSync(fromPath, tempPath);
    try {
      // Destination must still be the same entry (case-insensitive) or absent.
      if (pathExistsAsDifferentEntry(tempPath, toPath)) {
        throw new Error(`refusing to overwrite existing path: ${toPath}`);
      }
      renameSync(tempPath, toPath);
    } catch (err) {
      try {
        renameSync(tempPath, fromPath);
      } catch {
        // best-effort restore
      }
      throw err;
    }
    return;
  }
  renameSync(fromPath, toPath);
}

function uniqueCaseTempPath(fromPath: string): string {
  for (let n = 0; n < 1000; n++) {
    const candidate =
      n === 0
        ? `${fromPath}.__rename_case__${process.pid}`
        : `${fromPath}.__rename_case__${process.pid}_${n}`;
    if (!existsSync(candidate)) return candidate;
  }
  throw new Error(`could not allocate free case-temp path for ${fromPath}`);
}
