"""Exercise the desktop originals command without a real desktop profile."""
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[3] / "apps/desktop/resources/party-collection/library_health.py"
SPEC = importlib.util.spec_from_file_location("library_health", SCRIPT)
health = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(health)
originals = health.reconcile.originals


class HealthTest(unittest.TestCase):
    def setUp(self):
        base = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.data = base / "data"
        self.root = base / "originals"
        self.data.mkdir()
        self.root.mkdir()
        self.enterContext(patch.object(health, "location", return_value=(self.root, None)))

    def command(self, action, token=None):
        return health.run(self.root, self.data, action, token)

    def test_scan_report_and_export_do_not_modify_copies(self):
        for name in ("a.jpg", "b.jpg"):
            (self.root / name).write_bytes(b"fixture")
        self.assertEqual(self.command("status")["state"], "unscanned")
        result = self.command("scan")
        self.assertEqual(result["duplicateGroups"], 1)
        self.assertEqual(result["unknown"], 2)
        self.assertEqual(result, self.command("status"))
        self.assertNotIn("token", self.command("preview"))
        report = Path(self.command("export")["exported"])
        self.assertTrue(report.is_relative_to(self.data))
        self.assertEqual(json.loads(report.read_text())["report"]["duplicateGroups"], 1)
        self.assertEqual(sorted(p.name for p in self.root.iterdir()), ["a.jpg", "b.jpg"])

    @unittest.skipUnless(health.inventory.find_exiftool() and shutil.which("magick"), "needs ExifTool and magick")
    def test_repair_requires_current_preview_and_supports_restore(self):
        image = self.root / "one.jpg"
        subprocess.run(["magick", "-size", "24x24", "xc:blue", image], check=True)
        before = image.read_bytes()
        db = originals.receipts(self.data / "party-originals.sqlite")
        with db:
            db.execute("INSERT INTO sources VALUES(?,?,?)",
                       (str(image), "https://onlyfans.com/123/example", originals.digest(image)))
        db.close()
        result = self.command("scan")
        self.assertEqual((result["linked"], result["metadataGaps"]), (1, 1))
        old = self.command("preview")["token"]
        self.command("scan")
        with self.assertRaisesRegex(ValueError, "preview"):
            self.command("repair", old)
        self.assertEqual(image.read_bytes(), before)
        ready = self.command("preview")
        repaired = self.command("repair", ready["token"])
        self.assertEqual((repaired["repaired"], repaired["metadataGaps"]), (1, 0))
        self.assertNotEqual(image.read_bytes(), before)
        reopened = self.command("status")
        self.assertEqual(reopened["token"], repaired["token"])
        self.assertEqual(self.command("restore", reopened["token"])["restored"], 1)
        self.assertNotIn("token", self.command("status"))
        self.assertEqual(image.read_bytes(), before)

    def test_confirmation_includes_every_match_beyond_status_limit(self):
        image = self.root / "one.mp4"
        image.write_bytes(b"fixture")
        db = originals.receipts(self.data / "party-originals.sqlite")
        with db:
            for i in range(52):
                db.execute("INSERT INTO sources VALUES(?,?,?)",
                           (str(image), f"https://onlyfans.com/{i}/fixture", originals.digest(image)))
        db.close()
        self.assertTrue(self.command("scan")["truncated"])
        preview = self.command("preview")
        self.assertEqual(len(preview["rows"]), 52)
        self.assertIn("token", preview)

    def test_disconnected_folder_is_never_recreated(self):
        self.command("scan")
        moved = self.root.rename(self.root.parent / "moved")
        with self.assertRaises(health.inventory.Refused):
            self.command("scan")
        self.assertFalse(self.root.exists())
        self.assertTrue(moved.exists())
