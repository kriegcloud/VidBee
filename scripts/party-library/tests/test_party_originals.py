"""Offline party publication checks. No desktop profile or network required."""
import importlib.util
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[3] / "apps/desktop/resources/party-collection/originals.py"
SPEC = importlib.util.spec_from_file_location("originals", SCRIPT)
originals = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(originals)
TOOL = shutil.which("exiftool") or shutil.which("/usr/bin/vendor_perl/exiftool")
SOURCE = "https://onlyfans.com/123/example"


class OriginalTest(unittest.TestCase):
    def setUp(self):
        base = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.db = base / "receipts.sqlite"
        self.root = base / "ORIGINAL"
        self.target = self.root / "OnlyFans/example/photos/123_2.jpg"
        self.target.parent.mkdir(parents=True)
        self.part = Path(str(self.target) + ".part")

    def publish(self, data, source=SOURCE):
        self.part.write_bytes(data)
        return originals.publish(self.root, self.target, source, self.db)

    @unittest.skipUnless(TOOL and shutil.which("magick"), "requires ExifTool and ImageMagick")
    def test_reuse_and_cross_post(self):
        original = self.root / "old.jpg"
        subprocess.run(["magick", "-size", "8x8", "xc:green", str(original)], check=True)
        data = original.read_bytes()
        self.assertEqual(self.publish(data), original)
        self.assertFalse(self.part.exists())
        self.assertFalse(self.target.exists())
        tags = originals.read_tags(TOOL, original)
        saved = self.db.parent / "party-original-backups" / originals.hashlib.sha256(data).hexdigest()
        self.assertEqual(saved.read_bytes(), data)
        self.assertEqual(tags["Source"], SOURCE)
        self.assertEqual(tags["UserComment"], SOURCE)
        second = "https://onlyfans.com/456/example"
        self.assertEqual(self.publish(data, second), original)
        tags = originals.read_tags(TOOL, original)
        self.assertEqual(tags["UserComment"], SOURCE)
        self.assertIn(second, tags["Relation"])
        tagged = original.read_bytes()
        self.assertEqual(self.publish(data, second), original)
        self.assertEqual(original.read_bytes(), tagged)
        original.write_bytes(b"unrelated")
        self.assertEqual(self.publish(data), self.target)
        self.assertEqual(original.read_bytes(), b"unrelated")

    def test_verified_member_is_scoped_to_receipt_content_and_folder(self):
        self.target = self.target.with_suffix(".mp4")
        self.part = Path(str(self.target) + ".part")
        self.part.write_bytes(b"one")
        originals.publish_result(self.root, self.target, SOURCE, self.db, member="2")
        lookup = originals.verified_member
        self.assertEqual(lookup(self.root, SOURCE, "2", self.db, False),
                         {"path": str(self.target), "size": 3})
        self.assertIsNone(lookup(self.root, SOURCE, "3", self.db, True))
        self.assertIsNone(lookup(self.root, SOURCE, "2", self.db, False, [self.target.parent]))
        self.assertIsNone(lookup(self.root, "https://onlyfans.com/456/example", "2", self.db, False))
        self.target.write_bytes(b"two")
        self.assertIsNone(lookup(self.root, SOURCE, "2", self.db, False))
        self.target.unlink()
        self.assertIsNone(lookup(self.root, SOURCE, "2", self.db, False))
        outside = self.root.parent / "other.mp4"
        outside.write_bytes(b"one")
        self.target.symlink_to(outside)
        self.assertIsNone(lookup(self.root, SOURCE, "2", self.db, False))

    @unittest.skipUnless(TOOL and shutil.which("magick"), "requires ExifTool and ImageMagick")
    def test_old_chat_needs_one_tagged_original_and_an_unambiguous_map(self):
        page = "https://onlyfans.com/my/chats/chat/123?firstId=456"
        path = self.root / "old.jpg"
        subprocess.run(["magick", "-size", "8x8", "xc:green", str(path)], check=True)
        self.assertEqual(self.publish(path.read_bytes(), page), path)
        before = path.read_bytes()
        lookup = originals.verified_member
        self.assertIsNone(lookup(self.root, page, "2", self.db, False))
        self.assertEqual(lookup(self.root, page, "2", self.db, True),
                         {"path": str(path), "size": len(before)})
        with patch.object(originals, "read_tags", return_value={"Source": SOURCE}):
            self.assertIsNone(lookup(self.root, page, "2", self.db, True))
        self.assertEqual(path.read_bytes(), before)
        sibling = self.root / "sibling.jpg"
        subprocess.run(["magick", "-size", "8x8", "xc:red", str(sibling)], check=True)
        self.publish(sibling.read_bytes(), page)
        self.assertIsNone(lookup(self.root, page, "2", self.db, True))

    def test_existing_name_and_unrelated_files_are_preserved(self):
        self.target.write_bytes(b"1111")
        outside = self.root.parent / "outside.jpg"
        outside.write_bytes(b"2222")
        (self.root / "alias.jpg").symlink_to(outside)
        with patch.dict(os.environ, VIDBEE_EXIFTOOL="/missing/tool"):
            saved = self.publish(b"2222")
        self.assertNotEqual(saved, self.target)
        self.assertEqual(saved.read_bytes(), b"2222")
        self.assertEqual(self.target.read_bytes(), b"1111")
        self.assertTrue((self.root / "alias.jpg").is_symlink())

    def test_nested_video_is_reused(self):
        video = self.root / "VIDEOS/old.mp4"
        video.parent.mkdir()
        video.write_bytes(b"original")
        self.target = self.target.with_suffix(".mp4")
        self.part = Path(str(self.target) + ".part")
        self.assertEqual(self.publish(b"original"), video)
        self.assertFalse(self.part.exists())

    def test_changed_original_does_not_consume_incoming_file(self):
        old = self.root / "prior.jpg"
        old.write_bytes(b"file")
        with patch.object(originals, "embed", side_effect=lambda *_: old.write_bytes(b"changed")):
            with self.assertRaises(ValueError):
                self.publish(b"file")
        self.assertEqual(self.part.read_bytes(), b"file")


    @unittest.skipUnless(TOOL and shutil.which("magick"), "requires ExifTool and ImageMagick")
    def test_remap_verifies_before_tagging_and_preserves_a_comment(self):
        original = self.root / "old.jpg"
        subprocess.run(["magick", "-size", "8x8", "xc:red", str(original)], check=True)
        subprocess.run([TOOL, "-q", "-overwrite_original", "-EXIF:UserComment=keep", str(original)], check=True)
        raw = original.read_bytes()
        item = {"path": str(original), "sha": "0" * 64, "source": SOURCE}
        self.assertFalse(originals.remap(self.root, [item], self.db))
        self.assertEqual(original.read_bytes(), raw)
        item["sha"] = originals.digest(original)
        self.assertTrue(originals.remap(self.root, [item], self.db))
        tags = originals.read_tags(TOOL, original)
        self.assertEqual(tags["Source"], SOURCE)
        self.assertEqual(tags["UserComment"], "keep")
        self.assertFalse(originals.remap(self.root, [item], self.db))
        self.assertEqual(self.publish(raw), original)

    @unittest.skipUnless(TOOL and shutil.which("magick"), "requires ExifTool and ImageMagick")
    def test_restart_after_tag_replacement_and_folder_move(self):
        old = self.root / "old.jpg"
        subprocess.run(["magick", "-size", "8x8", "xc:red", str(old)], check=True)
        data = old.read_bytes()
        replace = os.replace

        def interrupt(copy, path):
            replace(copy, path)
            if path == old:
                raise KeyboardInterrupt()

        with patch.object(originals.os, "replace", interrupt), self.assertRaises(KeyboardInterrupt):
            self.publish(data)
        self.assertNotEqual(data, old.read_bytes())
        self.assertEqual(self.publish(data), old)
        renamed = old.rename(self.root / (originals.digest(old) + ".jpg"))
        root = self.root.rename(self.root.parent / "moved")
        self.target = root / self.target.relative_to(self.root)
        self.part = Path(str(self.target) + ".part")
        self.root = root
        self.assertEqual(self.publish(data, "https://onlyfans.com/456/example"), root / renamed.name)
        self.assertFalse(self.target.exists())

    @unittest.skipUnless(TOOL and shutil.which("magick"), "requires ExifTool and ImageMagick")
    def test_remap_multiple_sources_at_once(self):
        old = self.root / "prior.jpg"
        subprocess.run(["magick", "-size", "8x8", "xc:blue", str(old)], check=True)
        urls = [SOURCE, "https://onlyfans.com/456/example"]
        rows = [dict(path=str(old), source=url, sha=originals.digest(old)) for url in urls]
        self.assertTrue(originals.remap(self.root, rows, self.db))
        tags = originals.read_tags(TOOL, old)
        self.assertEqual(tags["Source"], urls[0])
        self.assertIn(urls[1], tags["Relation"])
        self.assertFalse(originals.remap(self.root, rows, self.db))

    def test_reuse_flag_distinguishes_identical_target_and_collision(self):
        self.target.write_bytes(b"original")
        with patch.dict(os.environ, VIDBEE_EXIFTOOL="/missing/tool"):
            self.part.write_bytes(b"original")
            result = originals.publish_result(self.root, self.target, SOURCE, self.db)
            self.assertEqual(result, {"path": str(self.target), "reused": True})
            self.part.write_bytes(b"other")
            result = originals.publish_result(self.root, self.target, SOURCE, self.db)
            self.assertFalse(result["reused"])
            self.assertNotEqual(result["path"], str(self.target))
            self.assertEqual(self.target.read_bytes(), b"original")

    def test_browser_links_exclude_signed_urls(self):
        for value in ("https://onlyfans.com/my/chats/chat/1?firstId=2",
                      "https://onlyfans.com/my/collections/user-lists/purchased/posts/1?postType=photos#media=2",
                      "https://fansly.com/example/posts"):
            self.assertEqual(originals.browser_source(value), value)
        for value in (SOURCE + "?signature=private", "https://example.com/path",
                      "https://user:pass@onlyfans.com/post", "https://onlyfans.com/my/chats/chat/1?firstId=2&token=x"):
            with self.assertRaises(ValueError):
                self.publish(b"incoming", value)
            self.assertFalse(self.target.exists())
            self.assertEqual(self.part.read_bytes(), b"incoming")

    @unittest.skipUnless(TOOL and shutil.which("magick"), "requires ExifTool and ImageMagick")
    def test_backup_failure_keeps_existing_image_and_source_link(self):
        old = self.root / "prior.jpg"
        subprocess.run(["magick", "-size", "8x8", "xc:red", str(old)], check=True)
        data = old.read_bytes()
        with patch.object(originals, "backup", side_effect=OSError("full")):
            self.assertEqual(self.publish(data), old)
        self.assertEqual(old.read_bytes(), data)
        db = originals.receipts(self.db)
        try:
            self.assertEqual(db.execute("SELECT source FROM sources").fetchall(), [(SOURCE,)])
            self.assertEqual(db.execute("SELECT COUNT(*) FROM edits").fetchone()[0], 0)
        finally:
            db.close()

    def test_nested_party_is_not_an_original_even_with_a_receipt(self):
        nested = self.root / "nested"
        nested.mkdir()
        existing = nested / "saved.jpg"
        existing.write_bytes(b"same")
        with patch.dict(os.environ, VIDBEE_EXIFTOOL="/missing/tool"):
            self.assertEqual(self.publish(b"same"), existing)
            self.part.write_bytes(b"same")
            result = originals.publish_result(self.root, self.target, SOURCE, self.db, [nested])
            self.assertFalse(result["reused"])
            self.assertEqual(existing.read_bytes(), b"same")

    @unittest.skipUnless(TOOL and shutil.which("magick"), "requires ExifTool and ImageMagick")
    def test_remap_through_symlink_and_before_library_rescan(self):
        alias = self.root.parent / "alias"
        alias.symlink_to(self.root, target_is_directory=True)
        existing = self.root / "saved.jpg"
        subprocess.run(["magick", "-size", "8x8", "xc:red", str(existing)], check=True)
        sha = originals.digest(existing)
        for path, page in ((alias / existing.name, SOURCE), (existing, "https://onlyfans.com/234/example")):
            self.assertTrue(originals.remap(alias, [dict(path=str(path), sha=sha, source=page)], self.db))
        self.assertIn("https://onlyfans.com/234/example", originals.read_tags(TOOL, existing)["Relation"])

    def staged(self, action, *files, excluded=()):
        return originals.staged({"action": action, "root": str(self.root), "database": str(self.db),
                                 "excluded": [str(path) for path in excluded], "files": list(files)})

    def private(self, folder=None):
        stage = (folder or self.root) / ".vidbee/party-update/task/0"
        stage.mkdir(parents=True)
        return stage

    def test_an_update_gets_a_private_copy_of_the_exact_member_only(self):
        self.target = self.target.with_suffix(".mp4")
        self.part = Path(str(self.target) + ".part")
        self.part.write_bytes(b"one")
        originals.publish_result(self.root, self.target, SOURCE, self.db, member="2")
        stage, account = self.private(), self.private(self.root / "account")

        def lookup(member="2", where=stage, single=False, excluded=()):
            return originals.verified_member(self.root, SOURCE, member, self.db, single, excluded, where)

        before = originals.stamp(self.target)
        copy = stage / self.target.relative_to(self.root)
        self.assertEqual(lookup(), {"path": str(copy), "size": 3})
        self.assertEqual(copy.read_bytes(), b"one")
        self.assertEqual(originals.stamp(self.target), before)
        self.assertNotEqual(copy.stat().st_ino, before[1])
        # A name that exists in the private folder is not replaced.
        copy.write_bytes(b"mine")
        self.assertIsNone(lookup())
        self.assertEqual(copy.read_bytes(), b"mine")
        copy.unlink()
        # An original beside the folder of the update still lands inside its private folder.
        self.assertEqual(lookup(where=account), {"path": str(account / self.target.name), "size": 3})
        self.assertIsNone(lookup("3", single=True))
        self.assertIsNone(lookup(excluded=[self.target.parent]))
        # Nothing is written to any other folder, also not through a link.
        other, link = self.private(self.root.parent / "other"), stage.with_name("1")
        link.symlink_to(other)
        for where in (self.root, stage.parent, other, link, stage.with_name("2")):
            self.assertIsNone(lookup(where=where))
        self.assertEqual(list(other.iterdir()), [])
        # A change between the check and the copy cannot enter the update.
        same = originals.same

        def late(path, root, expected):
            verified = same(path, root, expected)
            path.write_bytes(b"two")
            return verified

        with patch.object(originals, "same", late), patch.object(originals, "stamp", lambda path: before):
            self.assertIsNone(lookup())
        self.assertFalse(copy.exists())
        self.assertIsNone(lookup())

    def test_settled_browser_files_keep_a_receipt_of_their_own(self):
        lookup = lambda page, member: originals.verified_member(self.root, page, member, self.db, False)
        fresh, prior = self.root / "fresh.mp4", self.root / "prior.jpg"
        fresh.write_bytes(b"fresh")
        prior.write_bytes(b"prior")
        entry = lambda path, **more: dict(path=str(path), sha=originals.digest(path), size=5, reused=False, source=SOURCE, **more)
        self.staged("settle", entry(fresh, browser="2"))
        self.assertEqual(lookup(SOURCE, "2"), {"path": str(fresh), "size": 5})

        def embed(path, source, expected, prepare):
            data = path.read_bytes() + b" tagged"
            prepare(originals.hashlib.sha256(data).hexdigest(), len(data))
            path.write_bytes(data)
            return originals.digest(path)

        # The receipts name the content that a reused original has after its source was embedded.
        second = "https://onlyfans.com/456/example"
        with patch.object(originals, "embed", embed), patch.object(originals, "verified_embedding", lambda *_: "exif"):
            for page, member in ((SOURCE, "3"), (second, "4")):
                self.staged("settle", dict(entry(prior, browser=member), reused=True, source=page))
        for page, member in ((SOURCE, "3"), (second, "4")):
            self.assertEqual(lookup(page, member), {"path": str(prior), "size": 19})
        # The IDs of gallery files, other sites and anything but a media ID stay out.
        post = "https://www.facebook.com/photo/?fbid=1"
        self.staged("settle", entry(fresh, member="5"), entry(fresh, browser="a1"),
                    dict(entry(fresh, browser="6"), source=post), dict(entry(fresh, browser="7"), source=None))
        for page, member in ((SOURCE, "5"), (SOURCE, "a1"), (SOURCE, "7")):
            self.assertIsNone(lookup(page, member))
        db = originals.receipts(self.db)
        try:
            self.assertEqual(db.execute("SELECT member FROM profile_members ORDER BY member").fetchall(), [("2",), ("3",), ("4",)])
            self.assertEqual(db.execute("SELECT member FROM gallery_members").fetchall(), [("5",)])
        finally:
            db.close()

    def test_staged_files_find_originals_without_changing_anything(self):
        sha = lambda data: originals.hashlib.sha256(data).hexdigest()
        prior, nested = self.root / "prior.jpg", self.root / "nested"
        nested.mkdir()
        (nested / "theirs.jpg").write_bytes(b"theirs")
        private = self.root / ".vidbee/party-update/task/0/new.jpg"
        private.parent.mkdir(parents=True)
        private.write_bytes(b"tagged")
        prior.write_bytes(b"received")
        tagged = dict(path="new.jpg", sha=sha(b"tagged"), size=6)
        origin = dict(sha=sha(b"received"), size=8)
        theirs = dict(path="x.jpg", sha=sha(b"theirs"), size=6)
        self.assertEqual(self.staged("find", tagged, dict(tagged, origin=origin), theirs, excluded=[nested]),
                         [None, {"path": str(prior), "sha": sha(b"received")}, None])
        self.assertEqual(private.read_bytes(), b"tagged")
        entry = dict(path=str(prior), size=8, sha=sha(b"received"), reused=True, source="https://cdn.example/x.jpg")
        self.assertEqual(self.staged("settle", entry), [{"sha": sha(b"received"), "size": 8}])
        prior.write_bytes(b"changed!")
        with self.assertRaises(ValueError):
            self.staged("settle", entry)
        self.assertEqual(prior.read_bytes(), b"changed!")

    @unittest.skipUnless(TOOL and shutil.which("magick"), "requires ExifTool and ImageMagick")
    def test_settled_original_gains_the_source_and_is_found_again(self):
        prior = self.root / "prior.jpg"
        subprocess.run(["magick", "-size", "8x8", "xc:red", str(prior)], check=True)
        raw = dict(sha=originals.digest(prior), size=prior.stat().st_size)
        [saved] = self.staged("settle", dict(raw, path=str(prior), reused=True, source=SOURCE))
        self.assertEqual((saved["sha"], saved["embedding"]), (originals.digest(prior), "exif"))
        self.assertNotEqual(saved["sha"], raw["sha"])
        self.assertEqual(self.staged("find", dict(raw, path="again.jpg")), [{"path": str(prior), "sha": saved["sha"]}])
        fresh = self.root / "fresh.jpg"
        subprocess.run(["magick", "-size", "8x8", "xc:blue", str(fresh)], check=True)
        origin = dict(sha=originals.digest(fresh), size=fresh.stat().st_size)
        originals.staged({"action": "tag", "path": str(fresh), "source": SOURCE})
        now = dict(sha=originals.digest(fresh), size=fresh.stat().st_size)
        self.assertNotEqual(now, origin)
        self.assertEqual(self.staged("settle", dict(now, origin=origin, path=str(fresh), reused=False, source=SOURCE)), [now])
        self.assertEqual(self.staged("find", dict(origin, path="again.jpg")), [{"path": str(fresh), "sha": now["sha"]}])
