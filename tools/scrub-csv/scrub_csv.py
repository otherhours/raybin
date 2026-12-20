#!/usr/bin/env python3
"""Zero-dependency CLI to scrub or pseudonymize financial CSV/TSV exports.

Matches the column detection, redaction, formula-escaping, and anonymization
behavior of tools/ledger-lens/index.html using only the Python standard library.
"""

from __future__ import annotations

import argparse
import csv
import io
import os
import re
import secrets
import sys
from datetime import datetime
from pathlib import Path

HEADER_KEYWORDS = re.compile(
    r"(date|amount|debit|credit|description|merchant|payee|transaction|category|account)",
    re.IGNORECASE,
)

TRANSFER_CAT_RE = re.compile(
    r"^(transfers?|credit card payments?|card payments?|internal transfers?|account transfers?)$",
    re.IGNORECASE,
)

INCOME_HINT_RE = re.compile(r"payroll|salary|income|dividend|interest paid", re.IGNORECASE)

PII_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b"), "[EMAIL]"),
    (re.compile(r"\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b"), "[PHONE]"),
    (re.compile(r"\b\d{3}-\d{2}-\d{4}\b"), "[SSN]"),
    (re.compile(r"\b\d{2}-\d{7}\b"), "[EIN]"),
    (re.compile(r"\b\d(?:[ -]?\d){7,18}\b"), "[NUM]"),
    (re.compile(r"#\d{3,}"), "#[ID]"),
    (re.compile(r"\b((?:ending|acct|account|card)\s*(?:in\s*)?#?)\d{4,7}\b", re.IGNORECASE), r"\1[TAIL]"),
    (
        re.compile(
            r"\b((?:zelle|venmo|paypal|cash\s*app)\s+(?:to|from)\s+)"
            r"[A-Za-z][A-Za-z'\u2019-]+(?:\s+[A-Za-z][A-Za-z'\u2019-]+){0,2}",
            re.IGNORECASE,
        ),
        r"\1[PERSON]",
    ),
)

MONTHS = {
    "jan": 1, "january": 1, "feb": 2, "february": 2, "mar": 3, "march": 3,
    "apr": 4, "april": 4, "may": 5, "jun": 6, "june": 6, "jul": 7, "july": 7,
    "aug": 8, "august": 8, "sep": 9, "sept": 9, "september": 9,
    "oct": 10, "october": 10, "nov": 11, "november": 11, "dec": 12, "december": 12,
}

FORMULA_PREFIX_RE = re.compile(r"^[=+\-@\t\r]")


def scrub_text(val: str) -> str:
    out = val or ""
    for pattern, repl in PII_PATTERNS:
        out = pattern.sub(repl, out)
    return out


def csv_safe(val: object, is_numeric: bool = False) -> str:
    s = "" if val is None else str(val)
    if not is_numeric and FORMULA_PREFIX_RE.match(s):
        return "'" + s
    return s


class AliasMap:
    def __init__(self, prefix: str, pad: int) -> None:
        self._prefix = prefix
        self._pad = pad
        self._map: dict[str, str] = {}

    def get(self, value: str) -> str:
        key = value or ""
        if not key:
            return ""
        alias = self._map.get(key)
        if alias is None:
            alias = f"{self._prefix}{len(self._map) + 1:0{self._pad}d}"
            self._map[key] = alias
        return alias


def parse_delimited(text: str) -> tuple[list[str], list[list[str]], int]:
    if text.startswith("\ufeff"):
        text = text[1:]
    first_non_empty = next((line for line in text.splitlines() if line.strip()), "")
    delim = "\t" if first_non_empty.count("\t") > first_non_empty.count(",") else ","

    reader = csv.reader(io.StringIO(text, newline=""), delimiter=delim)
    rows = [row for row in reader if any(cell.strip() for cell in row)]
    if len(rows) < 2:
        raise ValueError("File needs a header row and at least one transaction row.")

    header_idx = 0
    for i in range(min(10, len(rows) - 1)):
        r = rows[i]
        if len(r) >= 2 and sum(1 for c in r if HEADER_KEYWORDS.search(c.strip())) >= 2:
            header_idx = i
            break

    headers = [h.strip() for h in rows[header_idx]]
    data = [r for r in rows[header_idx + 1 :] if len(r) >= 2]
    return headers, data, header_idx


def find_col(headers: list[str], candidates: list[str], exclude: set[int] | None = None) -> int:
    excl = exclude or set()
    lower = [h.lower().strip() for h in headers]
    for cand in candidates:
        for i, h in enumerate(lower):
            if i not in excl and h == cand:
                return i
    for cand in candidates:
        for i, h in enumerate(lower):
            if i not in excl and cand in h:
                return i
    return -1


def detect_columns(headers: list[str]) -> dict[str, int]:
    date_idx = find_col(
        headers,
        ["transaction date", "date", "posted date", "posting date", "post date", "order date", "value date", "timestamp"],
    )
    amount_idx = find_col(
        headers,
        ["amount", "transaction amount", "amount (usd)", "net amount", "total", "value"],
    )
    debit_idx = find_col(headers, ["debit", "withdrawal", "outflow", "charge", "money out"], {date_idx})
    credit_idx = find_col(headers, ["credit", "deposit", "inflow", "payment", "money in"], {date_idx, debit_idx})
    use_split = amount_idx == -1 and (debit_idx != -1 or credit_idx != -1)

    excl_amt = {date_idx}
    if use_split:
        excl_amt.update(x for x in (debit_idx, credit_idx) if x >= 0)
    elif amount_idx >= 0:
        excl_amt.add(amount_idx)

    title_idx = find_col(
        headers,
        ["merchant", "description", "payee", "transaction", "name", "title", "item", "counterparty", "original statement"],
        excl_amt,
    )
    cat_idx = find_col(headers, ["category", "group", "subcategory", "budget group", "classification"], excl_amt | {title_idx})
    acct_idx = find_col(headers, ["account", "account name", "card", "bank", "source", "institution"], excl_amt | {title_idx, cat_idx})
    return {
        "date": date_idx,
        "amount": -1 if use_split else amount_idx,
        "debit": debit_idx if use_split else -1,
        "credit": credit_idx if use_split else -1,
        "title": title_idx,
        "category": cat_idx,
        "account": acct_idx,
    }


def detect_date_order(rows: list[list[str]], date_idx: int) -> str:
    if date_idx < 0:
        return "MDY"
    first_gt_12 = 0
    second_gt_12 = 0
    for row in rows[:200]:
        if date_idx >= len(row):
            continue
        m = re.match(r"^(\d{1,2})[-/](\d{1,2})[-/]\d{2,4}", row[date_idx].strip())
        if m:
            if int(m.group(1)) > 12:
                first_gt_12 += 1
            if int(m.group(2)) > 12:
                second_gt_12 += 1
    return "DMY" if first_gt_12 > second_gt_12 else "MDY"


def parse_date(raw: str, order: str = "MDY") -> str | None:
    s = (raw or "").strip()
    if not s:
        return None
    s = re.sub(r"\s*\([A-Za-z]{2,5}(?:[+-]\d{1,2})?\)\s*$", "", s).strip()

    m = re.match(r"^(\d{4})[-/](\d{1,2})[-/](\d{1,2})", s)
    if m:
        y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
        try:
            return datetime(y, mo, d).strftime("%Y-%m-%d")
        except ValueError:
            return None

    m = re.match(r"^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})", s)
    if m:
        y = int(m.group(3))
        if y < 100:
            y += 1900 if y >= 70 else 2000
        a, b = int(m.group(1)), int(m.group(2))
        mo, d = (b, a) if order == "DMY" else (a, b)
        try:
            return datetime(y, mo, d).strftime("%Y-%m-%d")
        except ValueError:
            return None

    m = re.match(r"^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})", s)
    if m and m.group(1).lower() in MONTHS:
        try:
            return datetime(int(m.group(3)), MONTHS[m.group(1).lower()], int(m.group(2))).strftime("%Y-%m-%d")
        except ValueError:
            return None

    m = re.match(r"^(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})", s)
    if m and m.group(2).lower() in MONTHS:
        try:
            return datetime(int(m.group(3)), MONTHS[m.group(2).lower()], int(m.group(1))).strftime("%Y-%m-%d")
        except ValueError:
            return None

    return None


def parse_amount(raw: str | None) -> float | None:
    if raw is None:
        return None
    s = raw.strip()
    if not s:
        return None

    neg = False
    if s.startswith("(") and s.endswith(")"):
        neg = True
        s = s[1:-1]

    if re.search(r"\bDR\b", s, re.IGNORECASE):
        neg = True
        s = re.sub(r"\bDR\b", "", s, flags=re.IGNORECASE)
    elif re.search(r"\bCR\b", s, re.IGNORECASE):
        s = re.sub(r"\bCR\b", "", s, flags=re.IGNORECASE)

    s = re.sub(r"[$€£¥\s]", "", s)
    if s.startswith("-"):
        neg = True
        s = s[1:]
    elif s.startswith("+"):
        s = s[1:]

    if "," in s and "." in s:
        if s.rfind(",") > s.rfind("."):
            s = s.replace(".", "").replace(",", ".")
        else:
            s = s.replace(",", "")
    elif "," in s:
        parts = s.split(",")
        if len(parts) == 2 and len(parts[1]) <= 2:
            s = s.replace(",", ".")
        else:
            s = s.replace(",", "")

    try:
        val = float(s)
    except ValueError:
        return None
    return -val if neg else val


def cell(row: list[str], idx: int) -> str:
    return row[idx].strip() if 0 <= idx < len(row) else ""


def process_csv(
    src_text: str,
    mode: str,
    date_order: str | None = None,
    auto_flip: bool = True,
    exclude_transfers: bool = False,
    exclude_zero: bool = False,
) -> tuple[list[str], list[list[str]], dict[str, int], int]:
    headers, data, skipped_preamble = parse_delimited(src_text)
    mapping = detect_columns(headers)
    if mapping["date"] < 0:
        raise ValueError("Could not detect a Date column.")
    if mapping["amount"] < 0 and mapping["debit"] < 0 and mapping["credit"] < 0:
        raise ValueError("Could not detect an Amount or Debit/Credit column.")

    resolved_order = date_order.upper() if date_order else detect_date_order(data, mapping["date"])
    use_split = mapping["amount"] < 0

    parsed: list[dict[str, object]] = []
    pos_count = 0
    neg_count = 0
    skipped_rows = 0

    for row in data:
        iso = parse_date(cell(row, mapping["date"]), resolved_order)
        if not iso:
            skipped_rows += 1
            continue

        if use_split:
            dr = parse_amount(cell(row, mapping["debit"])) if mapping["debit"] >= 0 else None
            cr = parse_amount(cell(row, mapping["credit"])) if mapping["credit"] >= 0 else None
            if dr is None and cr is None:
                skipped_rows += 1
                continue
            signed = (0.0 if cr is None else abs(cr)) - (0.0 if dr is None else abs(dr))
        else:
            signed_opt = parse_amount(cell(row, mapping["amount"]))
            if signed_opt is None:
                skipped_rows += 1
                continue
            signed = signed_opt

        if signed > 0:
            pos_count += 1
        elif signed < 0:
            neg_count += 1

        parsed.append(
            {
                "iso": iso,
                "signed": signed,
                "title": cell(row, mapping["title"]),
                "category": cell(row, mapping["category"]),
                "account": cell(row, mapping["account"]),
            }
        )

    looks_like_expenses = (
        auto_flip
        and pos_count > 0
        and neg_count == 0
        and not any(INCOME_HINT_RE.search(f"{r['category']} {r['title']}") for r in parsed)
    )

    out_headers = ["Date"]
    if mode != "no-descriptions" and mapping["title"] >= 0:
        out_headers.append("Description")
    out_headers.append("Amount")
    if mapping["category"] >= 0:
        out_headers.append("Category")
    if mode != "no-descriptions" and mapping["account"] >= 0:
        out_headers.append("Account")

    payee_alias = AliasMap("Payee_", 3)
    cat_alias = AliasMap("Cat_", 2)
    acct_alias = AliasMap("Acct_", 2)
    rng = secrets.SystemRandom()

    out_rows: list[list[str]] = []
    for r in parsed:
        amt = float(r["signed"])
        if looks_like_expenses:
            amt = -amt
        cat = str(r["category"])
        if exclude_transfers and cat and TRANSFER_CAT_RE.match(cat):
            continue
        if exclude_zero and amt == 0.0:
            continue

        if mode == "dummy":
            amt = round(amt * rng.uniform(0.75, 1.25), 2)

        row_out = [csv_safe(r["iso"])]
        if mode != "no-descriptions" and mapping["title"] >= 0:
            title = str(r["title"])
            row_out.append(csv_safe(payee_alias.get(title) if mode == "dummy" else scrub_text(title)))
        row_out.append(csv_safe(f"{amt:.2f}", is_numeric=True))
        if mapping["category"] >= 0:
            row_out.append(csv_safe(cat_alias.get(cat) if mode == "dummy" else scrub_text(cat)))
        if mode != "no-descriptions" and mapping["account"] >= 0:
            acct = str(r["account"])
            row_out.append(csv_safe(acct_alias.get(acct) if mode == "dummy" else scrub_text(acct)))
        out_rows.append(row_out)

    meta = {"skipped_preamble": skipped_preamble, "skipped_rows": skipped_rows}
    return [csv_safe(h) for h in out_headers], out_rows, meta, len(out_rows)


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        description=(
            "Scrub or pseudonymize a financial CSV/TSV export using only the Python stdlib. "
            "Drops unmapped columns, escapes spreadsheet formulas, and uses non-identifying "
            "default output filenames (ledger-export.<mode>.csv)."
        )
    )
    p.add_argument("input", nargs="?", help="Path to input CSV or TSV file.")
    p.add_argument(
        "--mode",
        choices=["no-descriptions", "redacted", "dummy"],
        default="redacted",
        help=(
            "no-descriptions: exact Date, Amount, redacted Category (drops descriptions/accounts). "
            "redacted (default): regex-masks emails, phones, SSN/EIN, digit runs, #IDs, short account tails, "
            "and P2P memo prefixes. Arbitrary names and street addresses are NOT redacted. "
            "dummy: fresh sequential aliases (Payee_001, Cat_01, Acct_01) and random +/-25%% amount jitter "
            "(exact dates preserved)."
        ),
    )
    p.add_argument("-o", "--output", help="Output path (default: ledger-export.<mode>.csv in cwd).")
    p.add_argument("--date-order", choices=["mdy", "dmy"], help="Override automatic date-order detection.")
    p.add_argument("--no-auto-flip", action="store_true", help="Do not flip positive-only expense exports to negative.")
    p.add_argument("--exclude-transfers", action="store_true", help="Drop rows whose Category is Transfer / Credit Card Payment.")
    p.add_argument("--exclude-zero", action="store_true", help="Drop $0.00 rows.")
    p.add_argument("--force", action="store_true", help="Allow overwriting an existing output file.")
    p.add_argument("--check", action="store_true", help="Validate that scrub_csv.py is runnable and exit.")
    return p


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if args.check:
        print(f"scrub_csv.py OK (Python {sys.version.split()[0]})")
        return 0
    if not args.input:
        print("Error: input CSV/TSV path is required (or pass --check).", file=sys.stderr)
        return 2

    src = Path(args.input)
    if not src.is_file():
        print(f"Error: input file not found: {src}", file=sys.stderr)
        return 2

    dst = Path(args.output) if args.output else Path(f"ledger-export.{args.mode}.csv")
    if dst.exists() and not args.force:
        print(f"Error: output already exists: {dst} (use --force to overwrite).", file=sys.stderr)
        return 2

    try:
        src_text = src.read_text(encoding="utf-8")
        out_headers, out_rows, meta, count = process_csv(
            src_text,
            mode=args.mode,
            date_order=args.date_order,
            auto_flip=not args.no_auto_flip,
            exclude_transfers=args.exclude_transfers,
            exclude_zero=args.exclude_zero,
        )
    except (OSError, ValueError, UnicodeDecodeError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    flags = os.O_WRONLY | os.O_CREAT | (os.O_TRUNC if args.force else os.O_EXCL)
    fd = os.open(dst, flags, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8", newline="") as fh:
        writer = csv.writer(fh)
        writer.writerow(out_headers)
        writer.writerows(out_rows)

    print(f"Wrote {count} rows to {dst} (mode={args.mode}, skipped_rows={meta['skipped_rows']}, skipped_preamble={meta['skipped_preamble']})")
    if args.mode == "redacted":
        print("Note: arbitrary personal names and street addresses are not automatically redacted.", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
