#!/usr/bin/env node
import { execFile } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import {
  checkConfig,
  configDir as resolveConfigDir,
  loadConfig,
  parseEnvFile,
} from "../../lib/config.mjs";

const execFileAsync = promisify(execFile);
const moduleDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(moduleDir, "..", "..");
const publicDir = join(moduleDir, "public");
const scriptsDir = join(repoRoot, "scripts");

const STATIC_FILES = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/style.css", ["style.css", "text/css; charset=utf-8"]],
]);

const KNOWN_SECRET_KEYS = [
  "OPENAI_API_KEY",
  "LASTFM_API_KEY",
  "SPOTIFY_CLIENT_ID",
  "SPOTIFY_REFRESH_TOKEN",
  "SPOTIFY_REDIRECT_URI",
  "SUPABASE_SECRET_KEY",
  "GITLAB_TOKEN",
];

const STARTER_CONFIG = {
  schemaVersion: 1,
  raybinDir: "~/repos/raybin",
  atlas: { url: "", launcher: "~/.local/bin/atlas" },
  homebrew: {
    brewBin: "/opt/homebrew/bin/brew",
    logPath: "~/Library/Logs/Raybin/homebrew.log",
    notificationTitle: "Raybin Homebrew",
    upgradeCasks: false,
    cleanup: false,
  },
  system: {
    runnerSshAlias: "",
    adguardDbPath: "",
    sqlite3Bin: "/usr/bin/sqlite3",
    adguardWindowHours: 24,
    protonInterfacePrefix: "utun",
    protonAgentMatch: "Proton",
  },
  dotfiles: {
    configDir: "~/.config",
    cursorConfigDir: "~/.config/cursor",
    cursorUserDir: "~/Library/Application Support/Cursor/User",
    cursorHomeDir: "~/.cursor",
    karabinerConfigDir: "~/.config/karabiner",
    iconsDir: "~/.config/raybin/raycast/icons",
    iconsMapFile: "~/.config/raybin/raycast/apps-icons.map.json",
    appSearchDirs: ["/Applications", "/Applications/Utilities", "~/Applications"],
    fileiconBin: "/opt/homebrew/bin/fileicon",
  },
  scanner: {
    presetsFile: "~/.config/raybin/raycast/scanner-presets.json",
    maxFileSizeMb: 1,
    includeHidden: false,
    defaultPreset: "repos",
  },
  media: {
    downloadPath: "",
    smbUrl: "",
    browser: "",
    ytdlpPath: "/opt/homebrew/bin/yt-dlp",
    watchLaterUrl: "https://www.youtube.com/playlist?list=WL",
    defaultFormat: "bv*+ba/b",
  },
  cleanup: {
    homeDir: "~/.local/state/raybin/cleanup",
    codexBin: "codex",
    codexModel: "",
    defaultTargetDir: "~/Desktop",
    port: 51556,
    idleMinutes: 30,
  },
  chatgpt: {
    defaultExportPath: "",
    outputDir: "~/.local/state/raybin/chatgpt-review",
  },
  music: {
    configDir: "~/.config/raybin/raycast/music",
    stateDir: "~/.local/state/raybin/music",
    lastfmUser: "",
    discoverPlaylistName: "Raybin Discover",
    flowsMinTracks: 8,
    dryRunDefault: true,
    sources: ["kexp", "bandcamp"],
    ntsEpisodes: [],
    genrePrefix: "Favorites · ",
  },
  files: {
    provider: "codex",
    ollamaModel: "llama3.2",
    codexModel: "",
    claudeModel: "",
    openaiModel: "gpt-4.1-mini",
  },
};

const STARTER_PRESETS = {
  presets: {
    repos: ["~/repos"],
    dotfiles: ["~/.config", "~/.ssh", "~/.gitconfig", "~/.zshrc"],
    downloads: ["~/Downloads", "~/Desktop", "~/Documents"],
  },
  excludeGlobs: ["**/node_modules/**", "**/.git/**", "**/*.lock", "**/dist/**"],
};

const STARTER_ICONS_MAP = { entries: [] };

class RequestError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
    this.publicMessage = message;
  }
}

function atomicWrite(filePath, content, mode = 0o644) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  writeFileSync(tmp, content, { mode });
  renameSync(tmp, filePath);
  try {
    chmodSync(filePath, mode);
  } catch {
    /* ignore on filesystems without chmod */
  }
}

function readJsonOrFallback(filePath, fallback) {
  if (!existsSync(filePath)) return fallback;
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function readSecretsStatus(dir) {
  const file = join(dir, "secrets.env");
  const parsed = existsSync(file) ? parseEnvFile(readFileSync(file, "utf8")) : {};
  const keys = [...new Set([...KNOWN_SECRET_KEYS, ...Object.keys(parsed)])].sort();
  return {
    exists: existsSync(file),
    entries: keys.map((key) => {
      const value = parsed[key] ?? "";
      return {
        key,
        configured: Boolean(value),
        isOpRef: value.startsWith("op://"),
      };
    }),
  };
}

function serializeEnvFile(entries) {
  const lines = [
    "# Managed by Raybin Config UI. Keep untracked (chmod 600).",
    "# Prefer 1Password references (op://Vault/Item/field) over plaintext values.",
  ];
  for (const key of Object.keys(entries).sort()) {
    const value = entries[key];
    if (!value) continue;
    lines.push(`${key}=${value}`);
  }
  return `${lines.join("\n")}\n`;
}

async function readJsonBody(request, maxBytes = 262144) {
  if (!request.headers["content-type"]?.startsWith("application/json")) {
    throw new RequestError("Expected application/json request body.");
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > maxBytes) throw new RequestError("Request body too large.");
    chunks.push(chunk);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new RequestError("Invalid JSON request body.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new RequestError("Expected a JSON object request body.");
  }
  return parsed;
}

async function runDoctorChecks(dir) {
  const configResult = checkConfig(dir);
  const scriptChecks = [];
  if (existsSync(scriptsDir)) {
    const files = readdirSync(scriptsDir)
      .filter((name) => name.endsWith(".sh") && name !== "doctor.sh")
      .sort();
    for (const name of files) {
      try {
        const { stdout, stderr } = await execFileAsync(
          join(scriptsDir, name),
          ["--check"],
          {
            timeout: 8000,
            env: {
              ...process.env,
              RAYBIN_CONFIG_DIR: dir,
              PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH || ""}`,
            },
          },
        );
        scriptChecks.push({
          name,
          ok: true,
          output: `${stdout}${stderr}`.trim(),
        });
      } catch (error) {
        const output = `${error.stdout || ""}${error.stderr || error.message || ""}`.trim();
        scriptChecks.push({ name, ok: false, output });
      }
    }
  }
  return { config: configResult, scripts: scriptChecks };
}

function buildState(dir) {
  const configPath = join(dir, "config.json");
  const atlasUrlPath = join(dir, "atlas-url");
  const presetsPath = join(dir, "scanner-presets.json");
  const iconsMapPath = join(dir, "apps-icons.map.json");
  const config = loadConfig(dir);
  return {
    configDir: dir,
    files: {
      configExists: existsSync(configPath),
      atlasUrlExists: existsSync(atlasUrlPath),
      presetsExists: existsSync(presetsPath),
      iconsMapExists: existsSync(iconsMapPath),
      secretsExists: existsSync(join(dir, "secrets.env")),
    },
    config: config ?? STARTER_CONFIG,
    atlasUrl: existsSync(atlasUrlPath)
      ? readFileSync(atlasUrlPath, "utf8").trim()
      : "",
    scannerPresets: readJsonOrFallback(presetsPath, STARTER_PRESETS),
    iconsMap: readJsonOrFallback(iconsMapPath, STARTER_ICONS_MAP),
    secrets: readSecretsStatus(dir),
    check: checkConfig(dir),
  };
}

function validateConfigObject(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new RequestError("Config must be a JSON object.");
  }
  const normalized = { ...input, schemaVersion: 1 };
  const url = normalized.atlas?.url;
  if (url && (typeof url !== "string" || !url.startsWith("https://"))) {
    throw new RequestError("atlas.url must be empty or start with https://");
  }
  const smbUrl = normalized.media?.smbUrl;
  if (smbUrl && (typeof smbUrl !== "string" || !/^smb:\/\/[^/\s]+/i.test(smbUrl))) {
    throw new RequestError("media.smbUrl must be empty or start with smb://");
  }
  const runnerAlias = normalized.system?.runnerSshAlias;
  if (runnerAlias && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/.test(runnerAlias)) {
    throw new RequestError("system.runnerSshAlias must be a valid SSH config alias.");
  }
  return normalized;
}

function validatePresetsObject(input) {
  if (!input || typeof input !== "object" || !input.presets || typeof input.presets !== "object" || Array.isArray(input.presets)) {
    throw new RequestError('Expected { "presets": { ... }, "excludeGlobs": [...] }.');
  }
  for (const [name, paths] of Object.entries(input.presets)) {
    if (!name.trim()) throw new RequestError("Preset name cannot be empty.");
    if (!Array.isArray(paths) || paths.some((p) => typeof p !== "string")) {
      throw new RequestError(`Preset "${name}" must be an array of folder paths.`);
    }
  }
  if (input.excludeGlobs !== undefined && (!Array.isArray(input.excludeGlobs) || input.excludeGlobs.some((g) => typeof g !== "string"))) {
    throw new RequestError("excludeGlobs must be an array of strings.");
  }
  return {
    ...(typeof input.$comment === "string" ? { $comment: input.$comment } : {}),
    presets: input.presets,
    excludeGlobs: input.excludeGlobs ?? [],
  };
}

function validateIconsMapObject(input) {
  if (!input || typeof input !== "object" || !Array.isArray(input.entries)) {
    throw new RequestError('Expected { "entries": [{ "icon": "...", "app": "..." }] }.');
  }
  for (const entry of input.entries) {
    if (!entry || typeof entry.icon !== "string" || typeof entry.app !== "string") {
      throw new RequestError('Each icon mapping requires string "icon" and "app" fields.');
    }
  }
  return {
    ...(typeof input.$comment === "string" ? { $comment: input.$comment } : {}),
    entries: input.entries.map(({ icon, app }) => ({ icon: icon.trim(), app: app.trim() })),
  };
}

export async function startConfigServer({
  configDir = resolveConfigDir(),
  port = 0,
  idleTimeoutMs = 30 * 60 * 1000,
  checkRunner = runDoctorChecks,
} = {}) {
  const token = randomBytes(32).toString("base64url");
  let host = "";
  let cookieName = "";
  let lastSeen = Date.now();

  const validToken = (value) => {
    if (typeof value !== "string") return false;
    const candidate = Buffer.from(value);
    const expected = Buffer.from(token);
    return candidate.length === expected.length && timingSafeEqual(candidate, expected);
  };

  const server = createServer(async (request, response) => {
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Cache-Control", "no-store");
    response.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    const sendJson = (status, data) => {
      response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      response.end(JSON.stringify(data));
    };

    try {
      if (
        request.headers.host !== host ||
        (request.headers.origin && request.headers.origin !== `http://${host}`)
      ) {
        return sendJson(403, { error: "Origin not allowed." });
      }
      let url;
      try {
        url = new URL(request.url, `http://${host}`);
      } catch {
        throw new RequestError("Invalid request URL.");
      }

      const staticEntry = STATIC_FILES.get(url.pathname);
      if (request.method === "GET" && staticEntry) {
        response.writeHead(200, { "Content-Type": staticEntry[1] });
        response.end(readFileSync(join(publicDir, staticEntry[0])));
        return;
      }

      const bearer = request.headers.authorization?.replace(/^Bearer /, "");
      const cookie = request.headers.cookie
        ?.split(";")
        .map((part) => part.trim())
        .find((part) => part.startsWith(`${cookieName}=`))
        ?.slice(cookieName.length + 1);
      if (!validToken(bearer) && !(request.method === "GET" && validToken(cookie))) {
        return sendJson(401, { error: "Open this page using the URL printed by raybin-config." });
      }

      lastSeen = Date.now();
      response.setHeader("Set-Cookie", `${cookieName}=${token}; HttpOnly; SameSite=Strict; Path=/`);

      if (request.method === "GET" && url.pathname === "/api/state") {
        return sendJson(200, buildState(configDir));
      }

      if (request.method !== "POST") {
        return sendJson(404, { error: "Not found." });
      }

      const body = await readJsonBody(request);
      if (url.pathname === "/api/init") {
        mkdirSync(configDir, { recursive: true });
        const created = [];
        const ensureFile = (name, content, mode = 0o644) => {
          const full = join(configDir, name);
          if (!existsSync(full)) {
            atomicWrite(full, content, mode);
            created.push(name);
          }
        };
        ensureFile("config.json", `${JSON.stringify(STARTER_CONFIG, null, 2)}\n`);
        ensureFile("scanner-presets.json", `${JSON.stringify(STARTER_PRESETS, null, 2)}\n`);
        ensureFile("apps-icons.map.json", `${JSON.stringify(STARTER_ICONS_MAP, null, 2)}\n`);
        ensureFile("atlas-url", "\n");
        return sendJson(200, { ok: true, created, state: buildState(configDir) });
      }

      if (url.pathname === "/api/config") {
        const validated = validateConfigObject(body.config);
        atomicWrite(join(configDir, "config.json"), `${JSON.stringify(validated, null, 2)}\n`);
        return sendJson(200, { ok: true, state: buildState(configDir) });
      }

      if (url.pathname === "/api/atlas-url") {
        const raw = typeof body.url === "string" ? body.url.trim() : "";
        if (raw && !raw.startsWith("https://")) {
          throw new RequestError("Atlas URL must be empty or start with https://");
        }
        atomicWrite(join(configDir, "atlas-url"), `${raw}\n`);
        return sendJson(200, { ok: true, state: buildState(configDir) });
      }

      if (url.pathname === "/api/scanner-presets") {
        const validated = validatePresetsObject(body.scannerPresets);
        atomicWrite(
          join(configDir, "scanner-presets.json"),
          `${JSON.stringify(validated, null, 2)}\n`,
        );
        return sendJson(200, { ok: true, state: buildState(configDir) });
      }

      if (url.pathname === "/api/icons-map") {
        const validated = validateIconsMapObject(body.iconsMap);
        atomicWrite(
          join(configDir, "apps-icons.map.json"),
          `${JSON.stringify(validated, null, 2)}\n`,
        );
        return sendJson(200, { ok: true, state: buildState(configDir) });
      }

      if (url.pathname === "/api/secrets") {
        const key = typeof body.key === "string" ? body.key.trim() : "";
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
          throw new RequestError("Secret key must match [A-Za-z_][A-Za-z0-9_]*.");
        }
        const file = join(configDir, "secrets.env");
        const current = existsSync(file) ? parseEnvFile(readFileSync(file, "utf8")) : {};
        if (body.remove === true) {
          delete current[key];
        } else {
          const value = typeof body.value === "string" ? body.value.trim() : "";
          if (!value) throw new RequestError("Provide a secret value or op:// reference (or use Remove).");
          if (/[\0\r\n]/.test(value)) throw new RequestError("Secret value must not contain newlines.");
          current[key] = value;
        }
        atomicWrite(file, serializeEnvFile(current), 0o600);
        return sendJson(200, { ok: true, secrets: readSecretsStatus(configDir) });
      }

      if (url.pathname === "/api/check") {
        const checks = await checkRunner(configDir);
        return sendJson(200, { ok: true, checks });
      }

      return sendJson(404, { error: "Not found." });
    } catch (error) {
      if (!response.headersSent) {
        if (error instanceof RequestError) {
          sendJson(error.status, { error: error.publicMessage });
        } else {
          console.error(error);
          sendJson(500, { error: "Internal server error." });
        }
      } else {
        response.end();
      }
    }
  });

  await new Promise((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(port, "127.0.0.1", resolveListen);
  });
  const addr = server.address();
  host = `127.0.0.1:${addr.port}`;
  cookieName = `raybin_config_${addr.port}`;

  const idle = setInterval(() => {
    if (idleTimeoutMs && Date.now() - lastSeen > idleTimeoutMs) {
      server.closeAllConnections();
      server.close();
    }
  }, Math.min(idleTimeoutMs || 30000, 30000));
  idle.unref();
  server.once("close", () => clearInterval(idle));

  return { server, host, token, url: `http://${host}/#token=${token}` };
}

export async function openBrowser(url) {
  const opener = process.platform === "darwin" ? "/usr/bin/open" : "xdg-open";
  await execFileAsync(opener, [url], { timeout: 10000 });
}

function parseArgs(argv) {
  const options = { port: 0, noOpen: false, check: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--check") options.check = true;
    else if (arg === "--no-open") options.noOpen = true;
    else if (arg === "--port") {
      const value = argv[++i];
      if (!/^\d+$/.test(value || "") || Number(value) > 65535) {
        throw new Error("--port must be an integer from 0 to 65535.");
      }
      options.port = Number(value);
    } else {
      throw new Error(`Unknown flag: ${arg}`);
    }
  }
  return options;
}

const isEntrypoint =
  process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isEntrypoint) {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
      console.log("Usage: raybin-config [--port N] [--no-open] [--check]");
      process.exit(0);
    }
    const dir = resolveConfigDir();
    if (options.check) {
      const result = checkConfig(dir);
      console.log(`configDir=${dir}`);
      console.log(`publicDir=${publicDir}`);
      if (!result.ok) {
        for (const err of result.errors) console.error(err);
        process.exit(1);
      }
      console.log("Config UI ready.");
      process.exit(0);
    }
    const service = await startConfigServer({ configDir: dir, port: options.port });
    console.log(`Raybin Config UI: ${service.url}`);
    console.log(`Managing: ${dir}`);
    if (!options.noOpen) {
      try {
        await openBrowser(service.url);
      } catch {
        console.log("Open the URL above in your browser.");
      }
    }
    const stop = () => {
      service.server.closeAllConnections();
      service.server.close();
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
