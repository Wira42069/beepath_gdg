#!/usr/bin/env python3
"""Turn a raw certificate-archive export into a BeePath dataset (data/<name>/).

    python3 scripts/import_scraped.py raw/archive.json --out data/binus
    python3 scripts/import_scraped.py raw/archive.csv  --out data/binus --field-map scripts/field_map.example.json

Input: a JSON array (or {"items": [...]}) or a CSV with one row per certificate.
This script does NOT scrape. It only converts a file you already have.

What it does
  1. Keeps ONLY certificate fields: title, archive code, issuer, institution, category, description,
     learning outcomes (full text, with paragraphs and lists), credit-earning label and course-credit
     options, url, price, duration, level, provider type.
     Everything else in the raw rows (names, emails, anything personal) is dropped.
  2. Replaces anything in the kept text that looks like an email or a long ID number with "[removed]",
     and reports how many certificates needed it.
  3. Removes duplicates (same name and issuer). Of each set it always keeps the same copy (the lowest
     archive code), filling gaps from the others, so the result doesn't depend on list order.
  4. Gives each certificate a stable id from the Binus archive's own record id when the export has one
     (archiveId), so reviews keep pointing at the right certificate across re-imports.
  5. Suggests certificate -> stage matches with a KEYWORD BASELINE using the keywords in data/roles.json.
     This is a rough first pass (method: "keyword"); refine it with the offline LLM tagging and review.
  6. Keeps hand-made matches: rows with "method": "manual" already in <out>/mappings.json survive a
     re-import (unless their certificate is gone, which is reported).

Afterwards: re-apply cached AI tags (npm run tag -- --dataset <name> --apply-only), run
scripts/validate_data.py, then npm run db:seed -- --dataset <name>. Keep raw files and data/<name>/
out of git (see .gitignore).
"""
import argparse, csv, datetime, hashlib, json, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FIELDS = ["title", "code", "archive_id", "issuer", "institution", "category", "description", "outcomes",
          "credit_earning", "credit_options", "url", "price", "hours", "level", "provider_type"]
TEXT_LIMIT = 10000  # long enough for any archive description; only guards against junk
EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")
LONG_NUMBER = re.compile(r"\b\d{10,}\b")


def load_raw(path):
    p = Path(path)
    if p.suffix.lower() == ".csv":
        with p.open(newline="", encoding="utf-8-sig") as f:
            return list(csv.DictReader(f))
    data = json.loads(p.read_text(encoding="utf-8"))
    if isinstance(data, dict):
        data = next((v for v in data.values() if isinstance(v, list)), [])
    if not isinstance(data, list):
        sys.exit("Raw file must contain a list of certificate rows.")
    return data


def pick(row, names):
    """names: a column name or a list of fallback names."""
    for n in ([names] if isinstance(names, str) else names):
        if n in row and row[n] not in (None, ""):
            return row[n]
    return None


def clean(s, limit):
    """One line: tags removed, all whitespace collapsed. For names, codes and labels."""
    if s is None:
        return None
    s = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", str(s))).strip()
    return s[:limit] or None


def clean_text(s, limit=TEXT_LIMIT):
    """Multi-line text: keeps paragraphs and list lines, removes tags and extra spaces."""
    if s is None:
        return None
    s = str(s).replace("\r\n", "\n").replace("\r", "\n")
    s = re.sub(r"(?i)<br\s*/?>|</p>|</li>", "\n", s)
    s = re.sub(r"<[^>]+>", " ", s)
    lines = [re.sub(r"[ \t\f\v\u00a0]+", " ", line).strip() for line in s.split("\n")]
    s = re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()
    return s[:limit].rstrip() or None


CREDIT_KEYS = ("mapId", "info", "certificates", "courseInfo", "courses", "note")
# The archive shows these from the point of view of the student who is signed in, so they describe
# the scraping student's own curriculum. They are personal and wrong for everyone else: remove them.
OWN_CURRICULUM = re.compile(r"\s*-?\s*\((?:not\s+)?in\s+your\s+curriculum\)", re.I)
COURSE_START = re.compile(r"(?<=[^A-Z\n])\s*(?=[A-Z]{2,6}\d{4,}\s*-)")
NONCREDIT = re.compile(r"^submit your certification as a non credit", re.I)


def clean_credit(options):
    """Course-credit options from the archive's detail page. Keeps only real course mappings: the
    generic "submit as non credit (DPI)" option is the same for every certificate."""
    if not isinstance(options, list):
        return None
    out = []
    for o in options:
        if not isinstance(o, dict) or o.get("mapId") == "noncredit" or NONCREDIT.search(str(o.get("info") or "")):
            continue
        item = {}
        for k in CREDIT_KEYS:
            v = o.get(k)
            if v is None:
                continue
            v = OWN_CURRICULUM.sub("", str(v))
            if k == "courses":
                v = COURSE_START.sub("\n", v)
            v = clean_text(v, 2000)
            if v and not (k == "note" and re.fullmatch(r"view score rubric", v, re.I)):
                item[k] = v
        if item.get("courses"):
            out.append(item)
    return out or None


def code_number(code):
    m = re.search(r"\d+", code or "")
    return int(m.group()) if m else None


def parse_price(v):
    if v in (None, ""):
        return None
    if isinstance(v, (int, float)):
        return {"amount": max(0, int(v)), "currency": "IDR"}
    s = str(v).strip().lower()
    if re.search(r"\b(free|gratis)\b", s):
        return {"amount": 0, "currency": "IDR"}
    if "$" in s or "usd" in s:
        m = re.search(r"\d+(?:[.,]\d+)?", s)
        return {"amount": float(m.group().replace(",", ".")), "currency": "USD"} if m else None
    digits = re.sub(r"[^\d]", "", s)  # "Rp 450.000" -> 450000
    return {"amount": int(digits), "currency": "IDR"} if digits else None


# Units the archive uses (English and Indonesian). Only hours and minutes convert to study hours:
# "2 Hari" (days) or "1 Bulan" (months) says how long a programme runs, not how many hours it takes.
HOUR_UNITS = re.compile(r"\b(hours?|hrs?|jam)\b")
MINUTE_UNITS = re.compile(r"\b(minutes?|mins?|menit)\b")
NUMBER_RANGE = re.compile(r"(\d+(?:[.,]\d+)?)(?:\s*(?:-|\u2013|to|sampai|s/d)\s*(\d+(?:[.,]\d+)?))?")


HOURS_PART = re.compile(r"(\d+(?:[.,]\d+)?)\s*(?:(?:-|\u2013|to|sampai|s/d)\s*\d+(?:[.,]\d+)?\s*)?(?:hours?|hrs?|jam)\b")
MINUTES_PART = re.compile(r"(\d+(?:[.,]\d+)?)\s*(?:(?:-|\u2013|to|sampai|s/d)\s*\d+(?:[.,]\d+)?\s*)?(?:minutes?|mins?|menit)\b")


def parse_hours(v):
    """Study hours as a number, or None when the text is not in hours/minutes.
    "2 hours 34 minutes" -> 2.6; ranges use the low end; notes in brackets are ignored."""
    if v in (None, ""):
        return None
    if isinstance(v, (int, float)):
        return float(v) if v > 0 else None
    s = re.sub(r"\([^)]*\)", " ", str(v).lower())
    h, m = HOURS_PART.search(s), MINUTES_PART.search(s)
    if not h and not m:
        return None
    n = (float(h.group(1).replace(",", ".")) if h else 0) + (float(m.group(1).replace(",", ".")) / 60 if m else 0)
    return max(0.1, round(n, 1)) if n > 0 else None


def parse_level(v):
    s = str(v or "").lower()
    for key, name in (("begin", "Beginner"), ("dasar", "Beginner"), ("inter", "Intermediate"), ("menengah", "Intermediate"), ("advan", "Advanced"), ("lanjut", "Advanced")):
        if key in s:
            return name
    return None


def scrub(text):
    """Remove anything that looks like an email or an ID number. Returns (text, changed)."""
    if not text:
        return text, False
    out = LONG_NUMBER.sub("[removed]", EMAIL.sub("[removed]", text))
    return out, out != text


def safe_url(v):
    s = str(v or "").strip()
    return s if re.match(r"^https?://", s, re.I) else None


CORE_FIELDS = {"id", "title", "issuer", "category", "providerType", "url", "price", "hours", "level", "source", "sample"}


def stable_id(title, issuer, url):
    h = hashlib.sha1(f"{title}|{issuer}|{url or ''}".lower().encode()).hexdigest()[:10]
    return f"b-{h}"


def record_id(archive_id):
    """Id from the Binus archive's own record id: stable even if the name or code is edited."""
    return "b-" + hashlib.sha1(str(archive_id).strip().lower().encode()).hexdigest()[:10]


def kw_regex(kw):
    return re.compile(rf"(?<![a-z0-9]){re.escape(kw.lower())}(?![a-z0-9])")


def suggest(cert, skills, min_conf, top_n):
    title = cert["title"].lower()
    rest = " ".join(str(cert.get(k) or "") for k in ("category", "description")).lower()
    scored = []
    for sk in skills:
        t_hits = sum(1 for kw in sk["keywords"] if kw_regex(kw).search(title))
        o_hits = sum(1 for kw in sk["keywords"] if not kw_regex(kw).search(title) and kw_regex(kw).search(rest))
        conf = round(min(1.0, (2 * t_hits + o_hits) / 4), 2)
        if conf >= min_conf:
            scored.append((conf, sk["id"]))
    scored.sort(reverse=True)
    return scored[:top_n]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("raw")
    ap.add_argument("--out", required=True, help="output folder, e.g. data/binus")
    ap.add_argument("--field-map", help="JSON: BeePath field -> raw column name (or list of fallbacks)")
    ap.add_argument("--roles", default=str(ROOT / "data" / "roles.json"))
    ap.add_argument("--min-confidence", type=float, default=0.5)
    ap.add_argument("--top-skills", type=int, default=3, help="max skills mapped per certificate")
    ap.add_argument("--source", default="binus_archive")
    ap.add_argument("--label", default="Binus archive data")
    args = ap.parse_args()

    fmap = {f: f for f in FIELDS}
    if args.field_map:
        fmap.update(json.loads(Path(args.field_map).read_text(encoding="utf-8")))

    roles = json.loads(Path(args.roles).read_text(encoding="utf-8"))
    skills = [s for r in roles if r["status"] == "available" for s in r["skills"]]

    rows = load_raw(args.raw)
    candidates, scrubbed, skipped_empty = [], 0, 0
    for pos, row in enumerate(rows):
        fields = {
            "title": clean(pick(row, fmap["title"]), 200),
            "issuer": clean(pick(row, fmap["issuer"]), 120),
            "institution": clean(pick(row, fmap["institution"]), 120),
            "category": clean(pick(row, fmap["category"]), 80),
            "description": clean_text(pick(row, fmap["description"])),
            "outcomes": clean_text(pick(row, fmap["outcomes"])),
        }
        changed = False
        for k, v in fields.items():
            fields[k], c = scrub(v)
            changed = changed or c
        credit = clean_credit(pick(row, fmap["credit_options"]))
        for item in credit or []:
            for k, v in item.items():
                item[k], c = scrub(v)
                changed = changed or c
        title, issuer = fields["title"], fields["issuer"]
        if not title:
            skipped_empty += 1
            continue
        scrubbed += changed
        code = clean(pick(row, fmap["code"]), 20)
        archive_id = clean(pick(row, fmap["archive_id"]), 80)
        url = safe_url(pick(row, fmap["url"]))
        ptype_raw = str(pick(row, fmap["provider_type"]) or issuer or "").lower()
        duration_raw = pick(row, fmap["hours"])
        if archive_id:
            cid = record_id(archive_id)
        else:
            cid = stable_id(code or title, "" if code else (issuer or ""), None if code else url)
        cert = {
            "id": cid,
            "title": title, "code": code, "issuer": issuer, "institution": fields["institution"],
            "category": fields["category"], "description": fields["description"], "outcomes": fields["outcomes"],
            "creditEarning": clean(pick(row, fmap["credit_earning"]), 80),
            "creditOptions": credit,
            "providerType": "campus" if re.search(r"binus|bina nusantara|campus|internal", ptype_raw) else "third_party",
            "url": url,
            "price": parse_price(pick(row, fmap["price"])),
            "hours": parse_hours(duration_raw),
            "durationText": clean(duration_raw, 60) if isinstance(duration_raw, str) else None,
            "level": parse_level(pick(row, fmap["level"])),
            "source": args.source, "sample": False,
        }
        candidates.append((pos, cert))

    # The archive sometimes lists one certificate twice under two codes; students should see it once.
    # Always keep the same copy (lowest code, then lowest id) and fill its gaps from the others.
    groups = {}
    for pos, cert in candidates:
        groups.setdefault((cert["title"].lower(), (cert["issuer"] or "").lower()), []).append((pos, cert))
    certs, dupes = [], 0
    for members in sorted(groups.values(), key=lambda m: min(p for p, _ in m)):
        members.sort(key=lambda pc: (code_number(pc[1]["code"]) is None, code_number(pc[1]["code"]) or 0, pc[1]["id"]))
        keep = dict(members[0][1])
        for _, other in members[1:]:
            for k, v in other.items():
                if keep.get(k) in (None, "") and v not in (None, ""):
                    keep[k] = v
        dupes += len(members) - 1
        # Leave out fields this export doesn't have, so sample-style datasets stay unchanged.
        certs.append({k: v for k, v in keep.items() if v is not None or k in CORE_FIELDS})

    ids = [c["id"] for c in certs]
    if len(ids) != len(set(ids)):
        sys.exit("Two different certificates got the same id. Check the archiveId / code columns in the export.")

    out = Path(args.out)
    # Hand-made matches from an earlier import survive; the keyword baseline never overrides them.
    manual, dropped_manual = [], 0
    old_maps = out / "mappings.json"
    if old_maps.exists():
        known = set(ids)
        for m in json.loads(old_maps.read_text(encoding="utf-8")):
            if m.get("method") != "manual":
                continue
            if m.get("certificateId") in known:
                manual.append(m)
            else:
                dropped_manual += 1
    manual_pairs = {(m["certificateId"], m["skillId"]) for m in manual}

    maps, review = list(manual), []
    for c in certs:
        for conf, sid in suggest(c, skills, args.min_confidence, args.top_skills):
            if (c["id"], sid) in manual_pairs:
                continue
            maps.append({"certificateId": c["id"], "skillId": sid, "relevance": conf, "method": "keyword"})
            review.append((c["id"], c["title"], sid, conf))
    review.sort(key=lambda r: r[3])

    out.mkdir(parents=True, exist_ok=True)
    mapped = len({m["certificateId"] for m in maps})
    meta = {
        "dataSource": args.source,
        "label": args.label,
        "importedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
        "notice": "Mappings were suggested by a keyword baseline. Review them before presenting them as curated.",
        "counts": {"rawRows": len(rows), "certificates": len(certs), "mapped": mapped, "mappings": len(maps),
                   "scrubbedPossiblePersonalData": scrubbed, "skippedEmpty": skipped_empty, "duplicates": dupes,
                   "manualMatchesKept": len(manual)},
    }
    (out / "certificates.json").write_text(json.dumps(certs, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    (out / "mappings.json").write_text(json.dumps(maps, indent=2) + "\n", encoding="utf-8")
    (out / "meta.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    with (out / "review.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["certificateId", "title", "skillId", "confidence"])
        w.writerows(review)

    print(f"Read {len(rows)} rows -> {len(certs)} certificates ({dupes} duplicates, {skipped_empty} empty)")
    if scrubbed:
        print(f"Removed email/ID-like text from {scrubbed} certificates (shown as [removed])")
    print(f"Mapped {mapped} certificates to skills ({len(maps)} mappings); {len(certs) - mapped} left unmapped on purpose")
    if manual:
        print(f"Kept {len(manual)} hand-made matches from the previous mappings.json")
    if dropped_manual:
        print(f"Warning: {dropped_manual} hand-made matches point at certificates that are no longer in the export and were dropped")
    print(f"Wrote {out}/ (certificates.json, mappings.json, meta.json, review.csv)")
    if (out / "llm-tags.jsonl").exists():
        print(f"AI tags are cached: re-apply them with  npm run tag -- --dataset {out.name} --apply-only")
    print(f"Next: npm run validate, then npm run db:seed -- --dataset {out.name}")
    print("Reminder: keep the raw file and this folder out of git, your demo and your video unless you have permission.")


if __name__ == "__main__":
    main()
