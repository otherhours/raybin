import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const scriptPath = fileURLToPath(new URL("../scripts/open-ledger-lens.sh", import.meta.url));
const htmlPath = fileURLToPath(new URL("../tools/ledger-lens/index.html", import.meta.url));

function extractInlineScript(html) {
  const openTag = "<script>";
  const closeTag = "</script>";
  const start = html.indexOf(openTag);
  assert.notEqual(start, -1, "index.html must contain an inline script");
  const bodyStart = start + openTag.length;
  const end = html.indexOf(closeTag, bodyStart);
  assert.notEqual(end, -1, "index.html inline script must be closed");
  return html.slice(bodyStart, end);
}

function loadHelpers() {
  const html = readFileSync(htmlPath, "utf8");
  const inline = extractInlineScript(html);
  const src = [
    inline.slice(inline.indexOf("const PII_PATTERNS"), inline.indexOf("const state")),
    inline.slice(inline.indexOf("function parseDelimited("), inline.indexOf("function fmtMoney(")),
    "({ parseDelimited, detectDateOrder, detectCurrency, parseDate, toISODate, parseAmount, detectColumns, scrubText, hashHex6 })",
  ].join("\n");
  return vm.runInNewContext(src, Object.create(null));
}

test("open-ledger-lens.sh --check verifies index.html without opening a browser", () => {
  const res = spawnSync(scriptPath, ["--check"], { encoding: "utf8" });
  assert.equal(res.status, 0, res.stderr);
});

test("Ledger Lens HTML is offline with strict CSP, no external URLs, no innerHTML, and valid JS", () => {
  const html = readFileSync(htmlPath, "utf8");
  assert.match(html, /Content-Security-Policy[^>]*connect-src 'none'/);
  const urls = (html.match(/https?:\/\/[^\s"'<>]+/g) || []).filter((u) => u !== "http://www.w3.org/2000/svg");
  assert.deepEqual(urls, []);
  const inline = extractInlineScript(html);
  assert.equal(inline.includes("innerHTML"), false, "inline script must not use innerHTML");
  assert.doesNotThrow(() => new vm.Script(inline));
});

test("parses bank preamble, split Debit/Credit columns, DMY dates, and EUR currency", () => {
  const api = loadHelpers();
  const csv = [
    "Account Export",
    "Statement Period: Jan 2025 - Feb 2025",
    "",
    "Date,Description,Debit,Credit,Category",
    '25/01/2025,"Corner Bakery","€12,50","",Dining',
    '01/02/2025,"Client Deposit","","€2.400,00",Income',
  ].join("\n");
  const parsed = api.parseDelimited(csv);
  assert.equal(parsed.skippedPreamble, 2);
  const cols = api.detectColumns(parsed.headers);
  assert.equal(cols.date, 0);
  assert.equal(cols.amount, -1);
  assert.equal(cols.debit, 2);
  assert.equal(cols.credit, 3);
  assert.equal(api.detectDateOrder(parsed.data, cols.date), "DMY");
  assert.equal(api.detectCurrency(parsed.data, [cols.debit, cols.credit]), "€");
  assert.equal(api.toISODate(api.parseDate(parsed.data[0][cols.date], "DMY")), "2025-01-25");
  assert.equal(api.parseAmount(parsed.data[0][cols.debit]), 12.5);
  assert.equal(api.parseAmount(parsed.data[1][cols.credit]), 2400);
});

test("parses accounting negatives, DR/CR markers, TSV, and redacts PII patterns", () => {
  const api = loadHelpers();
  assert.equal(api.parseAmount("($18.50)"), -18.5);
  assert.equal(api.parseAmount("45.20 DR"), -45.2);
  assert.equal(api.parseAmount("100.00 CR"), 100);

  const tsv = "Transaction Date\tPayee\tAmount\n2025-11-04\tGrocery Co\t-54.22";
  const tsvCols = api.detectColumns(api.parseDelimited(tsv).headers);
  assert.deepEqual({ date: tsvCols.date, title: tsvCols.title, amount: tsvCols.amount }, { date: 0, title: 1, amount: 2 });

  const scrubbed = api.scrubText("SSN 000-00-0000 acct 1234-5678-9012-3456 ref #9876 mail user@example.invalid phone 555-010-1234");
  assert.equal(scrubbed, "SSN [SSN] acct [NUM] ref #[ID] mail [EMAIL] phone [PHONE]");
  assert.equal(api.hashHex6("Test Payee"), api.hashHex6("Test Payee"));
});
