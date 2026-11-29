"""Tests for scripts/import_scraped.py. Run: node scripts/py.mjs -m unittest discover -s tests -p "test_*.py" """
import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "scripts" / "import_scraped.py"
FIELD_MAP = ROOT / "scripts" / "field_map.binus.json"
spec = importlib.util.spec_from_file_location("import_scraped", SCRIPT)
imp = importlib.util.module_from_spec(spec)
spec.loader.exec_module(imp)


def row(archive_id, code, title, **extra):
    base = {"archiveId": archive_id, "code": code, "title": title, "administrator": "Dicoding", "institution": "Dicoding",
            "description": f"About {title}.", "learningOutcomes": None, "duration": "10 Jam", "creditEarning": "Non Credit Earning Only"}
    base.update(extra)
    return base


class ImporterRun(unittest.TestCase):
    def run_import(self, rows, out=None):
        tmp = Path(tempfile.mkdtemp())
        raw = tmp / "archive.json"
        raw.write_text(json.dumps(rows), encoding="utf-8")
        out = out or tmp / "data" / "test"
        r = subprocess.run([sys.executable, "-I", str(SCRIPT), str(raw), "--out", str(out), "--field-map", str(FIELD_MAP)],
                           capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(r.returncode, 0, r.stderr)
        certs = json.loads((out / "certificates.json").read_text(encoding="utf-8"))
        maps = json.loads((out / "mappings.json").read_text(encoding="utf-8"))
        return certs, maps, out, r.stdout

    def test_ids_come_from_the_archive_record_and_survive_edits(self):
        a, _, _, _ = self.run_import([row("GUID-1", "CERT000010", "Belajar Dasar Pemrograman Python")])
        b, _, _, _ = self.run_import([row("guid-1", "CERT000099", "Belajar Dasar Pemrograman Python (Updated)")])
        self.assertEqual(a[0]["id"], b[0]["id"])
        self.assertEqual(a[0]["id"], imp.record_id("GUID-1"))

    def test_duplicates_keep_the_same_copy_whatever_the_order(self):
        rows = [
            row("g-new", "CERT001552", "NSE 2 Network Security Associate", administrator="Fortinet", institution="Fortinet", description=None),
            row("g-old", "CERT001542", "NSE 2 Network Security Associate", administrator="Fortinet", institution="Fortinet", learningOutcomes="Know the threats."),
        ]
        first, _, _, out1 = self.run_import(rows)
        second, _, _, _ = self.run_import(list(reversed(rows)))
        self.assertEqual(len(first), 1)
        self.assertEqual(first[0]["id"], second[0]["id"])
        self.assertEqual(first[0]["code"], "CERT001542")
        self.assertEqual(first[0]["outcomes"], "Know the threats.")
        self.assertEqual(first[0]["description"], "About NSE 2 Network Security Associate.")

    def test_full_text_keeps_paragraphs_and_lists(self):
        long = "Intro paragraph.\n\n\n\nYou will learn:\n• HTML   basics\n• CSS<br/>• JS\n" + "x" * 3000
        certs, _, _, _ = self.run_import([row("g", "CERT1", "Web", description=long)])
        d = certs[0]["description"]
        self.assertTrue(d.startswith("Intro paragraph.\n\nYou will learn:\n• HTML basics\n• CSS\n• JS"))
        self.assertGreater(len(d), 3000, "long descriptions are no longer cut to 1,500 characters")

    def test_course_credit_keeps_real_courses_without_the_scrapers_curriculum(self):
        credit = [
            {"mapId": "77a7", "courseInfo": "You can earn credit for below course with this certificate:",
             "courses": "MGMT6369005 - Corporate Strategy - (Not in your curriculum)MGMT6458005 - Global Supply Chain - (In your curriculum)",
             "note": "View Score Rubric"},
            {"mapId": "noncredit", "info": "Submit your certification as a Non Credit Earning\n(attached as DPI)"},
            {"mapId": "empty"},
        ]
        certs, _, _, _ = self.run_import([row("g", "CERT1", "Strategy", creditOptions=credit)])
        self.assertEqual(certs[0]["creditOptions"], [{
            "mapId": "77a7", "courseInfo": "You can earn credit for below course with this certificate:",
            "courses": "MGMT6369005 - Corporate Strategy\nMGMT6458005 - Global Supply Chain",
        }])
        self.assertNotIn("creditEarning", certs[0], "the list label is computed for the signed-in student, so it is not imported")
        plain, _, _, _ = self.run_import([row("g", "CERT1", "Plain", creditOptions=[credit[1]])])
        self.assertNotIn("creditOptions", plain[0])

    def test_hand_made_matches_survive_a_reimport(self):
        rows = [row("g1", "CERT1", "Belajar Dasar Pemrograman Python"), row("g2", "CERT2", "Gone soon")]
        certs, maps, out, _ = self.run_import(rows)
        cid = next(c["id"] for c in certs if c["code"] == "CERT1")
        gone = next(c["id"] for c in certs if c["code"] == "CERT2")
        maps = [m for m in maps if m["certificateId"] != cid]
        maps += [{"certificateId": cid, "skillId": "da-python", "relevance": 0.9, "method": "manual"},
                 {"certificateId": gone, "skillId": "fe-css", "relevance": 0.7, "method": "manual"}]
        (out / "mappings.json").write_text(json.dumps(maps), encoding="utf-8")
        _, maps2, _, stdout = self.run_import(rows[:1], out=out)
        manual = [m for m in maps2 if m["method"] == "manual"]
        self.assertEqual(manual, [{"certificateId": cid, "skillId": "da-python", "relevance": 0.9, "method": "manual"}])
        self.assertFalse(any(m["certificateId"] == cid and m["skillId"] == "da-python" and m["method"] == "keyword" for m in maps2))
        self.assertIn("Kept 1 hand-made matches", stdout)
        self.assertIn("1 hand-made matches point at certificates that are no longer", stdout)

    def test_personal_data_is_blanked(self):
        certs, _, _, _ = self.run_import([row("g", "CERT1", "Course", description="Contact budi@binus.ac.id or 081234567890.")])
        self.assertEqual(certs[0]["description"], "Contact [removed] or [removed].")


class Helpers(unittest.TestCase):
    def test_durations(self):
        cases = [("1 Hours", 1.0), ("90-110 hours", 90.0), ("36 Jam", 36.0), ("90 minutes", 1.5), ("2 Hari", None),
                 ("1 Bulan", None), ("2 Minggu", None), ("", None), ("40 Menit", 0.7), ("2 hours 34 minutes", 2.6),
                 ("2hour 50 minutes", 2.8), ("1 Jam 30 Menit", 1.5), ("1.5 Hours (82 minutes)", 1.5),
                 ("1 Hour (e.g., 60 Minutes)", 1.0), ("2 minutes", 0.1), ("12 Hours", 12.0)]
        for text, want in cases:
            self.assertEqual(imp.parse_hours(text), want, text)

    def test_clean_text(self):
        self.assertEqual(imp.clean_text("<p>One</p><p>Two</p>"), "One\nTwo")
        self.assertIsNone(imp.clean_text("   \n  "))


if __name__ == "__main__":
    unittest.main()
