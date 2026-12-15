import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  renameSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "fs";
import { basename, dirname, join } from "path";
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

  // A stable plan needs at most one pass per dependency plus a final check.
  // Conflicting aliases on case-sensitive volumes can otherwise oscillate.
  for (let pass = 0; ; pass++) {
    if (pass > proposals.length)
      throw new Error(
        "Conflicting paths could not be resolved. Preview fewer files.",
      );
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

export function applyPlan(
  plan: RenamePlan,
  undoLogPath?: string,
  beforeMove?: (item: RenamePlanItem) => void,
): ApplyResult {
  const result: ApplyResult = {
    applied: 0,
    skipped: 0,
    conflicts: 0,
    invalid: 0,
  };

  const undo: UndoEntry[] = [];
  const createdAt = new Date().toISOString();

  const persistUndo = (pending?: UndoEntry): void => {
    if (!undoLogPath) return;
    mkdirSync(dirname(undoLogPath), { recursive: true });
    const temp = undoLogPath + "." + randomUUID() + ".tmp";
    try {
      writeFileSync(
        temp,
        JSON.stringify({
          folder: plan.folder,
          createdAt,
          renames: undo,
          pending,
        }),
        { mode: 0o600, flag: "wx" },
      );
      renameSync(temp, undoLogPath);
    } finally {
      rmSync(temp, { force: true });
    }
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
      beforeMove?.(item);
      assertSafeToRename(item.fromPath, item.toPath);
      const step = { from: item.toName, to: item.fromName };
      persistUndo(step);
      renameWithCaseSupport(item.fromPath, item.toPath);
      undo.push(step);
      result.applied++;
      persistUndo();
    } catch (err) {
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
  const reserved = new Set(
    items.flatMap((item) => [
      item.fromPath.toLowerCase(),
      item.toPath.toLowerCase(),
    ]),
  );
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
        reserved,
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

function uniqueTemporaryBasename(dir: string, reserved: Set<string>): string {
  // The hop is a journaled path. Keep it short even when the original
  // basename already uses the full length accepted by the path validator.
  for (let n = 0; n < 1000; n++) {
    const candidate = `.__rename_tmp__${process.pid}_${n}`;
    const path = join(dir, candidate);
    const key = path.toLowerCase();
    if (reserved.has(key) || lstatSync(path, { throwIfNoEntry: false })) continue;
    reserved.add(key);
    return candidate;
  }
  throw new Error("Could not allocate a free temporary name for the cycle.");
}

function temporaryRelative(fromRelative: string, tempBase: string): string {
  const slash = fromRelative.lastIndexOf("/");
  if (slash < 0) return tempBase;
  return `${fromRelative.slice(0, slash + 1)}${tempBase}`;
}

/** Use the platform's no-clobber move for regular files on the same volume. */
export function renameWithCaseSupport(fromPath: string, toPath: string): void {
  if (
    fromPath.toLowerCase() === toPath.toLowerCase() &&
    lstatSync(toPath, { throwIfNoEntry: false }) &&
    !pathExistsAsDifferentEntry(fromPath, toPath) &&
    !readdirSync(dirname(toPath)).includes(basename(toPath))
  ) {
    // APFS supports changing the spelling of one directory entry directly.
    renameSync(fromPath, toPath);
    return;
  }
  if (lstatSync(toPath, { throwIfNoEntry: false }))
    throw new Error("Destination already exists");
  execFileSync("/bin/mv", ["-n", fromPath, toPath], { stdio: "ignore" });
  if (lstatSync(fromPath, { throwIfNoEntry: false }))
    throw new Error("Could not move file without overwriting the destination.");
}
