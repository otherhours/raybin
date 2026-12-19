import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { resolveValue } from "../../lib/config.mjs";

const YOUTUBE_URL_REGEX = /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?v=|shorts\/|playlist\?list=)|youtu\.be\/)/;
const LOG_FILENAME = "watch-later-log.txt";
const DELIMITER = "|||";

export function isValidYouTubeUrl(url) {
  return typeof url === "string" && YOUTUBE_URL_REGEX.test(url.trim());
}

export function loadYtdlConfig(env = process.env) {
  const downloadPath = resolveValue("media.downloadPath", {
    envVar: "YTDL_DOWNLOAD_PATH",
    expandHome: true,
    required: true,
    env,
  }).replace(/\/$/, "");
  const smbUrlRaw = resolveValue("media.smbUrl", { envVar: "YTDL_SMB_URL", env });
  const smbUrl = smbUrlRaw ? smbUrlRaw.replace(/\/$/, "") : undefined;
  if (smbUrl && !/^smb:\/\/[^/\s]+/i.test(smbUrl)) {
    throw new Error("media.smbUrl / YTDL_SMB_URL must start with smb://");
  }
  const browser = resolveValue("media.browser", { envVar: "YTDL_BROWSER", env }) || undefined;
  const ytdlpPath = resolveValue("media.ytdlpPath", {
    envVar: "YTDL_PATH",
    expandHome: true,
    defaultValue: "/opt/homebrew/bin/yt-dlp",
    env,
  });
  const watchLaterUrl = resolveValue("media.watchLaterUrl", {
    envVar: "YTDL_WATCH_LATER_URL",
    defaultValue: "https://www.youtube.com/playlist?list=WL",
    env,
  });
  const defaultFormat = resolveValue("media.defaultFormat", {
    envVar: "YTDL_FORMAT",
    defaultValue: "bv*+ba/b",
    env,
  });
  return { downloadPath, smbUrl, browser, ytdlpPath, watchLaterUrl, defaultFormat };
}

function getBrowserCookieArgs(config) {
  return config.browser ? ["--cookies-from-browser", config.browser] : [];
}

function isPathAvailable(path) {
  try {
    if (existsSync(path)) return true;
    const parts = path.split("/");
    if (parts[1] === "Volumes" && parts.length >= 3) {
      const volumePath = `/${parts[1]}/${parts[2]}`;
      return existsSync(volumePath) && statSync(volumePath).isDirectory();
    }
    return false;
  } catch {
    return false;
  }
}

export async function ensureDownloadPath(config, { opener = (url) => execFileSync("/usr/bin/open", [url]), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), maxWaitMs = 30_000, intervalMs = 1_000 } = {}) {
  if (isPathAvailable(config.downloadPath)) {
    if (!existsSync(config.downloadPath)) mkdirSync(config.downloadPath, { recursive: true });
    return;
  }
  if (!config.smbUrl) {
    throw new Error(`Download path "${config.downloadPath}" is not available. Mount the target or set media.smbUrl / YTDL_SMB_URL.`);
  }
  opener(config.smbUrl);
  let waited = 0;
  while (waited < maxWaitMs) {
    await sleep(intervalMs);
    waited += intervalMs;
    if (isPathAvailable(config.downloadPath)) {
      if (!existsSync(config.downloadPath)) mkdirSync(config.downloadPath, { recursive: true });
      return;
    }
  }
  throw new Error(`Storage did not mount within ${maxWaitMs / 1000}s.`);
}

export function spawnEnv(env = process.env) {
  return { ...env, PATH: `/opt/homebrew/bin:/usr/local/bin:/usr/bin:${env.PATH || ""}` };
}

export function getVideoTitle(config, url, { spawnFn = spawn } = {}) {
  return new Promise((resolve, reject) => {
    const args = [...getBrowserCookieArgs(config), "--get-title", url];
    const proc = spawnFn(config.ytdlpPath, args, { env: spawnEnv() });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
    proc.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    proc.on("close", (code) => {
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(stderr.trim() || `yt-dlp exited with code ${code}`));
    });
    proc.on("error", (err) => reject(new Error(`Failed to start yt-dlp (${config.ytdlpPath}): ${err.message}`)));
  });
}

export function downloadVideo(config, url, outputDir, onProgress, { spawnFn = spawn } = {}) {
  const tempDir = mkdtempSync(join(tmpdir(), "raybin-ytdlp-"));
  return new Promise((resolve, reject) => {
    const args = [
      ...getBrowserCookieArgs(config),
      "-f",
      config.defaultFormat || "bv*+ba/b",
      "--merge-output-format",
      "mkv",
      "--newline",
      "-o",
      `${tempDir}/%(title)s.%(ext)s`,
      url,
    ];
    const proc = spawnFn(config.ytdlpPath, args, { env: spawnEnv() });
    let lastLine = "";
    let outputFile = "";

    const parseLine = (line) => {
      const progressMatch = line.match(/\[download\]\s+(\d+\.?\d*)%\s+of\s+~?\S+\s+at\s+(\S+)\s+ETA\s+(\S+)/);
      if (progressMatch) {
        onProgress?.({
          percent: parseFloat(progressMatch[1]),
          speed: progressMatch[2],
          eta: progressMatch[3],
          status: "downloading",
        });
      }
      if (line.includes("[Merger]") || line.includes("Merging formats")) {
        onProgress?.({ percent: 100, speed: "", eta: "", status: "merging" });
      }
      const destMatch = line.match(/Destination:\s+(.+)/) || line.match(/Merging formats into "(.+)"/);
      if (destMatch) outputFile = destMatch[1].replace(/^"|"$/g, "");
    };

    proc.stdout.on("data", (chunk) => {
      for (const line of chunk.toString().split("\n").filter(Boolean)) {
        lastLine = line;
        parseLine(line);
      }
    });
    proc.stderr.on("data", (chunk) => {
      for (const line of chunk.toString().split("\n").filter(Boolean)) {
        lastLine = line;
        parseLine(line);
      }
    });
    proc.on("close", (code) => {
      try {
        if (code !== 0) {
          throw new Error(`yt-dlp failed (exit code ${code}): ${lastLine}`);
        }
        if (!outputFile || !existsSync(outputFile)) {
          throw new Error("yt-dlp finished without producing an output file path.");
        }
        const finalDest = join(outputDir, basename(outputFile));
        copyFileSync(outputFile, finalDest);
        unlinkSync(outputFile);
        onProgress?.({ percent: 100, speed: "", eta: "", status: "done" });
        resolve(finalDest);
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    });
    proc.on("error", (err) => {
      rmSync(tempDir, { recursive: true, force: true });
      reject(new Error(`Failed to start yt-dlp (${config.ytdlpPath}): ${err.message}`));
    });
  });
}

export function fetchPlaylistEntries(config, playlistUrl, { spawnFn = spawn } = {}) {
  const args = [
    ...getBrowserCookieArgs(config),
    "--flat-playlist",
    "--print",
    `%(id)s${DELIMITER}%(title)s`,
    playlistUrl,
  ];
  return new Promise((resolve, reject) => {
    const proc = spawnFn(config.ytdlpPath, args, { env: spawnEnv() });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
    proc.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    proc.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`Failed to fetch playlist: ${stderr.trim() || `exit code ${code}`}`));
        return;
      }
      const entries = stdout
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => {
          const sep = line.indexOf(DELIMITER);
          if (sep === -1) return null;
          return { id: line.slice(0, sep).trim(), title: line.slice(sep + DELIMITER.length).trim() };
        })
        .filter((entry) => entry && entry.id.length > 0);
      resolve(entries);
    });
    proc.on("error", (err) => reject(new Error(`Failed to start yt-dlp: ${err.message}`)));
  });
}

export function getDownloadedVideoIds(downloadPath) {
  const logPath = join(downloadPath, LOG_FILENAME);
  if (!existsSync(logPath)) return new Set();
  const ids = new Set();
  for (const line of readFileSync(logPath, "utf8").split("\n")) {
    const parts = line.split(" | ");
    if (parts.length >= 2 && parts[1].trim()) ids.add(parts[1].trim());
  }
  return ids;
}

export function appendToDownloadLog(downloadPath, entry) {
  const logPath = join(downloadPath, LOG_FILENAME);
  const date = new Date().toISOString().split("T")[0];
  appendFileSync(logPath, `${date} | ${entry.id} | ${entry.title}\n`, "utf8");
}

export async function downloadWatchLater(config, downloadPath, deps = {}) {
  const entries = await fetchPlaylistEntries(config, config.watchLaterUrl, deps);
  const downloaded = getDownloadedVideoIds(downloadPath);
  const pending = entries.filter((entry) => !downloaded.has(entry.id));
  console.log(`${pending.length} new videos (${entries.length - pending.length} already downloaded)`);
  for (const entry of pending) {
    const url = `https://www.youtube.com/watch?v=${entry.id}`;
    console.log(`\nDownloading: ${entry.title}`);
    try {
      const dest = await downloadVideo(
        config,
        url,
        downloadPath,
        (progress) => {
          if (progress.status === "downloading") {
            process.stdout.write(`\r  ${progress.percent.toFixed(1)}% @ ${progress.speed} ETA ${progress.eta}   `);
          }
        },
        deps,
      );
      appendToDownloadLog(downloadPath, entry);
      console.log(`\n  Saved: ${dest}`);
    } catch (error) {
      console.error(`\n  Failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
