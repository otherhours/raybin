// Saved, reviewable desktop plans over Wick's existing rename primitives.
import { randomUUID } from "node:crypto";
import {
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  closeSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import {
  dirname,
  isAbsolute,
  join,
  parse,
  relative,
  resolve,
  sep,
} from "node:path";
import { applyPlan, buildPlan } from "./apply.ts";
import { ProviderError } from "./provider.ts";
import { proposeRenames } from "./propose.ts";
import { listFiles } from "./walk.ts";
import { isSafeRelativePath } from "./sanitize.ts";

export const defaultSettings = Object.freeze({
  model: "llama3.2",
  host: "http://127.0.0.1:11434",
  recursive: false,
  includeHidden: false,
  maxFiles: 50,
  prompt:
    "Normalize filenames to clear, concise, human-readable names. Preserve file extensions. Prefer Title Case or kebab-case consistently within the folder.",
});
const uuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

export function validateSettings(input = {}) {
  const settings = { ...defaultSettings, ...input };
  const url = new URL(settings.host);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !["", "/"].includes(url.pathname)
  )
    throw new Error(
      "Use a local Ollama origin without credentials or URL parameters.",
    );
  if (
    typeof settings.model !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$/.test(settings.model) ||
    !Number.isInteger(settings.maxFiles) ||
    settings.maxFiles < 1 ||
    settings.maxFiles > 200 ||
    typeof settings.recursive !== "boolean" ||
    typeof settings.includeHidden !== "boolean" ||
    typeof settings.prompt !== "string" ||
    !settings.prompt.trim() ||
    settings.prompt.length > 4000 ||
    settings.prompt.includes("\0")
  )
    throw new Error(
      "Check the local model, instruction, and file limit (1–200).",
    );
  settings.host = url.origin;
  return settings;
}

function safeFolder(path) {
  if (
    !isAbsolute(path) ||
    /[\0\r\n]/.test(path) ||
    lstatSync(path).isSymbolicLink() ||
    !statSync(path).isDirectory()
  )
    throw new Error("Choose an existing local folder.");
  const folder = realpathSync(path);
  if (
    folder === parse(folder).root ||
    folder.split(sep).some((part) => part.toLowerCase().endsWith(".app"))
  )
    throw new Error(
      "Choose a data folder outside application bundles and filesystem roots.",
    );
  return folder;
}

function fileIdentity(folder, name) {
  if (!isSafeRelativePath(name))
    throw new Error("A saved rename path is invalid.");
  const path = join(folder, name);
  const info = lstatSync(path, { bigint: true });
  if (!info.isFile() || info.isSymbolicLink())
    throw new Error("A reviewed file is no longer a regular file.");
  const parent = realpathSync(dirname(path));
  const fromRoot = relative(folder, parent);
  if (
    fromRoot === ".." ||
    fromRoot.startsWith(`..${sep}`) ||
    isAbsolute(fromRoot)
  )
    throw new Error("A reviewed file moved outside its folder.");
  return {
    dev: String(info.dev),
    ino: String(info.ino),
    size: String(info.size),
    mtimeNs: String(info.mtimeNs),
  };
}

function folderIdentity(folder) {
  const info = statSync(folder, { bigint: true });
  return { dev: String(info.dev), ino: String(info.ino) };
}
function sameIdentity(left, right) {
  return Object.keys(left).every((key) => left[key] === right[key]);
}

function saveJSON(path, value) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, {
      mode: 0o600,
      flag: "wx",
    });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

function recordPath(directory, id) {
  if (!uuid.test(id)) throw new Error("Invalid rename plan identity.");
  return join(directory, `${id}.json`);
}
function saveRecord(directory, record) {
  saveJSON(recordPath(directory, record.id), record);
}
function safeItem(item) {
  return {
    from: item.fromName,
    to: item.toName,
    reason: typeof item.reason === "string" ? item.reason.slice(0, 500) : "",
    status: item.status,
    message: item.message || "",
  };
}
function readSettings(directory) {
  const path = join(dirname(directory), "rename.json");
  return validateSettings(
    existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {},
  );
}

export async function preview(
  folderInput,
  directory,
  {
    propose = proposeRenames,
    settings = readSettings(directory),
    provider,
    includeExcerpts = !provider || provider.kind === "ollama",
  } = {},
) {
  const folder = safeFolder(folderInput);
  settings = validateSettings(settings);
  const files = await listFiles({
    folderPath: folder,
    recursive: settings.recursive,
    includeHidden: settings.includeHidden,
    maxFiles: settings.maxFiles,
    previewBytes: includeExcerpts ? 400 : 0,
  });
  const originalFolderIdentity = folderIdentity(folder);
  const originalIdentities = Object.fromEntries(
    files.map((file) => [file.relative, fileIdentity(folder, file.relative)]),
  );
  console.log(
    `Reviewing ${files.length} file(s). No names are changed by preview.`,
  );
  let proposals;
  try {
    proposals = await propose({
      files,
      prompt: settings.prompt,
      model: settings.model,
      host: settings.host,
      provider,
    });
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    throw new Error(
      "The provider could not return a valid rename plan. Check the connection and model, then preview again.",
    );
  }
  if (!Array.isArray(proposals) || proposals.length > settings.maxFiles)
    throw new Error("The model returned an invalid rename plan.");
  const known = new Set(files.map((file) => file.relative));
  for (const proposal of proposals) {
    if (
      !known.has(proposal.from) ||
      !isSafeRelativePath(proposal.to) ||
      dirname(proposal.from) !== dirname(proposal.to)
    )
      throw new Error("The model proposed an unsupported filename change.");
  }
  const plan = buildPlan(folder, proposals, true);
  const approved = plan.items
    .filter((item) => item.status === "ok")
    .map((item) => ({
      from: item.fromName,
      to: item.toName,
      ...(item.reason ? { reason: item.reason.slice(0, 500) } : {}),
    }));
  const identities = Object.create(null),
    positions = Object.create(null);
  if (!sameIdentity(originalFolderIdentity, folderIdentity(folder)))
    throw new Error(
      "The selected folder changed while the model was preparing proposals. Preview again.",
    );
  for (const proposal of approved) {
    const original = originalIdentities[proposal.from];
    if (!sameIdentity(original, fileIdentity(folder, proposal.from)))
      throw new Error(
        "A file changed while the model was preparing proposals. No filenames were changed; preview again.",
      );
    identities[proposal.from] = original;
    positions[proposal.from] = proposal.from;
  }
  const now = new Date().toISOString();
  const record = {
    version: 1,
    id: randomUUID(),
    folder,
    state: "preview",
    createdAt: now,
    updatedAt: now,
    items: plan.items.map(safeItem),
    eligible: approved.length,
    applied: 0,
    canApply: approved.length > 0,
    canUndo: false,
    message: approved.length
      ? "Review these saved proposals before applying. Apply uses this exact plan without another model request."
      : "No eligible filename changes were proposed.",
    approved,
    identities,
    positions,
    folderIdentity: originalFolderIdentity,
    provider: provider?.kind ?? "ollama",
    model:
      provider?.kind === "codex"
        ? undefined
        : (provider?.model ?? settings.model),
  };
  saveRecord(directory, record);
  saveJSON(join(directory, "latest.json"), { id: record.id });
  console.log(`Saved ${approved.length} eligible proposal(s) for review.`);
  return record;
}

function applyLog(record, directory) {
  const path = join(directory, record.activeLog);
  if (!existsSync(path)) return;
  const log = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(log.renames))
    throw new Error("The saved rename journal is invalid.");
  const positions = Object.assign(Object.create(null), record.beforePositions);
  for (const move of log.renames) {
    if (!isSafeRelativePath(move.from) || !isSafeRelativePath(move.to))
      throw new Error("The saved rename journal contains an invalid path.");
    for (const original of Object.keys(positions))
      if (positions[original] === move.to) {
        positions[original] = move.from;
        break;
      }
  }
  record.positions = positions;
}

export function loadRecord(directory, id) {
  const path = recordPath(directory, id);
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 2 * 1024 * 1024)
    throw new Error("The saved rename plan is unavailable or too large.");
  const record = JSON.parse(readFileSync(path, "utf8"));
  if (
    record.id !== id ||
    record.version !== 1 ||
    !Array.isArray(record.approved) ||
    !record.identities ||
    !record.positions
  )
    throw new Error("The saved rename plan is invalid.");
  if (record.state === "applying" || record.state === "undoing") {
    applyLog(record, directory);
    record.applied = Object.entries(record.positions).filter(
      ([original, current]) => original !== current,
    ).length;
    record.state = record.applied ? "partial" : "preview";
    record.canApply = false;
    record.canUndo = record.applied > 0;
    record.message =
      "Wick recovered an interrupted rename journal. Review and undo the completed changes before creating a new plan.";
    saveRecord(directory, record);
  }
  return record;
}

function assertUnchanged(record) {
  const folder = safeFolder(record.folder);
  if (
    folder !== record.folder ||
    !sameIdentity(record.folderIdentity, folderIdentity(folder))
  )
    throw new Error("The reviewed folder changed. Create a new preview.");
  for (const [original, current] of Object.entries(record.positions)) {
    if (
      !record.identities[original] ||
      !sameIdentity(record.identities[original], fileIdentity(folder, current))
    )
      throw new Error(
        "A reviewed file was edited or replaced. No further filenames were changed; create a new preview or restore the file before undoing.",
      );
  }
}

export function executeSaved(operation, id, directory) {
  const record = loadRecord(directory, id);
  if (
    operation === "apply"
      ? !record.canApply || record.state !== "preview"
      : !record.canUndo
  )
    throw new Error("This saved plan is not available for that operation.");
  assertUnchanged(record);
  const proposals =
    operation === "apply"
      ? record.approved
      : Object.entries(record.positions)
          .filter(([original, current]) => original !== current)
          .map(([original, current]) => ({ from: current, to: original }));
  const plan = buildPlan(record.folder, proposals, false);
  if (plan.items.some((item) => item.status !== "ok"))
    throw new Error(
      "A destination name is now occupied or a reviewed source changed. No filenames were changed.",
    );
  record.beforePositions = { ...record.positions };
  record.activeLog = `${id}.${operation}.${randomUUID()}.json`;
  writeFileSync(
    join(directory, record.activeLog),
    JSON.stringify({ renames: [] }),
    { mode: 0o600, flag: "wx" },
  );
  record.state = operation === "apply" ? "applying" : "undoing";
  record.canApply = false;
  record.canUndo = false;
  record.updatedAt = new Date().toISOString();
  saveRecord(directory, record);
  let failure;
  try {
    applyPlan(plan, join(directory, record.activeLog));
  } catch {
    failure = true;
  }
  applyLog(record, directory);
  record.applied = Object.entries(record.positions).filter(
    ([original, current]) => original !== current,
  ).length;
  record.state = failure
    ? "partial"
    : operation === "apply"
      ? "applied"
      : "undone";
  record.canUndo = record.applied > 0;
  record.updatedAt = new Date().toISOString();
  record.message = failure
    ? "Some filenames changed before the operation failed. Undo can restore unchanged files from the recorded journal."
    : operation === "apply"
      ? `Applied ${record.applied} reviewed filename change(s). Undo remains available while those files are unchanged.`
      : "Restored the original filenames from this plan.";
  saveRecord(directory, record);
  console.log(record.message);
  if (failure)
    throw new Error(
      "The rename operation stopped after a partial result. Review the saved plan and use Undo.",
    );
  return record;
}

export function withLock(directory, fn) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const lock = join(directory, ".operation-lock");
  if (existsSync(lock)) {
    let active = true;
    try {
      const pid = JSON.parse(readFileSync(lock, "utf8")).pid;
      try {
        process.kill(pid, 0);
      } catch (error) {
        if (error.code === "ESRCH") active = false;
      }
    } catch {
      /* Keep unknown locks intact. */
    }
    if (active)
      throw new Error(
        "A rename operation is already running. Wait for it to finish.",
      );
    rmSync(lock);
  }
  const handle = openSync(
    lock,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL,
    0o600,
  );
  writeFileSync(handle, JSON.stringify({ pid: process.pid }));
  closeSync(handle);
  return Promise.resolve()
    .then(fn)
    .finally(() => rmSync(lock, { force: true }));
}
