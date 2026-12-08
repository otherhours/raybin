// Raycast for Mac 2.15, v3 export container. The payload is JSON compressed with
// gzip. An optional password protects the compressed payload with AES-256-GCM.
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
} from "node:crypto";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { gzipSync, gunzipSync } from "node:zlib";

const magic = Buffer.from("RAYCFG3\n");
const limit = 256 * 1024 * 1024;

export async function readExport(path, passwordPrompt) {
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > limit)
    throw Error("Choose a Raycast export under 256 MiB.");
  const bytes = readFileSync(path);
  if (bytes.length < 12 || !bytes.subarray(0, 8).equals(magic))
    throw Error("Expected a Raycast v2 RAYCFG3 export.");
  const length = bytes.readUInt32LE(8);
  if (!length || length > 1024 * 1024 || 12 + length >= bytes.length)
    throw Error("Invalid export header.");
  const header = JSON.parse(
    gunzipSync(bytes.subarray(12, 12 + length), {
      maxOutputLength: 1024 * 1024,
    }),
  );
  if (header.schemaVersion !== 3 || !/^2\.15\./.test(header.appVersion))
    throw Error(
      "This profile tool supports Raycast for Mac 2.15.x. Other formats need a compatibility check.",
    );
  let compressed = bytes.subarray(12 + length);
  let password;
  if (header.encryption !== undefined) {
    const { salt, iv } = header.encryption;
    if (
      ![salt, iv].every(
        (v) => typeof v === "string" && /^[a-f0-9]{32}$/i.test(v),
      ) ||
      compressed.length < 17
    )
      throw Error("Invalid encryption metadata.");
    password = await passwordPrompt();
    const decipher = createDecipheriv(
      "aes-256-gcm",
      scryptSync(password, Buffer.from(salt, "hex"), 32),
      Buffer.from(iv, "hex"),
    );
    decipher.setAuthTag(compressed.subarray(-16));
    try {
      compressed = Buffer.concat([
        decipher.update(compressed.subarray(0, -16)),
        decipher.final(),
      ]);
    } catch {
      throw Error("Incorrect export password or damaged file.");
    }
  }
  const payload = JSON.parse(
    gunzipSync(compressed, { maxOutputLength: limit }),
  );
  const s = payload.settings;
  if (
    s?.schemaVersion !== 1 ||
    !s.general ||
    typeof s.general.openAtLogin !== "boolean" ||
    ![s.commands, s.internalExtensions, s.nodeExtensions].every(Array.isArray)
  )
    throw Error("Export must include Settings, Aliases & Hotkeys.");
  for (const rows of [s.commands, s.internalExtensions, s.nodeExtensions]) {
    if (
      rows.some(
        (r) => !r || typeof r.id !== "string" || typeof r.enabled !== "boolean",
      ) ||
      new Set(rows.map((r) => r.id)).size !== rows.length
    )
      throw Error("Ambiguous or unsupported settings rows in export.");
  }
  return {
    header,
    settings: s,
    store: payload.nodeExtensions?.extensions ?? [],
    password,
  };
}

export function writeExport(path, source, settings) {
  const { encryption: ignored, ...header } = source.header;
  header.exportedAt = new Date().toISOString();
  let body = gzipSync(JSON.stringify({ settings }));
  if (source.password !== undefined) {
    const salt = randomBytes(16),
      iv = randomBytes(16);
    const cipher = createCipheriv(
      "aes-256-gcm",
      scryptSync(source.password, salt, 32),
      iv,
    );
    body = Buffer.concat([
      cipher.update(body),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
    header.encryption = { salt: salt.toString("hex"), iv: iv.toString("hex") };
  }
  const h = gzipSync(JSON.stringify(header));
  const n = Buffer.alloc(4);
  n.writeUInt32LE(h.length);
  writeFileSync(path, Buffer.concat([magic, n, h, body]), {
    mode: 0o600,
    flag: "wx",
  });
}
