#!/usr/bin/env node
import { execFile } from "node:child_process";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

import { configDir as raybinConfigDir, resolveValue } from "../../lib/config.mjs";

const execFileAsync = promisify(execFile);

export function configDir(env = process.env) {
  const configured = resolveValue("chatgpt.outputDir", {
    envVar: "RAYBIN_CHATGPT_OUT",
    expandHome: true,
    env,
  });
  if (configured) return configured;
  const stateHome = env.XDG_STATE_HOME || join(homedir(), ".local", "state");
  return join(stateHome, "raybin", "chatgpt-review");
}

export function messageText(message) {
  if (!message || !message.content) return "";
  const role = message.author && message.author.role;
  if (role !== "user" && role !== "assistant") return "";
  const parts = message.content.parts;
  if (!Array.isArray(parts)) return "";
  const text = parts.filter((part) => typeof part === "string").join("\n").trim();
  if (!text) return "";
  return { role, text };
}

function walkThread(mapping) {
  const nodes = Object.values(mapping || {});
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const roots = nodes.filter((node) => !node.parent || !byId.has(node.parent));
  const seen = new Set();
  const lines = [];
  function walk(node) {
    if (!node || seen.has(node.id)) return;
    seen.add(node.id);
    const spoken = messageText(node.message);
    if (spoken) lines.push(spoken);
    for (const child of node.children || []) walk(byId.get(child));
  }
  for (const root of roots) walk(root);
  return lines;
}

export function threadMarkdown(title, lines) {
  const parts = [`# ${title}`, ""];
  for (const line of lines) {
    parts.push(line.role === "assistant" ? "**ChatGPT**" : "**You**", "", line.text, "");
  }
  return `${parts.join("\n").trim()}\n`;
}

export function conversationsFromExport(raw) {
  const data = JSON.parse(raw);
  const list = Array.isArray(data) ? data : [];
  const threads = [];
  for (const conv of list) {
    const lines = walkThread(conv.mapping);
    if (lines.length === 0) continue;
    const title = String(conv.title || "").trim() || "Untitled";
    const updated = conv.update_time || conv.create_time || 0;
    threads.push({
      id: String(conv.id || conv.conversation_id || `${title}:${updated}`),
      title,
      updated: formatTime(updated),
      markdown: threadMarkdown(title, lines),
    });
  }
  threads.sort((a, b) => (a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : a.title.localeCompare(b.title)));
  return threads;
}

function formatTime(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return "";
  const ms = n > 1e12 ? n : n * 1000;
  return new Date(ms).toISOString().slice(0, 10);
}

export function escapeReviewJSON(raw) {
  return raw.replaceAll("&", "\\u0026").replaceAll("<", "\\u003c").replaceAll(">", "\\u003e");
}

export function renderReview(threads, approvedPath) {
  const payload = escapeReviewJSON(JSON.stringify(threads));
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>ChatGPT review</title>
<style>
  body { font: 15px/1.4 system-ui, sans-serif; margin: 24px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 8px; border-bottom: 1px solid #ddd; vertical-align: top; }
  code { font-size: 13px; }
</style>
</head>
<body>
<h1>ChatGPT review</h1>
<p>Save the download as <code>${escapeHTML(approvedPath)}</code></p>
<button id="download" type="button">Download chatgpt-approved.json</button>
<table>
<thead><tr><th></th><th>Title</th><th>Updated</th></tr></thead>
<tbody id="rows"></tbody>
</table>
<script id="threads" type="application/json">${payload}</script>
<script>
(function () {
  var data = JSON.parse(document.getElementById("threads").textContent);
  var selected = {};
  data.forEach(function (thread) { selected[thread.id] = true; });
  var rows = document.getElementById("rows");
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (ch) {
      return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch];
    });
  }
  rows.innerHTML = data.map(function (thread) {
    return "<tr><td><input type=checkbox data-id='" + esc(thread.id) + "' checked></td><td>" +
      esc(thread.title) + "</td><td>" + esc(thread.updated) + "</td></tr>";
  }).join("");
  rows.querySelectorAll("input").forEach(function (box) {
    box.addEventListener("change", function () { selected[box.getAttribute("data-id")] = box.checked; });
  });
  document.getElementById("download").addEventListener("click", function () {
    var threads = data.filter(function (thread) { return selected[thread.id]; });
    var blob = new Blob([JSON.stringify({threads: threads}, null, 2) + "\\n"], {type: "application/json"});
    var link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "chatgpt-approved.json";
    link.click();
  });
})();
</script>
</body>
</html>
`;
}

function escapeHTML(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export async function readConversations(path) {
  const info = await stat(path);
  if (info.isDirectory()) return readFile(join(path, "conversations.json"), "utf8");
  if (path.endsWith(".zip")) return unzipConversations(path);
  return readFile(path, "utf8");
}

async function unzipConversations(path) {
  const { stdout } = await execFileAsync("python3", ["-c", unzipScript, path], { maxBuffer: 64 << 20 });
  return stdout;
}

const unzipScript = `
import sys, zipfile
path = sys.argv[1]
with zipfile.ZipFile(path) as archive:
    name = next(item for item in archive.namelist() if item.endswith("conversations.json"))
    sys.stdout.write(archive.read(name).decode("utf-8"))
`;

export async function writeReview(exportPath, outDir = configDir()) {
  const raw = await readConversations(exportPath);
  const threads = conversationsFromExport(raw);
  const approved = join(outDir, "chatgpt-approved.json");
  const page = renderReview(threads, approved);
  const path = join(outDir, "chatgpt-review.html");
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  await writeFile(tmp, page);
  await rename(tmp, path);
  return { path, threads: threads.length, approved };
}

async function main() {
  const args = process.argv.slice(2);
  const command = args[0];
  if (command === "--check") {
    const outDir = configDir();
    const defaultExport = resolveValue("chatgpt.defaultExportPath", {
      envVar: "RAYBIN_CHATGPT_EXPORT",
      expandHome: true,
    });
    console.log(`configDir=${raybinConfigDir()}`);
    console.log(`outputDir=${outDir}`);
    console.log(`defaultExport=${defaultExport || "unset"}`);
    return;
  }
  if (command !== "review") {
    console.error("usage: chatgpt.mjs <--check | review <export.zip|conversations.json|directory>>");
    process.exit(2);
  }
  const source =
    args[1] ||
    resolveValue("chatgpt.defaultExportPath", {
      envVar: "RAYBIN_CHATGPT_EXPORT",
      expandHome: true,
    }) ||
    process.env.CHATGPT_EXPORT;
  if (!source) {
    console.error("Set chatgpt.defaultExportPath in config.json, RAYBIN_CHATGPT_EXPORT, or pass a path.");
    process.exit(2);
  }
  const written = await writeReview(source);
  console.log(`${written.threads} threads`);
  console.log(written.path);
}

const isDirect = process.argv[1] && import.meta.url.endsWith(process.argv[1].replaceAll("\\", "/"));
if (isDirect || process.argv[1]?.endsWith("chatgpt.mjs")) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}
