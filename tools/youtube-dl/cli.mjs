#!/usr/bin/env node
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { downloadVideo, downloadWatchLater, ensureDownloadPath, getVideoTitle, isValidYouTubeUrl, loadYtdlConfig } from "./lib.mjs";

export async function runCli(argv = process.argv.slice(2), env = process.env) {
  const [command, ...rest] = argv;
  if (command === "--check" || rest.includes("--check")) {
    const config = loadYtdlConfig(env);
    console.log(`downloadPath=${config.downloadPath}`);
    console.log(`ytdlpPath=${config.ytdlpPath}`);
    console.log(`browser=${config.browser || "none"}`);
    if (!existsSync(config.ytdlpPath)) {
      console.error(`yt-dlp not found at ${config.ytdlpPath} (set media.ytdlpPath or YTDL_PATH).`);
      return 1;
    }
    return 0;
  }

  const config = loadYtdlConfig(env);
  if (command === "download") {
    const url = rest[0]?.trim();
    if (!url || !isValidYouTubeUrl(url)) {
      throw new Error(`Provide a valid YouTube URL (received: ${url || "empty"}).`);
    }
    await ensureDownloadPath(config);
    const title = await getVideoTitle(config, url);
    console.log(`Downloading: ${title}`);
    const dest = await downloadVideo(config, url, config.downloadPath, (progress) => {
      if (progress.status === "downloading") {
        process.stdout.write(`\r${progress.percent.toFixed(1)}% @ ${progress.speed} ETA ${progress.eta}   `);
      }
    });
    console.log(`\nSaved: ${dest}`);
    return 0;
  }

  if (command === "watch-later") {
    await ensureDownloadPath(config);
    await downloadWatchLater(config, config.downloadPath);
    return 0;
  }

  throw new Error("Usage: cli.mjs <--check | download <url> | watch-later>");
}

const isEntrypoint = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isEntrypoint) {
  runCli().then(
    (code) => { process.exitCode = code; },
    (error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    },
  );
}
