import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { DEFAULT_EXCLUSIONS, EXTRA_PATTERNS, PATTERNS, TARGET_EXTENSIONS, TARGET_FILES } from "./patterns.mjs";

const MAX_MATCHES_PER_FILE = 50;

export function redactToken(token) {
  const show = 3;
  if (token.length <= show * 2) return "****";
  return `${token.slice(0, show)}…${token.slice(-show)}`;
}

function shannonEntropy(value) {
  if (!value.length) return 0;
  const freq = Object.create(null);
  for (const ch of value) freq[ch] = (freq[ch] || 0) + 1;
  let h = 0;
  for (const count of Object.values(freq)) {
    const p = count / value.length;
    h -= p * Math.log2(p);
  }
  return h;
}

function globToRegex(glob) {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "\0GLOBSTAR\0")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]")
    .replace(/\0GLOBSTAR\0/g, ".*");
  return new RegExp(`^${escaped}$`);
}

function isExcluded(filePath, exclusionRegexes) {
  const normalized = filePath.replaceAll("\\", "/");
  return exclusionRegexes.some((rx) => rx.test(normalized));
}

function isProbablyBinary(filePath) {
  const fd = openSync(filePath, "r");
  try {
    const buf = Buffer.alloc(512);
    const bytes = readSync(fd, buf, 0, buf.length, 0);
    for (let i = 0; i < bytes; i += 1) {
      if (buf[i] === 0) return true;
    }
    return false;
  } finally {
    closeSync(fd);
  }
}

export function isTargetFile(filePath) {
  const fileName = basename(filePath);
  const ext = extname(filePath).toLowerCase();
  for (const pattern of TARGET_FILES) {
    if (pattern.includes("*")) {
      const escaped = pattern.replace(/[.+^${}()|[\]\\?]/g, "\\$&").replace(/\*/g, ".*");
      const rx = new RegExp(`^${escaped}$`);
      if (rx.test(fileName)) return true;
    } else if (fileName === pattern) {
      return true;
    }
  }
  return TARGET_EXTENSIONS.has(ext);
}

const ENV_REF_RE = new RegExp(
  [
    /process\s*\.\s*env/.source,
    /process\s*\[\s*["']env["']\s*\]/.source,
    /os\s*\.\s*environ/.source,
    /os\s*\.\s*getenv\s*\(/.source,
    /System\s*\.\s*getenv\s*\(/.source,
    /\bENV\s*\[/.source,
    /\$\{\{\s*secrets\./.source,
    /\$[A-Z_][A-Z0-9_]*\b/.source,
    /\$\{\s*[A-Za-z_][A-Za-z0-9_]*\s*\}/.source,
  ].join("|"),
  "i",
);

export function scanFile(filePath, content) {
  const matches = [];
  let lineNum = 0;
  let cursor = 0;
  while (cursor <= content.length && matches.length < MAX_MATCHES_PER_FILE) {
    const nl = content.indexOf("\n", cursor);
    const end = nl === -1 ? content.length : nl;
    const line = content.slice(cursor, end);
    lineNum += 1;
    cursor = end + 1;
    if (nl === -1 && line.length === 0) break;

    const hasInterpolation = line.includes("${");
    const hasConcatenation = /[+]|\.concat\s*\(/.test(line);

    for (const pattern of PATTERNS) {
      pattern.regex.lastIndex = 0;
      let match;
      while ((match = pattern.regex.exec(line)) !== null && matches.length < MAX_MATCHES_PER_FILE) {
        let secretValue = match[0];
        if (pattern.type === "aws-secret-key" && match[1]) secretValue = match[1];
        if (pattern.type === "generic-secret" && match[1]) {
          secretValue = match[1];
          if (ENV_REF_RE.test(line)) continue;
          if (/^(<[^>]+>|CHANGEME|CHANGE_ME|YOUR_[A-Z0-9_]+|op:\/\/.+)$/i.test(secretValue)) continue;
          if (/^[A-Z0-9_]{3,}$/.test(secretValue)) continue;
          if (hasInterpolation || hasConcatenation) continue;
          const quoted =
            line.includes(`'${secretValue}'`) ||
            line.includes(`"${secretValue}"`) ||
            line.includes("`" + secretValue + "`");
          if (!quoted) continue;
          if (secretValue.length < 16 || shannonEntropy(secretValue) < 3.0) continue;
        }
        matches.push({
          path: filePath,
          line: lineNum,
          type: pattern.type,
          previewRedacted: pattern.type === "private-key" ? "-----BEGIN [REDACTED] KEY-----" : redactToken(secretValue),
          confidence: pattern.confidence,
          notes: pattern.notes,
        });
      }
    }

    for (const pattern of EXTRA_PATTERNS) {
      pattern.regex.lastIndex = 0;
      let match;
      while ((match = pattern.regex.exec(line)) !== null && matches.length < MAX_MATCHES_PER_FILE) {
        const value = match[1] || match[0];
        if (ENV_REF_RE.test(line) || value.startsWith("op://")) continue;
        matches.push({
          path: filePath,
          line: lineNum,
          type: pattern.type,
          previewRedacted: redactToken(value),
          confidence: pattern.confidence,
          notes: pattern.notes,
        });
      }
    }
  }
  return matches;
}

function collectFiles(rootPath, includeHidden, exclusionRegexes, out = []) {
  if (!existsSync(rootPath)) return out;
  let info;
  try {
    info = statSync(rootPath);
  } catch {
    return out;
  }
  if (info.isFile()) {
    if (!isExcluded(rootPath, exclusionRegexes)) out.push(rootPath);
    return out;
  }
  if (!info.isDirectory()) return out;

  let entries;
  try {
    entries = readdirSync(rootPath, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (!includeHidden && entry.name.startsWith(".")) continue;
    const full = join(rootPath, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (isExcluded(full, exclusionRegexes) || isExcluded(`${full}/`, exclusionRegexes)) continue;
    if (entry.isDirectory()) {
      collectFiles(full, includeHidden, exclusionRegexes, out);
    } else if (entry.isFile() && isTargetFile(full)) {
      out.push(full);
    }
  }
  return out;
}

export function scanFolder({ folderPath, maxFileSize = 1, includeHidden = false, excludeGlobs = [] }) {
  const maxBytes = maxFileSize * 1024 * 1024;
  const exclusionRegexes = [...DEFAULT_EXCLUSIONS, ...excludeGlobs].map(globToRegex);
  const files = collectFiles(folderPath, includeHidden, exclusionRegexes);
  const findings = [];
  const matchesByType = {};
  let totalFilesScanned = 0;

  for (const file of files) {
    try {
      const info = statSync(file);
      if (info.size > maxBytes || isProbablyBinary(file)) continue;
      const content = readFileSync(file, "utf8");
      totalFilesScanned += 1;
      for (const finding of scanFile(file, content)) {
        findings.push(finding);
        matchesByType[finding.type] = (matchesByType[finding.type] || 0) + 1;
      }
    } catch {
      continue;
    }
  }

  return { totalFilesScanned, totalMatches: findings.length, matchesByType, findings };
}

export function formatAsJson(result) {
  return JSON.stringify(
    {
      totalFilesScanned: result.totalFilesScanned,
      totalMatches: result.totalMatches,
      matchesByType: result.matchesByType,
      findings: result.findings.map((f) => ({
        path: f.path,
        line: f.line,
        type: f.type,
        preview_redacted: f.previewRedacted,
        confidence: f.confidence,
        notes: f.notes,
      })),
    },
    null,
    2,
  );
}
