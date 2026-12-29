"""Reconciliation never treats an embedded URL or file name as proof."""
import importlib.util
from pathlib import Path
import shutil
import sqlite3
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[3] / "apps/desktop/resources/party-collection/reconcile.py"
SPEC = importlib.util.spec_from_file_location("reconcile", SCRIPT)
reconcile = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(reconcile)
SOURCE = "https://onlyfans.com/123/example"
OTHER = "https://www.instagram.com/p/other/"
TOOL = reconcile.inventory.find_exiftool()


class ReconcileTest(unittest.TestCase):
    def setUp(self):
        base = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.root = base / "ORIGINAL"
        self.root.mkdir()
        self.path = self.root / "123.jpg"
        self.path.write_bytes(b"original")
        self.db = base / "inventory.sqlite"
        self.receipts = base / "receipts.sqlite"

    def scan(self):
        reconcile.inventory.scan(self.root, self.db, self.root)

    def preview(self, rows):
        return reconcile.preview(self.db, self.root, rows, self.receipts)

    def apply(self, rows, token):
        return reconcile.apply(self.db, self.root, rows, self.receipts, token)

    def observations(self):
        sha = reconcile.originals.digest(self.path)
        return [dict(id=str(i), source=source, sha=sha) for i, source in enumerate((SOURCE, OTHER))]

    def test_scope_preview_and_stale_file(self):
        rows = self.observations()
        duplicate = self.root / "copy.jpg"
        shutil.copyfile(self.path, duplicate)
        other = self.root.parent / "elsewhere.jpg"
        shutil.copyfile(self.path, other)
        self.scan()
        plan = self.preview(rows)
        self.assertEqual(len(plan["duplicates"]), 1)
        self.assertEqual(plan["multiSourceFiles"], 1)
        self.assertEqual(plan["unlinkedFiles"], 1)
        self.assertFalse(self.receipts.exists())
        self.assertEqual({a["path"] for a in plan["matches"]}, {"123.jpg"})
        self.path.write_bytes(b"different")
        with self.assertRaisesRegex(ValueError, "changed"):
            self.apply(rows, plan["token"])
        self.assertFalse(self.receipts.exists())
        self.assertEqual(duplicate.read_bytes(), b"original")
        self.assertEqual(other.read_bytes(), b"original")

    def test_missing_hash_and_signed_link(self):
        self.scan()
        self.assertEqual(self.preview([dict(id="123", source=SOURCE)])["unresolved"], ["123"])
        with self.assertRaises(ValueError):
            self.preview([dict(id="123", source=OTHER + "?signature=private")])
        with self.assertRaises(ValueError):
            self.preview([dict(id="123", source=SOURCE, sha="123")])

    def test_rescan_or_altered_evidence_invalidates_preview(self):
        rows = self.observations()
        self.scan()
        token = self.preview(rows)["token"]
        with self.assertRaisesRegex(ValueError, "preview"):
            self.apply(rows[:1], token)
        self.scan()
        with self.assertRaisesRegex(ValueError, "preview"):
            self.apply(rows, token)

    @unittest.skipUnless(TOOL and shutil.which("magick"), "requires ExifTool and ImageMagick")
    def test_two_links_repair_rescan_and_repeat(self):
        subprocess.run(["magick", "-size", "10x10", "xc:green", str(self.path)], check=True)
        rows = self.observations()
        before = self.path.read_bytes()
        sibling = self.root / "untouched.jpg"
        sibling.write_bytes(before)
        self.scan()
        results = self.apply(rows, self.preview(rows)["token"])
        tagged = self.path.read_bytes()
        self.assertNotEqual(before, tagged)
        self.assertEqual({result["sha"] for result in results}, {reconcile.originals.digest(self.path)})
        self.assertEqual([result["outcome"] for result in results], ["tagged", "tagged"])
        self.scan()
        plan = self.preview(rows)
        self.assertEqual([a["evidence"] for a in plan["matches"]], ["tagged", "tagged"])
        self.assertFalse(any(a["checkMetadata"] for a in plan["matches"]))
        third = dict(id="3", source="https://onlyfans.com/987/example", sha=rows[0]["sha"])
        self.assertEqual(self.preview([third])["matches"][0]["path"], self.path.name)
        self.assertEqual(self.preview([dict(id="same", source=SOURCE)])["review"],
                         [dict(id="same", paths=["123.jpg"])])
        self.apply(rows, plan["token"])
        self.assertEqual(self.path.read_bytes(), tagged)
        self.assertEqual(sibling.read_bytes(), before)
        db = sqlite3.connect(self.receipts)
        try:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM sources").fetchone()[0], 2)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM repair_audit").fetchone()[0], 4)
        finally:
            db.close()
        self.assertEqual((self.receipts.parent / "party-original-backups" / rows[0]["sha"]).read_bytes(), before)

    @unittest.skipUnless(TOOL and shutil.which("magick"), "requires ExifTool and ImageMagick")
    def test_recovery_checks_the_current_and_backup_bytes(self):
        subprocess.run(["magick", "-size", "10x10", "xc:blue", str(self.path)], check=True)
        rows = self.observations()
        before = self.path.read_bytes()
        self.scan()
        token = self.preview(rows)["token"]
        self.apply(rows, token)
        tagged = self.path.read_bytes()
        backup = self.receipts.parent / "party-original-backups" / rows[0]["sha"]

        def restore():
            return reconcile.restore(self.db, self.root, self.receipts, token)

        self.path.write_bytes(b"new edit")
        with self.assertRaisesRegex(ValueError, "changed"):
            restore()
        self.assertEqual(self.path.read_bytes(), b"new edit")
        self.path.write_bytes(tagged)
        backup.write_bytes(b"corrupt")
        with self.assertRaisesRegex(ValueError, "unavailable"):
            restore()
        self.assertEqual(self.path.read_bytes(), tagged)
        backup.write_bytes(before)
        self.assertEqual(restore(), {"restored": 1})
        self.assertEqual(self.path.read_bytes(), before)
        self.assertEqual(restore(), {"restored": 0})

    @unittest.skipUnless(TOOL and shutil.which("magick"), "requires ExifTool and ImageMagick")
    def test_historical_requires_matching_hash_post_and_unambiguous_location(self):
        page = "https://www.tiktok.com/@sample/photo/123"
        subprocess.run(["magick", "-size", "10x10", "xc:green", str(self.path)], check=True)
        subprocess.run([TOOL, "-q", "-overwrite_original", "-XMP-dc:Source=" + page, self.path], check=True)
        sha = reconcile.originals.digest(self.path)
        manifest = self.root / ".vidbee" / "social-media.sqlite"
        manifest.parent.mkdir()
        db = sqlite3.connect(manifest)
        try:
            db.execute("CREATE TABLE assets(id,path,sha256,size,quality)")
            for post in ("123", "999"):
                db.execute("INSERT INTO assets VALUES(?,?,?,?,?)",
                           ("tiktok:" + post + ":1:image", "/old/file.jpg", sha,
                            self.path.stat().st_size, "highest-v1"))
            db.commit()
        finally:
            db.close()
        self.scan()
        result = reconcile.historical(self.db, self.root)
        self.assertEqual([item["path"] for item in result["matches"]], [str(self.path)])
        self.assertTrue(result["matches"][0]["relocated"])
        self.assertEqual(result["review"][0]["reason"], "unverified")
        shutil.copyfile(self.path, self.root / "copy.jpg")
        self.scan()
        result = reconcile.historical(self.db, self.root)
        self.assertEqual(result["matches"], [])
        self.assertEqual(result["review"][0]["reason"], "ambiguous")
        Path(str(manifest) + "-wal").write_bytes(b"busy")
        self.assertEqual(reconcile.historical(self.db, self.root)["state"], "busy")

    @unittest.skipUnless(TOOL and shutil.which("magick"), "requires ExifTool and ImageMagick")
    def test_crash_after_second_tag_and_during_restore(self):
        subprocess.run(["magick", "-size", "10x10", "xc:red", str(self.path)], check=True)
        rows = self.observations()
        before = self.path.read_bytes()
        self.scan()
        token = self.preview(rows)["token"]
        replace = reconcile.os.replace
        writes = 0

        def stop(source, destination):
            nonlocal writes
            replace(source, destination)
            if destination == self.path:
                writes += 1
                if writes >= 2:
                    raise KeyboardInterrupt

        with patch.object(reconcile.os, "replace", stop):
            with self.assertRaises(KeyboardInterrupt):
                self.apply(rows, token)
            tagged = reconcile.originals.digest(self.path)
            self.assertNotEqual(tagged, rows[0]["sha"])
            with self.assertRaises(KeyboardInterrupt):
                reconcile.restore(self.db, self.root, self.receipts, token)
        self.assertEqual(self.path.read_bytes(), before)
        db = sqlite3.connect(self.receipts)
        try:
            self.assertEqual(db.execute("SELECT after FROM edits WHERE before=?", (tagged,)).fetchone(),
                             (rows[0]["sha"],))
            self.assertEqual(reconcile.restore(self.db, self.root, self.receipts, token), {"restored": 0})
            self.assertEqual(db.execute("SELECT DISTINCT tagged FROM sources").fetchall(), [(rows[0]["sha"],)])
            self.assertEqual(db.execute("SELECT outcome FROM repair_audit ORDER BY rowid DESC LIMIT 1").fetchone(),
                             ("restored",))
        finally:
            db.close()

    @unittest.skipUnless(TOOL and shutil.which("magick"), "requires ExifTool and ImageMagick")
    def test_retry_after_committed_intent_before_replacement_can_be_undone(self):
        subprocess.run(["magick", "-size", "10x10", "xc:red", str(self.path)], check=True)
        rows = self.observations()
        before = self.path.read_bytes()
        self.scan()
        token = self.preview(rows)["token"]
        replace = reconcile.os.replace

        def stop(source, destination):
            if destination == self.path:
                raise KeyboardInterrupt
            replace(source, destination)

        with patch.object(reconcile.os, "replace", stop), self.assertRaises(KeyboardInterrupt):
            self.apply(rows, token)
        self.assertEqual(self.path.read_bytes(), before)
        self.apply(rows, token)
        self.assertEqual(reconcile.restore(self.db, self.root, self.receipts, token), {"restored": 1})
        self.assertEqual(self.path.read_bytes(), before)
