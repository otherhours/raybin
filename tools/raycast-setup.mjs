import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const usage = "Usage: node tools/raycast-setup.mjs [--save FILE | --check FILE]";

function inventory() {
  const home = homedir();
  const plist = ["/Applications", join(home, "Applications")]
    .map((dir) => join(dir, "Raycast.app/Contents/Info.plist"))
    .find((file) => statSync(file, { throwIfNoEntry: false })?.isFile());
  if (!plist) throw new Error("Cannot find Raycast.app in /Applications or ~/Applications.");

  const version = execFileSync("/usr/bin/plutil", [
    "-extract", "CFBundleShortVersionString", "raw", "-o", "-", plist,
  ], { encoding: "utf8" }).trim();

  const extensions = [];
  const root = join(home, ".config/raycast/extensions");
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    const manifest = join(root, entry.name, "package.json");
    if (!statSync(manifest, { throwIfNoEntry: false })?.isFile()) continue;
    try {
      const data = JSON.parse(readFileSync(manifest, "utf8"));
      const author = data.owner || data.author;
      const owner = typeof author === "string" ? author : author?.name;
      if (!data.name) throw new Error("Missing extension name");
      const record = { extension: owner ? `${owner}/${data.name}` : data.name };
      if (data.version) record.version = data.version;
      record.commands = (data.commands ?? []).map((command) => {
        if (!command.name) throw new Error("Missing command name");
        return command.name;
      }).sort();
      extensions.push(JSON.stringify(record));
    } catch (error) {
      throw new Error(`Cannot read extension metadata from ${manifest}: ${error.message}`);
    }
  }
  return [JSON.stringify({ raycast: version }), ...extensions.sort()];
}

function check(file, current) {
  const added = [...current];
  const removed = [];
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const record = JSON.stringify(JSON.parse(line));
    const index = added.indexOf(record);
    if (index === -1) removed.push(record);
    else added.splice(index, 1);
  }
  if (!removed.length && !added.length) {
    console.log("Raycast version and extension inventory match.");
    return 0;
  }
  for (const record of removed) console.log(`- ${record}`);
  for (const record of added) console.log(`+ ${record}`);
  return 1;
}

function main(args) {
  const [mode, file] = args;
  if (args.length === 1 && ["-h", "--help"].includes(mode)) {
    console.log(usage);
    return 0;
  }
  if (args.length && (args.length !== 2 || !["--check", "--save"].includes(mode))) {
    throw new Error(usage);
  }
  const current = inventory();
  if (mode === "--check") return check(file, current);
  const output = current.join("\n") + "\n";
  if (mode === "--save") writeFileSync(file, output, { flag: "wx" });
  else process.stdout.write(output);
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(`Raycast setup check failed: ${error.message}`);
  process.exitCode = 2;
}
