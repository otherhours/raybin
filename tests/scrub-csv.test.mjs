import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(new URL("../tools/scrub-csv/scrub_csv.py", import.meta.url));
const hasPython3 = spawnSync("python3", ["--version"]).status === 0;

test("scrub_csv.py --check reports runnable status", { skip: !hasPython3 }, () => {
  const res = spawnSync("python3", [scriptPath, "--check"], { encoding: "utf8" });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /scrub_csv\.py OK/);
});

test("scrub_csv.py redacted mode drops unmapped columns, scrubs PII/categories, neutralizes formulas, and sets 0600 mode", { skip: !hasPython3 }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "raybin-scrub-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const input = join(dir, "jsmith-bank-2025.csv");
  writeFileSync(
    input,
    [
      "Account Export",
      "Period: Jan 2025 - Feb 2025",
      "",
      "Date,Description,Debit,Credit,Category,Account,Account Number,Notes",
      '25/01/2025,"=HYPERLINK(""http://x"",""c"")","€12,50","","mail user@example.invalid","Checking ending 4821","123456789012","secret"',
      '01/02/2025,"Zelle to Jane Doe; SSN 000-00-0000 EIN 12-3456789 acct 1234-5678-9012-3456 ref #9876 phone 555-010-1234","","€2.400,00","Income","Checking ending 4821","123456789012","keep out"',
    ].join("\n"),
    "utf8",
  );

  const res = spawnSync("python3", [scriptPath, input, "--mode", "redacted"], { cwd: dir, encoding: "utf8" });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stderr, /not automatically redacted/i);

  const outPath = join(dir, "ledger-export.redacted.csv");
  const out = readFileSync(outPath, "utf8");
  assert.ok(out.includes("'=HYPERLINK("));
  assert.ok(out.includes("mail [EMAIL]"));
  assert.ok(out.includes("Checking ending [TAIL]"));
  assert.ok(out.includes("Zelle to [PERSON]; SSN [SSN] EIN [EIN] acct [NUM] ref #[ID] phone [PHONE]"));
  assert.ok(out.includes(",-12.50,"));
  assert.ok(out.includes(",2400.00,"));
  assert.equal(out.includes("123456789012"), false);
  assert.equal(out.includes("keep out"), false);
  assert.equal(out.includes("jsmith"), false);
  if (process.platform !== "win32") {
    assert.equal(statSync(outPath).mode & 0o777, 0o600);
  }
});

test("scrub_csv.py no-descriptions and dummy modes, filters, and overwrite guard", { skip: !hasPython3 }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "raybin-scrub-modes-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const input = join(dir, "private-export.csv");
  writeFileSync(
    input,
    [
      "Date,Description,Amount,Category,Account",
      "2025-05-01,Corner Cafe,-10.00,Dining,Card ending 4821",
      "2025-05-02,Grocery Store,-100.00,Groceries,Card ending 4821",
      "2025-05-03,Internal Transfer,-500.00,Transfer,Checking",
      "2025-05-04,Zero Auth,0.00,Other,Card ending 4821",
    ].join("\n"),
    "utf8",
  );

  // no-descriptions with transfer and zero exclusions
  let res = spawnSync(
    "python3",
    [scriptPath, input, "--mode", "no-descriptions", "--exclude-transfers", "--exclude-zero"],
    { cwd: dir, encoding: "utf8" },
  );
  assert.equal(res.status, 0, res.stderr);
  const noDesc = readFileSync(join(dir, "ledger-export.no-descriptions.csv"), "utf8");
  assert.match(noDesc, /^Date,Amount,Category\r?\n/);
  assert.equal(noDesc.includes("Corner Cafe"), false);
  assert.equal(noDesc.includes("Transfer"), false);
  assert.equal(noDesc.includes("Zero Auth"), false);
  assert.equal(noDesc.split(/\r?\n/).filter(Boolean).length, 3);

  // Refuses overwrite without --force
  res = spawnSync("python3", [scriptPath, input, "--mode", "no-descriptions"], { cwd: dir, encoding: "utf8" });
  assert.equal(res.status, 2);

  // Dummy mode: sequential aliases and varying random jitter across runs
  const d1 = join(dir, "d1.csv");
  const d2 = join(dir, "d2.csv");
  assert.equal(spawnSync("python3", [scriptPath, input, "--mode", "dummy", "-o", d1], { cwd: dir, encoding: "utf8" }).status, 0);
  assert.equal(spawnSync("python3", [scriptPath, input, "--mode", "dummy", "-o", d2], { cwd: dir, encoding: "utf8" }).status, 0);
  const dummy1 = readFileSync(d1, "utf8");
  const dummy2 = readFileSync(d2, "utf8");
  assert.ok(dummy1.includes("Payee_001"));
  assert.ok(dummy1.includes("Payee_002"));
  assert.ok(dummy1.includes("Cat_01"));
  assert.ok(dummy1.includes("Acct_01"));
  assert.equal(dummy1.includes("Corner Cafe"), false);
  assert.equal(dummy1.includes("4821"), false);
  assert.notEqual(dummy1, dummy2, "dummy jitter should vary across runs");
});

test("scrub_csv.py preserves multi-line quoted fields and handles positive-only expense CSVs", { skip: !hasPython3 }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "raybin-scrub-ml-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const input = join(dir, "card.csv");
  writeFileSync(
    input,
    'Date,Description,Amount\n"2025-06-01","Shop\nLine 2",$25.00\n',
    "utf8",
  );
  const out = join(dir, "out.csv");
  const res = spawnSync("python3", [scriptPath, input, "--mode", "redacted", "-o", out], { encoding: "utf8" });
  assert.equal(res.status, 0, res.stderr);
  const text = readFileSync(out, "utf8");
  assert.ok(text.includes("2025-06-01"));
  assert.ok(text.includes("-25.00"));
});
