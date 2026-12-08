import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const textTypes = new Set(
  ".txt .md .markdown .csv .json .yml .yaml .xml .html .htm .log .rtf".split(
    " ",
  ),
);
const nativeTypes = new Set(".pdf .png .jpg .jpeg .heic .tif .tiff".split(" "));
export type Excerpt = { text?: string; issue?: string };

export async function extract(
  path: string,
  bytes: number,
  helper?: string,
  signal?: AbortSignal,
  expected?: { dev: string; ino: string; size: string; mtimeNs: string },
): Promise<Excerpt> {
  signal?.throwIfAborted();
  const ext = extname(path).toLowerCase();
  const native = nativeTypes.has(ext);
  if (!textTypes.has(ext) && !(native && helper))
    return { issue: "Unsupported file type" };
  let temp: string | undefined;
  try {
    const file = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    let buffer: Buffer;
    try {
      const stat = await file.stat({ bigint: true });
      if (
        expected &&
        (String(stat.dev) !== expected.dev ||
          String(stat.ino) !== expected.ino ||
          String(stat.size) !== expected.size ||
          String(stat.mtimeNs) !== expected.mtimeNs)
      )
        return { issue: "Changed since selection" };
      const size = Number(stat.size);
      if (!stat.isFile()) return { issue: "Choose a regular file" };
      if (native && size > 24 * 1024 * 1024)
        return { issue: "Exceeds the 24 MiB document limit" };
      const chunk = Buffer.alloc(native ? size : Math.min(size, bytes));
      const { bytesRead } = await file.read(chunk, 0, chunk.length, 0);
      buffer = chunk.subarray(0, bytesRead);
    } finally {
      await file.close();
    }
    let text: string;
    if (native) {
      temp = await mkdtemp(join(tmpdir(), "raytchet-document-"));
      const input = join(temp, "input" + ext);
      await writeFile(input, buffer, { mode: 0o600 });
      const result = await run(
        "/usr/bin/osascript",
        ["-l", "JavaScript", helper!, input, String(bytes)],
        {
          cwd: temp,
          timeout: 20000,
          maxBuffer: bytes * 5 + 1024,
          signal,
          killSignal: "SIGKILL",
        },
      );
      text = result.stdout;
    } else {
      if (buffer.includes(0)) return { issue: "Binary content" };
      text = buffer.toString("utf8");
    }
    text = Buffer.from(text.trim())
      .subarray(0, bytes)
      .toString("utf8")
      .replace(/\uFFFD$/, "")
      .trim();
    return text ? { text } : { issue: "No readable text" };
  } catch {
    signal?.throwIfAborted();
    return { issue: "Could not read text" };
  } finally {
    if (temp) await rm(temp, { force: true, recursive: true });
  }
}
