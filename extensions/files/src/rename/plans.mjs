import { randomUUID } from "node:crypto";
import {
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  closeSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  parse,
  relative,
  resolve,
  sep,
} from "node:path";
import { applyPlan, buildPlan } from "./apply.ts";
import { ProviderError } from "../providers/index.ts";
import { proposeRenames } from "./propose.ts";
import { scanFiles } from "./walk.ts";
import { extract } from "../content.ts";
import { proposeLayout, proposeMoves } from "../organize.ts";
import { isLayoutFolder } from "../layout-paths.ts";
import {
  checkLayoutParents,
  createFolders,
  inspectLayout,
  plannedFolders,
  removeEmptyFolders,
} from "../layout.ts";
import { extensionOf, isSafeBasename, isSafeRelativePath } from "./sanitize.ts";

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
const maxRecordBytes = 2 * 1024 * 1024;

export function validateSettings(input = {}, validateLocalModel = true) {
  const settings = { ...defaultSettings, ...input };
  if (validateLocalModel) {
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
      !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$/.test(settings.model)
    )
      throw new Error("Choose a valid local Ollama model.");
    settings.host = url.origin;
  }
  if (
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
  return settings;
}

export function safeFolder(path) {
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
  if (parent !== dirname(path))
    throw new Error("A reviewed parent folder has been replaced by a link.");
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
  // Reserve space for both position maps and the identities recorded on apply.
  if (
    record.layout &&
    record.state === "preview" &&
    !record.activeLog &&
    Buffer.byteLength(JSON.stringify(record, null, 2)) > maxRecordBytes / 2
  )
    throw new Error(
      "Layout too large to undo safely. Lower the file limit or ask for fewer folders.",
    );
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
    propose,
    kind = "rename",
    suggestLayout = false,
    destinations = [],
    selected,
    helper,
    signal,
    expectedFiles,
    expectedFolders,
    settings = readSettings(directory),
    provider,
    includeExcerpts = !provider && kind === "rename",
  } = {},
) {
  const folder = safeFolder(folderInput);
  settings = validateSettings(
    settings,
    !provider || provider.kind === "ollama",
  );
  const destinationIds = Object.create(null);
  if (suggestLayout && (kind !== "move" || destinations.length || selected))
    throw new Error("Choose a folder to suggest a layout.");
  if (kind === "move" && !suggestLayout) {
    if (!destinations.length || settings.recursive)
      throw new Error(
        "Choose existing destination folders directly under the selected folder.",
      );
    for (const name of destinations) {
      if (
        !isSafeBasename(name) ||
        name.startsWith(".") ||
        /\.(app|bundle|photoslibrary)$/i.test(name)
      )
        throw new Error("Invalid destination folder.");
      const path = join(folder, name);
      if (!lstatSync(path).isDirectory() || realpathSync(path) !== path)
        throw new Error("Choose an existing destination folder without links.");
      destinationIds[name] = folderIdentity(path);
      if (destinationIds[name].dev !== folderIdentity(folder).dev)
        throw new Error("Choose a destination on the same volume.");
    }
  }
  const { files, folders, omitted } = await scanFiles({
    folderPath: folder,
    layout: suggestLayout,
    recursive: settings.recursive,
    includeHidden: settings.includeHidden,
    maxFiles: settings.maxFiles,
    selected,
    signal,
    previewBytes: 0,
  });
  if (
    (expectedFiles &&
      JSON.stringify(files.map((f) => f.relative)) !==
        JSON.stringify(expectedFiles)) ||
    (expectedFolders &&
      JSON.stringify(folders) !== JSON.stringify(expectedFolders))
  )
    throw new Error(
      "The file list changed. Refresh the selection and preview again.",
    );
  const originalFolderIdentity = folderIdentity(folder);
  const inventory = suggestLayout
    ? {
        parents: Object.fromEntries(
          folders.map((name) => [name, folderIdentity(join(folder, name))]),
        ),
        create: [],
      }
    : undefined;
  const originalIdentities = Object.fromEntries(
    files.map((file) => [file.relative, fileIdentity(folder, file.relative)]),
  );
  console.log(
    `Reviewing ${files.length} file(s). No names are changed by preview.`,
  );
  if (includeExcerpts) {
    for (const file of files) {
      const excerpt = await extract(
        file.path,
        400,
        helper,
        signal,
        originalIdentities[file.relative],
      );
      file.preview = excerpt.text;
      file.issue = excerpt.issue;
    }
  }
  let proposals;
  try {
    if (kind === "move" && !propose) {
      const planner = suggestLayout ? proposeLayout : proposeMoves;
      proposals = await planner(
        provider,
        files,
        suggestLayout ? folders : destinations,
        settings.prompt,
        signal,
      );
    } else {
      proposals = await (propose ?? proposeRenames)({
        signal,
        files,
        folders,
        prompt: settings.prompt,
        model: settings.model,
        host: settings.host,
        provider,
      });
    }
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof ProviderError) throw error;
    throw new Error(
      "The provider could not return a valid plan. Check the connection and model, then preview again.",
    );
  }
  signal?.throwIfAborted();
  if (!Array.isArray(proposals) || proposals.length > settings.maxFiles)
    throw new Error("The model returned an invalid plan.");
  const known = new Set(files.map((file) => file.relative));
  for (const proposal of proposals) {
    if (
      !known.has(proposal.from) ||
      !isSafeRelativePath(proposal.to) ||
      (kind === "move"
        ? (!suggestLayout &&
            !Object.hasOwn(destinationIds, dirname(proposal.to))) ||
          basename(proposal.to) !== basename(proposal.from)
        : dirname(proposal.from) !== dirname(proposal.to) ||
          extensionOf(proposal.from).toLowerCase() !==
            extensionOf(proposal.to).toLowerCase())
    )
      throw new Error("The model proposed an unsupported filename change.");
  }
  const layout = suggestLayout
    ? inspectLayout(folder, proposals, inventory)
    : undefined;
  if (
    layout &&
    Object.entries(layout.parents).some(
      ([name, id]) =>
        id &&
        (settings.recursive || dirname(name) === ".") &&
        !Object.hasOwn(inventory.parents, name),
    )
  )
    throw new Error(
      "A folder appeared during analysis. Refresh the file list.",
    );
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
  for (const proposal of proposals) {
    const original = originalIdentities[proposal.from];
    if (!sameIdentity(original, fileIdentity(folder, proposal.from)))
      throw new Error(
        "A file changed while the model was preparing proposals. No filenames were changed; preview again.",
      );
    identities[proposal.from] = original;
  }
  for (const row of approved) positions[row.from] = row.from;
  if (layout) layout.create = plannedFolders(layout, approved);
  const now = new Date().toISOString();
  const record = {
    version: 2,
    kind,
    destinationIds,
    layout,
    omitted,
    revision: 0,
    unreadable: files
      .filter((file) => file.issue)
      .map((file) => ({ name: file.relative, issue: file.issue })),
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
      : "No eligible changes were proposed.",
    approved,
    identities,
    positions,
    folderIdentity: originalFolderIdentity,
    provider: provider?.kind ?? "ollama",
    model: provider ? provider.model : settings.model,
  };
  saveRecord(directory, record);
  saveJSON(join(directory, "latest.json"), { id: record.id });
  console.log(`Saved ${approved.length} eligible proposal(s) for review.`);
  return record;
}

function applyLog(record, directory) {
  if (
    typeof record.activeLog !== "string" ||
    basename(record.activeLog) !== record.activeLog ||
    !record.activeLog.startsWith(record.id + ".")
  )
    throw new Error("Invalid journal name.");
  const path = join(directory, record.activeLog);
  // An interrupted operation without a journal has an unknown outcome.
  // Leave its record intact so a missing journal can be restored and retried.
  if (!existsSync(path)) throw new Error("The saved rename journal is missing.");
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
  // A process can exit between moving a file and marking the step complete.
  // Resolve the intent using the original identity and exact directory spelling.
  if (log.pending) {
    const { from: target, to: source } = log.pending;
    checkParents(record, [source, target]);
    const original = Object.keys(positions).find(
      (key) => positions[key] === source,
    );
    if (!original)
      throw new Error(
        "The pending move has no matching source in the journal.",
      );
    function containsReviewedFile(name) {
      const path = join(record.folder, name);
      return (
        readdirSync(dirname(path)).includes(basename(path)) &&
        lstatSync(path).isFile() &&
        sameIdentity(
          record.identities[original],
          fileIdentity(record.folder, name),
        )
      );
    }
    if (!containsReviewedFile(source)) {
      if (!containsReviewedFile(target))
        throw new Error(
          "A file involved in an interrupted move changed. Restore it before reopening this plan.",
        );
      positions[original] = target;
    }
  }
  record.positions = positions;
}

export function loadRecord(directory, id) {
  const path = recordPath(directory, id);
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size > maxRecordBytes)
    throw new Error("The saved rename plan is unavailable or too large.");
  const record = JSON.parse(readFileSync(path, "utf8"));
  if (
    record.id !== id ||
    ![1, 2].includes(record.version) ||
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
    record.recovered = true;
    record.state = record.applied ? "partial" : "preview";
    record.canApply = false;
    record.canUndo = record.applied > 0;
    if (!record.applied && record.layout)
      removeEmptyFolders(record.folder, record.folderIdentity, record.layout);
    record.message =
      "Files recovered an interrupted operation. Review and undo the completed changes before creating a new plan.";
    saveRecord(directory, record);
  }
  return record;
}

function checkParents(record, paths) {
  for (const name of paths) {
    if (!isSafeRelativePath(name)) throw new Error("Invalid saved path.");
    if (record.layout) {
      checkLayoutParents(
        record.folder,
        record.folderIdentity,
        record.layout,
        name,
      );
      continue;
    }
    const parent = dirname(join(record.folder, name));
    if (realpathSync(parent) !== parent)
      throw new Error("A reviewed folder changed or became a symlink.");
    const expected = record.destinationIds?.[dirname(name)];
    if (expected && !sameIdentity(expected, folderIdentity(parent)))
      throw new Error("A destination folder changed. Create a new preview.");
  }
}
function assertUnchanged(record, undo = false) {
  const folder = safeFolder(record.folder);
  if (
    folder !== record.folder ||
    !sameIdentity(record.folderIdentity, folderIdentity(folder))
  )
    throw new Error("The reviewed folder changed. Create a new preview.");
  for (const [original, current] of Object.entries(record.positions)) {
    if (undo && original === current) continue;
    if (
      !record.identities[original] ||
      !sameIdentity(record.identities[original], fileIdentity(folder, current))
    )
      throw new Error(
        "A reviewed file was edited or replaced. No further filenames were changed; create a new preview or restore the file before undoing.",
      );
  }
}

export function reviseRow(directory, id, revision, from, edit) {
  const record = loadRecord(directory, id);
  if (
    record.version !== 2 ||
    record.state !== "preview" ||
    record.activeLog ||
    record.revision !== revision
  )
    throw new Error("Reopen the latest preview before editing.");
  const row = record.items.find((item) => item.from === from);
  if (!row) throw new Error("This source is missing from the plan.");
  if (edit.name !== undefined) {
    if (
      record.kind !== "rename" ||
      !isSafeBasename(edit.name) ||
      /[\x00-\x1f]/.test(edit.name) ||
      extensionOf(edit.name).toLowerCase() !== extensionOf(from).toLowerCase()
    )
      throw new Error("Enter a filename with the original extension.");
    row.to = join(dirname(from), edit.name);
  }
  if (edit.destination !== undefined) {
    if (
      record.kind !== "move" ||
      !record.layout ||
      !isLayoutFolder(edit.destination)
    )
      throw new Error(
        "Enter a visible folder path inside the selected folder, up to six levels deep.",
      );
    row.to = join(edit.destination, basename(from));
    row.reason = "Destination edited manually";
  }
  if (typeof edit.included === "boolean") row.excluded = !edit.included;
  const enabled = record.items.filter((item) => !item.excluded);
  if (record.layout) {
    const checked = inspectLayout(record.folder, enabled, record.layout);
    // Keep folder identities for skipped rows in case they are included again.
    record.layout.parents = { ...record.layout.parents, ...checked.parents };
  }
  const plan = buildPlan(record.folder, enabled, true);
  const changes = new Map(
    plan.items.map((item) => [item.fromName, safeItem(item)]),
  );
  record.items = record.items.map(
    (item) =>
      changes.get(item.from) || {
        ...item,
        status: "skip",
        message: "Excluded from this plan",
      },
  );
  record.approved = record.items
    .filter((item) => item.status === "ok")
    .map(({ from, to, reason }) => ({ from, to, reason }));
  record.positions = Object.fromEntries(
    record.approved.map(({ from }) => [from, from]),
  );
  if (record.layout)
    record.layout.create = plannedFolders(record.layout, record.approved);
  assertUnchanged(record);
  record.eligible = record.approved.length;
  record.canApply = record.eligible > 0;
  record.revision++;
  record.updatedAt = new Date().toISOString();
  saveRecord(directory, record);
  return record;
}

export function executeSaved(operation, id, directory, revision) {
  const record = loadRecord(directory, id);
  if (
    operation === "apply"
      ? !record.canApply || record.state !== "preview"
      : !record.canUndo
  )
    throw new Error("This saved plan is not available for that operation.");
  if (revision !== undefined && revision !== record.revision)
    throw new Error("This plan was edited. Reopen it before applying.");
  assertUnchanged(record, operation === "undo");
  const proposals =
    operation === "apply"
      ? record.approved
      : Object.entries(record.positions)
          .filter(([original, current]) => original !== current)
          .map(([original, current]) => ({ from: current, to: original }));
  const creating = record.layout && operation === "apply";
  if (creating) {
    const checked = inspectLayout(record.folder, proposals, record.layout);
    if (
      Object.keys(checked.parents).some(
        (name) => !Object.hasOwn(record.layout.parents, name),
      ) ||
      JSON.stringify(plannedFolders(checked, proposals)) !==
        JSON.stringify(record.layout.create)
    )
      throw new Error(
        "The reviewed directories changed. Create a new preview.",
      );
  } else {
    checkParents(
      record,
      proposals.flatMap((row) => [row.from, row.to]),
    );
  }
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
  const currentPositions = { ...record.positions };
  let failure;
  try {
    if (creating)
      createFolders(record.folder, record.folderIdentity, record.layout, () =>
        saveRecord(directory, record),
      );
    applyPlan(plan, join(directory, record.activeLog), (item) => {
      checkParents(record, [item.fromName, item.toName]);
      const original = Object.keys(currentPositions).find(
        (key) => currentPositions[key] === item.fromName,
      );
      if (
        original === undefined ||
        !sameIdentity(
          record.identities[original],
          fileIdentity(record.folder, item.fromName),
        )
      )
        throw new Error("A reviewed source changed.");
      currentPositions[original] = item.toName;
    });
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
  if (!record.applied && record.layout)
    removeEmptyFolders(record.folder, record.folderIdentity, record.layout);
  record.updatedAt = new Date().toISOString();
  record.message = failure
    ? "The operation stopped. Review the saved plan before continuing."
    : operation === "apply"
      ? `Applied ${record.applied} reviewed change(s). Undo remains available while those files are unchanged.`
      : "Restored the original paths from this plan.";
  saveRecord(directory, record);
  console.log(record.message);
  if (failure)
    throw new Error(
      record.canUndo
        ? "The operation stopped after a partial result. Review the saved plan and use Undo."
        : "The operation stopped. No files moved. Check folder permissions and preview again.",
    );
  return record;
}

export function loadHistory(directory, kind) {
  // loadRecord may complete an interrupted operation. Keep discovery and
  // recovery under the same exclusive lock, even for the other command.
  return withLock(directory, () => {
    const records = [];
    const unavailable = [];
    for (const name of readdirSync(directory)) {
      if (!name.endsWith(".json")) continue;
      const id = name.slice(0, -5);
      if (!uuid.test(id)) continue;
      try {
        const record = loadRecord(directory, id);
        if ((record.kind ?? "rename") !== kind) continue;
        // A parseable record can still be incomplete. A bad timestamp, for
        // example, must not break the sort for all of the other records.
        if (
          typeof record.folder !== "string" ||
          typeof record.updatedAt !== "string" ||
          !Array.isArray(record.items) ||
          !record.items.every(
            (row) => typeof row?.from === "string" && typeof row?.to === "string",
          )
        )
          throw new Error("Incomplete history record.");
        records.push(record);
      } catch {
        // Do not copy paths or raw parse errors into the list.
        unavailable.push(id);
      }
    }
    records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { records, unavailable };
  });
}

export async function withLock(directory, fn) {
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
        "A Files operation is already running. Wait for it to finish.",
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
