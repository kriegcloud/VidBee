"""Offline behavioral tests against VidBee's pinned gallery-dl API."""
import base64
import contextlib
import hashlib
import http.server
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import socket
import sqlite3
import subprocess
import tempfile
import threading
import unittest
from unittest.mock import patch

from gallery_dl import config, exception, extractor, job
from gallery_dl.extractor.common import Extractor, Message
from gallery_dl.extractor import instagram, reddit, tiktok

MODULE = Path(__file__).resolve().parents[1] / 'resources/gallery-dl-extractors/social_media.py'
spec = importlib.util.spec_from_file_location('vidbee_social_test', MODULE)
social = importlib.util.module_from_spec(spec)
spec.loader.exec_module(social)
EXIFTOOL = social.source_metadata._tool
PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2r5sAAAAASUVORK5CYII=')


class Handler(http.server.BaseHTTPRequestHandler):
    requests = 0
    video_directory = None

    def do_GET(self):
        type(self).requests += 1
        payload = PNG
        if self.path.startswith('/image-2.png'):
            payload += b'\x00'
        mime = 'image/png'
        if self.video_directory and self.path.startswith('/video/'):
            filename = self.path.rsplit('/', 1)[-1].split('?')[0]
            payload = (Path(self.video_directory) / filename).read_bytes()
            mime = 'application/dash+xml' if filename.endswith('.mpd') else 'video/mp4'
        self.send_response(200)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, *_):
        pass


class Fixture(Extractor):
    category = 'twitter'
    subcategory = 'tweet'
    pattern = r'https://x.com/fixture/status/(\d+)'
    count = 2
    width = 1
    extension = "png"
    fail = False
    duplicate = False
    alternate_authors = False
    same_content = False

    def items(self):
        for i in range(self.count):
            data = {'tweet_id': str(i + 1), 'media_id': str(i + 1), 'author': {'name': 'reply' if self.alternate_authors and i else 'fixture'}, 'num': 1,
                    'date': f'2026-09-{15+i}',
                    'extension': self.extension, 'width': self.width, 'height': 1}
            yield Message.Directory, '', data
            image_url = '/image.png' if self.same_content else f'/image-{i+1}.png'
            yield Message.Url, self.asset_url + image_url, data
            if self.duplicate:
                yield Message.Url, self.asset_url + image_url, data
        if self.fail:
            self.log.error('Failed to extract a post')


class SocialMediaTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        Fixture.asset_url = f'http://127.0.0.1:{cls.server.server_port}'
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    def setUp(self):
        # A different gallery-dl release may use an API method that the fixture
        # did not stub. Fail before it can resolve a real provider or proxy.
        resolve = socket.getaddrinfo

        def local_address(host, *args, **kwargs):
            if host not in ("localhost", "127.0.0.1", "::1"):
                raise AssertionError("Social fixtures can only contact their local HTTP server")
            return resolve(host, *args, **kwargs)

        guard = patch.object(socket, "getaddrinfo", local_address)
        guard.start()
        self.addCleanup(guard.stop)
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        Fixture.extension = "png"
        Fixture.width = 1
        Fixture.count = 2
        Fixture.fail = Fixture.duplicate = Fixture.alternate_authors = False
        Fixture.same_content = False
        Handler.requests = 0
        Handler.video_directory = None
        config.clear()
        config.set(('extractor', 'vidbee-social'), 'destination', self.temp.name)
        config.set(('extractor', 'vidbee-social'), 'run-id', 'fixture')
        config.set(('extractor', 'vidbee-social'), 'source', {'platform': 'x', 'owner': 'fixture'})
        config.set(('extractor',), 'sleep-request', 0)
        # Byte-exact assertions below expect untagged files; one test opts back in.
        exiftool = patch.object(social.source_metadata, '_tool', return_value=None)
        exiftool.start()
        self.addCleanup(exiftool.stop)

    def run_download(self, url='https://x.com/fixture/status/1', **options):
        config.set(('extractor', 'vidbee-social'), 'options', options)
        find = extractor.find
        def resolve(url, *args, **kwargs):
            return Fixture.from_url(url) or find(url, *args, **kwargs)
        output = io.StringIO()
        with patch.object(extractor, 'find', resolve), contextlib.redirect_stdout(output):
            download = job.DownloadJob(social.VidBeeSocialExtractor.from_url('vidbee-social:' + url))
            download.run()
        events = [json.loads(line[len(social.PREFIX):]) for line in output.getvalue().splitlines() if line.startswith(social.PREFIX)]
        self.assertTrue(events, output.getvalue())
        self.events = events
        return download.status, events[-1]['summary']

    def test_generic_gallery_file_hook_reuses_bytes_before_finalization(self):
        root = Path(self.temp.name)
        prior = root / "previous.png"
        prior.write_bytes(PNG)
        collision = root / "1.png"
        collision.write_bytes(b"unrelated")
        hook = MODULE.with_name("party_publication.py")
        Fixture.count = 1
        with tempfile.TemporaryDirectory() as profile:
            options = dict(root=str(root), excluded=[], database=str(Path(profile) / "receipts.sqlite"))
            for key, value in {
                    "vidbee-publication": options, "base-directory": str(root), "directory": [],
                    "filename": "{tweet_id}.{extension}", "postprocessors": [
                        dict(name="python", event="prepare", function=str(hook) + ":prepare"),
                        dict(name="python", event="file", function=str(hook) + ":publish")],
            }.items():
                config.set(("extractor", "twitter"), key, value)
            download = job.DownloadJob(Fixture.from_url("https://x.com/fixture/status/1"))
            download.run()
            self.assertEqual(download.status, 0)
            self.assertEqual(download.pathfmt.path, str(prior))
            self.assertEqual(collision.read_bytes(), b"unrelated")
            self.assertEqual(sorted(root.iterdir()), [collision, prior])
            again = job.DownloadJob(Fixture.from_url("https://x.com/fixture/status/1"))
            again.run()
            self.assertEqual(again.pathfmt.path, str(prior))
            self.assertEqual(Handler.requests, 1)
            prior.write_bytes(b"changed")
            refreshed = job.DownloadJob(Fixture.from_url("https://x.com/fixture/status/1"))
            refreshed.run()
            self.assertEqual(Handler.requests, 2)
            self.assertEqual(prior.read_bytes(), b"changed")
            self.assertEqual(collision.read_bytes(), b"unrelated")

    def test_party_update_hooks_stay_in_their_private_folder(self):
        root = Path(self.temp.name)
        prior = root / "previous.png"
        prior.write_bytes(PNG)
        stage = root / ".vidbee/party-update/task/0"
        stage.mkdir(parents=True)
        hook = str(MODULE.with_name("party_publication.py")) + ":stage"
        config.set(("extractor",), "postprocessors", [dict(name="python", event="after", function=hook)])
        config.set(("extractor", "twitter"), "base-directory", str(stage))
        config.set(("extractor", "twitter"), "directory", [])
        config.set(("extractor", "twitter"), "filename", "{tweet_id}.{extension}")
        Fixture.count = 1
        download = job.DownloadJob(Fixture.from_url("https://x.com/fixture/status/1"))
        download.run()
        self.assertEqual((download.status, download.pathfmt.path), (0, str(stage / "1.png")))
        config.set(("extractor", "vidbee-social"), "destination", str(stage))
        config.set(("extractor", "vidbee-social"), "staged", True)
        status, result = self.run_download()
        self.assertEqual((status, result["downloaded"]), (0, 1))
        for name in ("1.png", "X/fixture/1_1.png"):
            saved = stage / name
            self.assertEqual(saved.read_bytes(), PNG)
            key = hashlib.sha256(saved.name.encode()).hexdigest()
            note = json.loads((saved.parent / (".vidbee-origin-" + key)).read_text())
            self.assertEqual((note["sha"], note["size"]), (hashlib.sha256(PNG).hexdigest(), len(PNG)))
        self.assertEqual(note["source"], "https://x.com/i/web/status/1")
        self.assertEqual(sorted(root.iterdir()), [root / ".vidbee", prior])
        self.assertEqual(prior.read_bytes(), PNG)

    def test_social_quality_failure_cannot_touch_original_with_global_gallery_hooks(self):
        root = Path(self.temp.name)
        original = root / "original.png"
        original.write_bytes(PNG)
        hook = MODULE.with_name("party_publication.py")
        with tempfile.TemporaryDirectory() as profile:
            options = dict(root=str(root), excluded=[], database=str(Path(profile) / "receipts.sqlite"))
            config.set(("extractor", "vidbee-social"), "publication", options)
            config.set(("extractor",), "vidbee-publication", options)
            config.set(("extractor",), "postprocessors", [
                dict(name="python", event="prepare", function=str(hook) + ":prepare"),
                dict(name="python", event="file", function=str(hook) + ":publish")])
            Fixture.width = 2
            status, result = self.run_download()
            self.assertNotEqual(status, 0)
            self.assertEqual(original.read_bytes(), PNG)
            self.assertFalse(Path(options["database"]).exists())
            Fixture.width = 1
            status, result = self.run_download()
            self.assertEqual((status, result["existing"], result["downloaded"]), (0, 1, 1))
            self.assertTrue(original.exists())
            self.assertTrue((root / "X/fixture/2_1.png").exists())

    def test_party_reuses_existing_bytes_without_overwriting_an_unrelated_name(self):
        root = Path(self.temp.name)
        previous = root / "elsewhere.png"
        previous.write_bytes(PNG)
        collision = root / "X/fixture/2_1.png"
        collision.parent.mkdir(parents=True)
        collision.write_bytes(b"keep")
        with tempfile.TemporaryDirectory() as profile:
            receipts = Path(profile) / "party-originals.sqlite"
            config.set(("extractor", "vidbee-social"), "publication",
                       dict(root=str(root), excluded=[], database=str(receipts)))
            status, result = self.run_download()
            self.assertEqual((status, result["existing"], result["downloaded"]), (0, 1, 1))
            self.assertEqual(collision.read_bytes(), b"keep")
            self.assertFalse((collision.parent / "1_1.png").exists())
            with contextlib.closing(sqlite3.connect(receipts)) as db:
                self.assertEqual(db.execute("SELECT source FROM sources WHERE path=?", (str(previous),)).fetchone(),
                                 ("https://x.com/i/web/status/1",))
            status, result = self.run_download()
            self.assertEqual((status, result["existing"], Handler.requests), (0, 2, 2))

    def test_download_refresh_and_missing_file_recovery(self):
        status, result = self.run_download()
        self.assertEqual(status, 0)
        self.assertEqual(result['reason'], 'exhausted')
        self.assertEqual(result['downloaded'], 2)
        self.assertEqual(Handler.requests, 2)
        status, result = self.run_download()
        self.assertEqual(status, 0)
        self.assertEqual(result['existing'], 2)
        self.assertEqual(Handler.requests, 2)
        (Path(self.temp.name) / 'X/fixture/1_1.png').unlink()
        status, result = self.run_download()
        self.assertEqual(status, 0)
        self.assertEqual(result['downloaded'], 1)
        self.assertEqual(result['existing'], 1)

    def test_x_reposts_keep_one_file_and_reuse_verified_content(self):
        Fixture.same_content = True
        status, result = self.run_download()
        self.assertEqual(status, 0)
        self.assertEqual(result['downloaded'], 1)
        self.assertEqual(result['existing'], 1)
        self.assertEqual(len(list((Path(self.temp.name) / 'X/fixture').glob('*.png'))), 1)
        self.assertEqual(Handler.requests, 2)
        status, result = self.run_download()
        self.assertEqual(status, 0)
        self.assertEqual(result['downloaded'], 0)
        self.assertEqual(result['existing'], 2)
        self.assertEqual(Handler.requests, 2)

    @unittest.skipUnless(shutil.which('exiftool'), 'exiftool is not installed')
    def test_source_urls_are_embedded_without_breaking_deduplication(self):
        Fixture.same_content = True
        with patch.object(social.source_metadata, '_tool', EXIFTOOL):
            status, result = self.run_download()
            self.assertEqual(status, 0)
            self.assertEqual(result['downloaded'], 1)
            self.assertEqual(result['existing'], 1)
            saved = list((Path(self.temp.name) / 'X/fixture').glob('*.png'))
            self.assertEqual(len(saved), 1)
            read = subprocess.run(['exiftool', '-j', '-XMP-dc:Source', '-XMP-dc:Relation', '-EXIF:UserComment', str(saved[0])],
                                  capture_output=True, check=True)
            tags = json.loads(read.stdout)[0]
            self.assertEqual(tags['Source'], 'https://x.com/i/web/status/1')
            self.assertEqual(tags['UserComment'], 'https://x.com/i/web/status/1')
            self.assertEqual(tags['Relation'], Fixture.asset_url + '/image.png')
            self.assertEqual(os.getxattr(saved[0], 'user.xdg.origin.url'), (Fixture.asset_url + '/image.png').encode())
            self.assertEqual(os.getxattr(saved[0], 'user.xdg.referrer.url'), b'https://x.com/i/web/status/1')
            # Tagged files still verify, and an untagged repost still matches its origin bytes.
            status, result = self.run_download()
            self.assertEqual(status, 0)
            self.assertEqual(result['downloaded'], 0)
            self.assertEqual(result['existing'], 2)
            self.assertEqual(Handler.requests, 2)

    def test_x_existing_nested_file_is_reused_without_downloading_again(self):
        self.run_download(maxPosts=1)
        flat = Path(self.temp.name) / 'X/fixture/1_1.png'
        nested = Path(self.temp.name) / 'X/fixture/1/1.png'
        nested.parent.mkdir()
        flat.rename(nested)
        with contextlib.closing(sqlite3.connect(Path(self.temp.name) / '.vidbee/social-media.sqlite')) as db:
            db.execute('UPDATE assets SET path=? WHERE id=?', (str(nested), 'twitter:1:1:image'))
            db.commit()
        status, result = self.run_download(maxPosts=1)
        self.assertEqual(status, 0)
        self.assertEqual(result['existing'], 1)
        self.assertEqual(result['downloaded'], 0)
        self.assertEqual(Handler.requests, 1)

    def test_refresh_recovers_a_hash_named_image_after_a_library_scan(self):
        _, result = self.run_download(maxPosts=1)
        first = Path(self.temp.name) / 'X/fixture/1_1.png'
        renamed = first.with_name(social.digest(first) + '.png')
        first.rename(renamed)
        for _ in range(2):
            status, result = self.run_download(maxPosts=1)
            self.assertEqual(status, 0)
            self.assertEqual(result['existing'], 1)
            self.assertEqual(Handler.requests, 1)
            self.assertFalse(first.exists())
        with contextlib.closing(sqlite3.connect(result['manifestPath'])) as db:
            self.assertEqual(db.execute("SELECT path FROM assets").fetchone()[0], str(renamed))

    def test_hash_named_file_with_different_bytes_is_left_alone(self):
        self.run_download(maxPosts=1)
        first = Path(self.temp.name) / 'X/fixture/1_1.png'
        renamed = first.with_name(social.digest(first) + '.png')
        first.rename(renamed)
        renamed.write_bytes(b'x' * len(PNG))
        status, result = self.run_download(maxPosts=1)
        self.assertEqual(status, 0)
        self.assertEqual(result['downloaded'], 1)
        self.assertEqual(renamed.read_bytes(), b'x' * len(PNG))

    def test_smaller_image_is_not_success(self):
        Fixture.width = 2000
        status, result = self.run_download()
        self.assertNotEqual(status, 0)
        self.assertEqual(result['reason'], 'incomplete')
        self.assertEqual(result['downloaded'], 0)

    def test_logged_extractor_failure_is_not_exhaustion(self):
        Fixture.fail = True
        status, result = self.run_download()
        self.assertNotEqual(status, 0)
        self.assertEqual(result['reason'], 'incomplete')
        self.assertEqual(result['downloaded'], 2)

    def test_duplicates_and_post_limit(self):
        Fixture.duplicate = True
        status, result = self.run_download(maxPosts=1)
        self.assertEqual(status, 0)
        self.assertEqual(result['reason'], 'limit')
        self.assertEqual(result['downloaded'], 1)
        self.assertEqual(result['posts'], 1)

    def test_media_filter_and_empty_collection(self):
        status, result = self.run_download(media='videos')
        self.assertEqual(status, 0)
        self.assertEqual(result['downloaded'], 0)
        self.assertEqual(result['reason'], 'exhausted')

    def test_corrupt_same_size_file_is_downloaded_again(self):
        self.run_download()
        path = Path(self.temp.name) / 'X/fixture/1_1.png'
        path.write_bytes(b'x' * len(PNG))
        status, result = self.run_download()
        self.assertEqual(status, 0)
        self.assertEqual(result['downloaded'], 1)
        with contextlib.closing(sqlite3.connect(result['manifestPath'])) as db:
            self.assertEqual(db.execute('select count(*) from assets').fetchone()[0], 2)
        self.assertEqual(os.stat(result['manifestPath']).st_mode & 0o777, 0o600)

    def test_refresh_uses_the_native_extension_returned_by_the_cdn(self):
        Fixture.extension = 'webp'
        status, result = self.run_download()
        self.assertEqual(status, 0)
        self.assertEqual(result['downloaded'], 2)
        self.assertTrue((Path(self.temp.name) / 'X/fixture/1_1.png').exists())
        _, result = self.run_download()
        self.assertEqual(result['existing'], 2)
        self.assertEqual(result['downloaded'], 0)
        self.assertEqual(Handler.requests, 2)

    def test_preview_does_not_download_assets(self):
        config.set(('extractor', 'vidbee-social'), 'inspect', True)
        status, result = self.run_download(maxPosts=1)
        self.assertEqual(status, 0)
        self.assertEqual(result['images'], 1)
        self.assertEqual(result['downloaded'], 0)
        self.assertEqual(Handler.requests, 0)
        self.assertEqual(list(Path(self.temp.name).rglob('*.png')), [])

    def test_mapping_reports_only_the_mapped_profile_picture_once(self):
        def pictures(category, records, map_items=True):
            Fixture.category = category
            config.set(('extractor', 'vidbee-social'), 'inspect', True)
            config.set(('extractor', 'vidbee-social'), 'map-items', map_items)
            ie = social.VidBeeSocialExtractor.from_url('vidbee-social:https://x.com/fixture/status/1')
            ie.initialize()
            output = io.StringIO()
            with contextlib.redirect_stdout(output):
                for record in records:
                    ie.picture(Fixture, record)
            return [json.loads(line[len(social.PREFIX):])['picture'] for line in output.getvalue().splitlines()]

        self.addCleanup(setattr, Fixture, 'category', Fixture.category)
        own, other = 'https://cdn.invalid/own.jpg', 'https://cdn.invalid/other.jpg'
        x = [{'user': {'name': 'someone', 'profile_image': other}}, {'user': None}, {},
             {'user': {'name': 'Fixture', 'profile_image': own}, 'author': {'name': 'someone', 'profile_image': other}},
             {'user': {'name': 'fixture', 'profile_image': other}}]
        self.assertEqual(pictures('twitter', x), [own])
        self.assertEqual(pictures('twitter', x, map_items=False), [])
        tiktok_posts = [{'author': 'fixture'}, {'author': {'uniqueId': 'someone', 'avatarLarger': other}},
                        {'author': {'uniqueId': 'fixture', 'avatarLarger': '', 'avatarMedium': own}}]
        self.assertEqual(pictures('tiktok', tiktok_posts), [own])

    def test_mapping_picture_reaches_the_protocol_from_a_real_walk(self):
        config.set(('extractor', 'vidbee-social'), 'inspect', True)
        config.set(('extractor', 'vidbee-social'), 'map-items', True)
        items = Fixture.items

        def with_user(child):
            for kind, url, data in items(child):
                yield kind, url, {**data, 'user': {'name': 'fixture', 'profile_image': 'https://cdn.invalid/own.jpg'}}

        lines, write = [], print
        with patch.object(Fixture, 'items', with_user), \
                patch('builtins.print', lambda line, **options: (lines.append(line), write(line, **options))):
            status, result = self.run_download()
        self.assertEqual((status, result['posts']), (0, 2))
        self.assertEqual([line for line in lines if '"type": "profile"' in line],
                         [social.PREFIX + '{"type": "profile", "picture": "https://cdn.invalid/own.jpg"}'])

    def test_author_scope_and_date_limits(self):
        Fixture.alternate_authors = True
        _, result = self.run_download(authorOnly=True, scope='thread')
        self.assertEqual(result['posts'], 1)
        _, result = self.run_download(since='2026-09-16')
        self.assertEqual(result['posts'], 1)
        self.assertEqual(result['reason'], 'limit')

    def test_repeated_pagination_fails(self):
        def items(child):
            child.request(Fixture.asset_url, params={'cursor': 'repeated'})
            child.request(Fixture.asset_url, params={'cursor': 'repeated'})
            yield from ()
        with patch.object(Fixture, 'items', items):
            status, result = self.run_download()
        self.assertNotEqual(status, 0)
        self.assertEqual(result['reason'], 'incomplete')
        self.assertEqual(Handler.requests, 1)

    def test_symbolic_link_cannot_escape_destination(self):
        with tempfile.TemporaryDirectory() as other:
            (Path(self.temp.name) / 'X').symlink_to(other, target_is_directory=True)
            status, result = self.run_download()
            self.assertNotEqual(status, 0)
            self.assertEqual(result['reason'], 'incomplete')
            self.assertEqual(list(Path(other).iterdir()), [])

    def test_pinned_tiktok_extractor_keeps_photo_order_and_originals(self):
        config.set(('extractor', 'vidbee-social'), 'source',
                   {'platform': 'tiktok', 'kind': 'post', 'owner': 'fixture'})
        item = {'id': '123', 'author': {'uniqueId': 'fixture'}, 'desc': 'photos',
                'createTime': 1789516800, 'imagePost': {'images': [
                    {'imageURL': {'urlList': [Fixture.asset_url + f'/{i}.png']},
                     'imageWidth': 1, 'imageHeight': 1} for i in range(1, 4)]}}
        response = {'webapp.video-detail': {'statusCode': 0, 'itemInfo': {'itemStruct': item}}}
        with patch.object(tiktok.TiktokExtractor, '_extract_rehydration_data', return_value=response):
            status, result = self.run_download(url='https://www.tiktok.com/@fixture/photo/123')
        self.assertEqual(status, 0)
        self.assertEqual(result['images'], 3)
        self.assertEqual(result['videos'], 0)
        for i in range(1, 4):
            self.assertEqual((Path(self.temp.name) / f'TikTok/fixture/123_{i}.png').read_bytes(), PNG)
        item['id'] = '124'
        with patch.object(tiktok.TiktokExtractor, '_extract_rehydration_data', return_value=response):
            status, result = self.run_download(url='https://www.tiktok.com/@fixture/photo/124')
        self.assertEqual(status, 0)
        for i in range(1, 4):
            self.assertEqual((Path(self.temp.name) / f'TikTok/fixture/124_{i}.png').read_bytes(), PNG)
        self.assertEqual(len(list((Path(self.temp.name) / 'TikTok/fixture').glob('*.png'))), 6)

    def test_pinned_instagram_extractor_downloads_image_only_carousel(self):
        # Image-only carousels have no video formats, so yt-dlp cannot fetch them.
        items = [{'pk': str(i), 'media_type': 1, 'taken_at': 1789516800,
                  'image_versions2': {'candidates': [
                      {'url': Fixture.asset_url + f'/{i}.png', 'width': 1, 'height': 1}]}}
                 for i in range(1, 4)]
        post = {'pk': '99', 'code': 'DYlQVsCDFmP', 'taken_at': 1789516800, 'media_type': 8,
                'caption': None, 'user': {'pk': '7', 'username': 'fixture'}, 'carousel_media': items}
        config.set(('extractor', 'vidbee-social'), 'source',
                   {'platform': 'instagram', 'kind': 'post', 'owner': 'fixture'})
        with patch.object(instagram.InstagramAPI, 'media', return_value=[post]):
            status, result = self.run_download(url='https://www.instagram.com/p/DYlQVsCDFmP/')
        self.assertEqual(status, 0)
        self.assertEqual((result['posts'], result['images'], result['videos']), (1, 3, 0))
        for i in range(1, 4):
            self.assertEqual((Path(self.temp.name) / f'Instagram/fixture/99/{i}.png').read_bytes(), PNG)

    def test_pinned_reddit_extractor_includes_comment_media(self):
        # Select the Reddit layout. The shared fixture starts with X's flat filenames.
        config.set(('extractor', 'vidbee-social'), 'source',
                   {'platform': 'reddit', 'kind': 'post', 'owner': 'fixture'})
        post = {'id': 'abc123', 'author': 'fixture', 'created_utc': 1789516800,
                'url': '', 'is_video': False, 'is_self': True, 'selftext_html': '',
                'subreddit': 'fixture', 'title': 'thread'}
        comment = {'id': 'reply', 'author': 'another', 'created_utc': 1789516800,
                   'body_html': '', 'media_metadata': {'asset': {'status': 'valid',
                       's': {'u': Fixture.asset_url + '/reply.png', 'x': 1, 'y': 1}}}}
        with patch.object(reddit.RedditSubmissionExtractor, 'submissions', return_value=iter([(post, [comment])])):
            status, result = self.run_download(url='https://www.reddit.com/comments/abc123', scope='thread')
        self.assertEqual(status, 0)
        self.assertEqual(result['downloaded'], 1)
        self.assertEqual(len(list((Path(self.temp.name) / 'Reddit/fixture/reply').glob('*.png'))), 1)

    def test_reddit_mapping_emits_a_canonical_post_without_downloading(self):
        config.set(('extractor', 'vidbee-social'), 'inspect', True)
        config.set(('extractor', 'vidbee-social'), 'map-items', True)
        config.set(('extractor', 'vidbee-social'), 'source',
                   {'platform': 'reddit', 'kind': 'feed', 'owner': 'fixture'})
        post = {'id': '1abc', 'author': 'fixture', 'created_utc': 1789516800,
                'url': 'https://www.reddit.com/gallery/1abc', 'is_video': False,
                'is_self': False, 'selftext_html': '', 'subreddit': 'fixture',
                'title': 'gallery', 'gallery_data': {'items': [{'media_id': 'asset'}]},
                'media_metadata': {'asset': {'status': 'valid',
                    's': {'u': Fixture.asset_url + '/original.png', 'x': 2000, 'y': 1000}}}}
        with patch.object(reddit.RedditSubredditExtractor, 'submissions', return_value=iter([(post, [])])):
            status, _ = self.run_download(url='https://www.reddit.com/r/fixture/new', linkedMedia=False)
        self.assertEqual(status, 0)
        items = [event['item'] for event in self.events if event['type'] == 'item']
        self.assertEqual([item['url'] for item in items], ['https://www.reddit.com/comments/1abc'])
        self.assertEqual(Handler.requests, 0)

    def test_reddit_linked_video_belongs_to_its_submission(self):
        config.set(('extractor', 'vidbee-social'), 'inspect', True)
        config.set(('extractor', 'vidbee-social'), 'map-items', True)
        class Linked(Fixture):
            category = 'redgifs'
            subcategory = 'image'
            def items(self):
                yield Message.Url, Fixture.asset_url + '/video.mp4', {'id': 'other', 'extension': 'mp4'}
        def feed(child):
            yield Message.Queue, 'https://www.redgifs.com/watch/demo', {'id': '1abc', 'author': 'demo'}
        upstream = extractor.find
        def find(url, *args, **kwargs):
            if 'redgifs.com' in url:
                return Linked.from_url('https://x.com/fixture/status/1')
            return upstream(url, *args, **kwargs)
        with patch.object(extractor, 'find', find), patch.object(reddit.RedditUserExtractor, 'items', feed):
            status, _ = self.run_download(url='https://www.reddit.com/user/demo/submitted', linkedMedia=False)
        self.assertEqual(status, 0)
        items = [event['item'] for event in self.events if event['type'] == 'item']
        self.assertEqual(items, [{'id': '1abc', 'author': 'demo', 'kind': 'video',
                                  'externalUrl': 'https://x.com/fixture/status/1',
                                  'url': 'https://www.reddit.com/comments/1abc'}])
        self.assertEqual(Handler.requests, 0)

    def reddit_post(self, post_id, images=0, **extra):
        post = {'id': post_id, 'author': 'demo', 'author_fullname': 't2_demo', 'created_utc': 1789516800,
                'num_comments': 3, 'url': '', 'is_video': False, 'is_self': True, 'selftext_html': '',
                'subreddit': 'fixture', 'title': f'Post {post_id}', 'permalink': f'/r/fixture/comments/{post_id}/t/'}
        if images:
            names = [f'{post_id}n{index}' for index in range(images)]
            post.update(is_self=False, url=f'https://www.reddit.com/gallery/{post_id}',
                        gallery_data={'items': [{'media_id': name} for name in names]},
                        media_metadata={name: {'status': 'valid', 's': {'u': f'https://preview.redd.it/{name}.jpg?s=1', 'x': 900, 'y': 900},
                                               'p': [{'u': f'https://preview.redd.it/{name}.jpg?width={width}&amp;s=2', 'x': width} for width in (108, 640)]}
                                        for name in names})
        return {'kind': 't3', 'data': {**post, **extra}}

    def reddit_comment(self, comment_id, post_id, **extra):
        return {'kind': 't1', 'data': {'id': comment_id, 'link_id': 't3_' + post_id, 'author': 'demo', 'author_fullname': 't2_demo',
                                       'created_utc': 1789516800, 'subreddit': 'fixture', 'body_html': '', 'replies': '',
                                       'permalink': f'/r/fixture/comments/{post_id}/t/{comment_id}/', **extra}}

    def map_reddit(self, path, children, category='new', known=(), user=None, owner='fixture'):
        """Run the pinned Reddit extractor; only its HTTP call is replaced."""
        for key, value in {'inspect': True, 'map-items': True,
                           'source': {'platform': 'reddit', 'kind': 'feed', 'owner': owner, 'category': category}}.items():
            config.set(('extractor', 'vidbee-social'), key, value)
        if known:
            file = Path(self.temp.name) / 'known.json'
            file.write_text(json.dumps(list(known)))
            config.set(('extractor', 'vidbee-social'), 'known-items-file', str(file))
        self.calls = []
        def call(api, endpoint, params):
            self.calls.append((endpoint, dict(params)))
            if endpoint.endswith('/about.json'):
                return {'data': user or {'name': owner, 'id': 'demo'}}
            return {'data': {'children': children, 'after': None}}
        with patch.object(reddit.RedditAPI, '_call', call):
            status, _ = self.run_download(url='https://www.reddit.com' + path, linkedMedia=False)
        coverage = [event['coverage'] for event in self.events if event['type'] == 'coverage']
        self.assertEqual(len(coverage), 1)
        return status, [event['item'] for event in self.events if event['type'] == 'item'], coverage[0]

    def linked_hosts(self, fail=None):
        """Route redgifs links to a fixture that answers with one video or raises `fail`."""
        visits = []
        class Linked(Fixture):
            category = 'redgifs'
            subcategory = 'image'
            def items(self):
                visits.append(self.key)
                if fail:
                    raise fail
                yield Message.Directory, '', {'id': self.key}
                yield Message.Url, Fixture.asset_url + '/video.mp4', {'id': self.key, 'userName': 'maker', 'duration': 12.5, 'extension': 'mp4'}
        upstream = extractor.find
        def find(url, *args, **kwargs):
            if 'redgifs.com' not in url:
                return upstream(url, *args, **kwargs)
            child = Linked.from_url('https://x.com/fixture/status/1')
            child.key = url.rpartition('/')[2]
            return child
        patcher = patch.object(extractor, 'find', find)
        patcher.start()
        self.addCleanup(patcher.stop)
        return visits

    def test_reddit_map_describes_posts_and_reads_full_pages(self):
        video = {'reddit_video': {'dash_url': 'https://v.redd.it/x/DASH.mpd', 'duration': 31}}
        detail = {'display_name': 'fixture', 'community_icon': 'https://styles.redditmedia.com/icon.png?width=256&amp;s=1'}
        status, items, coverage = self.map_reddit('/r/fixture/top?t=week', [
            self.reddit_post('aa1', images=2, title='A &amp; B', sr_detail=detail),
            self.reddit_post('aa2', is_self=False, is_video=True, url='https://v.redd.it/x', secure_media=video, thumbnail='nsfw'),
            self.reddit_post('aa3')], category='top')
        self.assertEqual(status, 0)
        self.assertEqual([(item['id'], item['kind']) for item in items], [('aa1', 'image'), ('aa1', 'image'), ('aa2', 'video')])
        self.assertEqual(items[0]['title'], 'A & B')
        self.assertEqual(items[0]['thumbnail'], 'https://preview.redd.it/aa1n0.jpg?width=640&s=2')
        self.assertEqual(items[2]['duration'], 31)
        self.assertNotIn('thumbnail', items[2])
        self.assertNotIn('externalUrl', items[2])
        self.assertEqual(coverage, {'scanned': 3, 'unavailable': 0, 'end': 'exhausted'})
        self.assertEqual([event['picture'] for event in self.events if event['type'] == 'profile'],
                         ['https://styles.redditmedia.com/icon.png?width=256&s=1'])
        # Threads stay closed: one listing request with the requested window.
        self.assertEqual(len(self.calls), 1)
        self.assertEqual({key: self.calls[0][1][key] for key in ('t', 'limit')}, {'t': 'week', 'limit': '100'})

    def test_reddit_crosspost_names_its_original_and_is_listed_once(self):
        original = self.reddit_post('orig1', images=2, author='creator')['data']
        crosspost = self.reddit_post('cross1', is_self=False, url='https://www.reddit.com/gallery/orig1',
                                     crosspost_parent_list=[original])
        status, items, _ = self.map_reddit('/r/fixture/new', [crosspost, {'kind': 't3', 'data': original}])
        self.assertEqual(status, 0)
        self.assertEqual([item['id'] for item in items], ['cross1', 'cross1'])
        self.assertEqual(items[0]['author'], 'demo')
        self.assertEqual(items[0]['originalAuthor'], 'creator')
        self.assertEqual(items[0]['externalUrl'], 'https://www.reddit.com/comments/orig1')
        self.assertEqual(items[0]['url'], 'https://www.reddit.com/comments/cross1')

    def test_reddit_linked_media_is_credited_and_listed_once(self):
        self.linked_hosts()
        link = lambda post_id, url: self.reddit_post(post_id, is_self=False, url=url)
        status, items, _ = self.map_reddit('/r/fixture/new', [
            link('ln1', 'https://www.redgifs.com/watch/SomeClip'), link('ln2', 'https://www.redgifs.com/ifr/someclip')])
        self.assertEqual(status, 0)
        self.assertEqual([item['id'] for item in items], ['ln1'])
        self.assertEqual({key: items[0][key] for key in ('originalAuthor', 'externalUrl', 'duration')},
                         {'originalAuthor': 'maker', 'externalUrl': 'https://www.redgifs.com/watch/someclip', 'duration': 12.5})

    def test_removed_reddit_media_does_not_end_the_map(self):
        visits = self.linked_hosts(exception.NotFoundError('gif'))
        status, items, coverage = self.map_reddit('/r/fixture/new', [
            self.reddit_post('gone1', is_self=False, url='https://www.redgifs.com/watch/gone'),
            self.reddit_post('gone2', images=1, media_metadata=None),
            self.reddit_post('kept', images=1)])
        self.assertEqual((status, visits, [item['id'] for item in items]), (0, ['gone'], ['kept']))
        self.assertEqual(coverage, {'scanned': 3, 'unavailable': 2, 'end': 'exhausted'})

    def test_unreadable_linked_host_leaves_the_map_incomplete_and_is_not_asked_again(self):
        response = type('Response', (), {'status_code': 429, 'reason': 'Too Many Requests', 'url': 'https://api.redgifs.com'})()
        visits = self.linked_hosts(exception.HttpError('', response))
        with self.assertLogs('vidbee-social', 'WARNING') as logs:
            status, items, coverage = self.map_reddit('/r/fixture/new', [
                self.reddit_post('one', is_self=False, url='https://www.redgifs.com/watch/one'),
                self.reddit_post('two', is_self=False, url='https://www.redgifs.com/watch/two'),
                self.reddit_post('kept', images=1)])
        self.assertNotEqual(status, 0)
        self.assertEqual((visits, [item['id'] for item in items], coverage['end']), (['one'], ['kept'], 'interrupted'))
        self.assertIn('Linked redgifs media could not be read (HTTP 429)', logs.output[0])

    def test_incremental_refresh_keeps_the_last_known_gallery_whole(self):
        posts = [self.reddit_post(f'g{index}', images=3) for index in range(20)]
        status, items, coverage = self.map_reddit('/r/fixture/new', posts, known=[f'g{index}' for index in range(1, 20)])
        self.assertEqual(status, 0)
        self.assertEqual(coverage['end'], 'incremental')
        counts = {}
        for item in items:
            counts[item['id']] = counts.get(item['id'], 0) + 1
        self.assertEqual(counts, {f'g{index}': 3 for index in range(13)})

    def test_reddit_reports_the_end_of_a_capped_listing(self):
        with patch.object(social, 'REDDIT_LISTING_END', 2):
            _, _, coverage = self.map_reddit('/r/fixture/new', [self.reddit_post('t1'), self.reddit_post('t2')])
        self.assertEqual(coverage, {'scanned': 2, 'unavailable': 0, 'end': 'site-limit'})

    def test_reddit_user_comments_keep_their_own_page(self):
        media = {'asset': {'status': 'valid', 's': {'u': 'https://preview.redd.it/reply.png?s=1', 'x': 1, 'y': 1}}}
        status, items, coverage = self.map_reddit('/user/demo/comments', [
            self.reddit_comment('c1', 'p1', link_title='Thread', media_metadata=media), self.reddit_comment('c2', 'p1')],
            category='comments', owner='demo',
            user={'name': 'demo', 'id': 'demo', 'icon_img': 'https://styles.redditmedia.com/user.png'})
        self.assertEqual((status, coverage['scanned']), (0, 2))
        self.assertEqual(items, [{'id': 'c1', 'kind': 'image', 'author': 'demo', 'title': 'Thread', 'date': 1789516800000,
                                  'thumbnail': 'https://preview.redd.it/reply.png?s=1',
                                  'url': 'https://www.reddit.com/comments/p1/comment/c1'}])
        self.assertIn({'type': 'profile', 'picture': 'https://styles.redditmedia.com/user.png'}, self.events)

    def test_reddit_saved_map_keeps_other_authors_and_opens_no_thread(self):
        media = {'asset': {'status': 'valid', 's': {'u': 'https://preview.redd.it/reply.png', 'x': 1, 'y': 1}}}
        status, items, _ = self.map_reddit('/user/demo/saved', [
            self.reddit_post('s1', images=1, author='someone', author_fullname='t2_other'),
            self.reddit_comment('c9', 'p9', author='another', author_fullname='t2_more', media_metadata=media)],
            category='saved', owner='demo')
        self.assertEqual(status, 0)
        self.assertEqual([(item['id'], item['author']) for item in items], [('s1', 'someone'), ('c9', 'another')])
        self.assertFalse([endpoint for endpoint, _ in self.calls if 'comments' in endpoint])

    def test_reddit_comment_page_downloads_only_that_comment(self):
        config.set(('extractor', 'vidbee-social'), 'source',
                   {'platform': 'reddit', 'kind': 'post', 'owner': 'posts', 'category': 'comment'})
        media = lambda name: {name: {'status': 'valid', 's': {'u': Fixture.asset_url + f'/{name}.png', 'x': 1, 'y': 1}}}
        reply = self.reddit_comment('other', 'p1', media_metadata=media('other'))
        comment = self.reddit_comment('c1', 'p1', media_metadata=media('mine'),
                                      replies={'data': {'children': [reply]}})
        def call(api, endpoint, params):
            self.assertEqual((endpoint, params['comment']), ('/comments/p1/.json', 'c1'))
            return ({'data': {'children': [self.reddit_post('p1', images=1)]}}, {'data': {'children': [comment]}})
        with patch.object(reddit.RedditAPI, '_call', call):
            status, result = self.run_download(url='https://www.reddit.com/comments/p1/comment/c1')
        self.assertEqual((status, result['downloaded']), (0, 1))
        self.assertEqual(len(list((Path(self.temp.name) / 'Reddit/fixture/c1').glob('*.png'))), 1)

    def test_pinned_reddit_gallery_quality_metadata_is_enforced(self):
        post = {'id': 'abc123', 'author': 'fixture', 'created_utc': 1789516800,
                'url': 'https://www.reddit.com/gallery/abc123', 'is_video': False,
                'is_self': False, 'selftext_html': '', 'subreddit': 'fixture',
                'title': 'gallery', 'gallery_data': {'items': [{'media_id': 'asset'}]},
                'media_metadata': {'asset': {'status': 'valid',
                    's': {'u': Fixture.asset_url + '/original.png', 'x': 2000, 'y': 1000}}}}
        with patch.object(reddit.RedditSubmissionExtractor, 'submissions', return_value=iter([(post, [])])):
            status, result = self.run_download(url='https://www.reddit.com/comments/abc123')
        self.assertNotEqual(status, 0)
        self.assertEqual(result['reason'], 'incomplete')

    def test_thread_expansion_includes_text_only_parent(self):
        class Feed(Fixture):
            subcategory = 'tweets'
            def items(self):
                yield Message.Directory, '', {'tweet_id': '101', 'author': {'name': 'fixture'}, 'content': 'text only'}
        upstream = extractor.find
        def find(url, *args, **kwargs):
            if url.endswith('/tweets'):
                return Feed.from_url('https://x.com/fixture/status/1')
            if '/i/web/status/' in url:
                return Fixture.from_url('https://x.com/fixture/status/1')
            return upstream(url, *args, **kwargs)
        with patch.object(extractor, 'find', find):
            status, result = self.run_download(url='https://x.com/fixture/tweets', expandThreads=True)
        self.assertEqual(status, 0)
        self.assertEqual(result['downloaded'], 2)

    def test_followed_profile_dispatch_preserves_explicit_graph_scope(self):
        class Following(Fixture):
            subcategory = 'following'
            def items(self):
                yield Message.Queue, 'https://x.com/fixture', {}
        class User(Fixture):
            subcategory = 'user'
            def items(self):
                yield Message.Queue, 'https://x.com/fixture/tweets', {}
        class Tweets(Fixture):
            subcategory = 'tweets'
        upstream = extractor.find
        def find(url, *args, **kwargs):
            cls = {'https://x.com/fixture/following': Following,
                   'https://x.com/fixture': User,
                   'https://x.com/fixture/tweets': Tweets}.get(url)
            return cls.from_url('https://x.com/fixture/status/1') if cls else upstream(url, *args, **kwargs)
        with patch.object(extractor, 'find', find):
            status, result = self.run_download(url='https://x.com/fixture/following', linkedMedia=False)
        self.assertEqual(status, 0)
        self.assertEqual(result['downloaded'], 2)

    def test_linked_subreddit_does_not_start_an_unrelated_feed_crawl(self):
        def items(child):
            yield Message.Queue, 'https://www.reddit.com/r/pics', {}
        with patch.object(Fixture, 'items', items):
            status, result = self.run_download()
        self.assertEqual(status, 0)
        self.assertEqual(result['downloaded'], 0)
        self.assertEqual(Handler.requests, 0)

    def video_fixture(self):
        directory = Path(self.temp.name) / 'fixture'
        directory.mkdir()
        Handler.video_directory = directory
        subprocess.run(['ffmpeg', '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i',
                        'color=c=blue:s=64x64:r=10:d=1', '-f', 'lavfi', '-i',
                        'sine=frequency=440:duration=1', '-c:v', 'libx264', '-c:a', 'aac',
                        '-shortest', str(directory / 'source.mp4')], check=True)
        return directory

    def assert_video_and_audio(self, filename):
        result = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'stream=codec_type',
                                 '-of', 'json', str(filename)], capture_output=True, text=True, check=True)
        self.assertEqual({stream['codec_type'] for stream in json.loads(result.stdout)['streams']}, {'video', 'audio'})

    def test_party_ytdl_video_uses_private_directory_before_publication(self):
        video = self.video_fixture() / "source.mp4"
        root = Path(self.temp.name) / "party"
        root.mkdir()
        collision = root / "fixture.mp4"
        collision.write_bytes(b"unrelated")
        hook = MODULE.with_name("party_publication.py")
        options = dict(root=str(root), excluded=[], database=str(root.parent / "receipts.sqlite"))
        for key, value in {
                "vidbee-publication": options, "base-directory": str(root), "directory": [],
                "filename": "fixture.{extension}", "postprocessors": [
                    dict(name="python", event="prepare", function=str(hook) + ":prepare"),
                    dict(name="python", event="file", function=str(hook) + ":publish")],
        }.items():
            config.set(("extractor", "twitter"), key, value)

        def items(child):
            yield Message.Directory, "", {}
            yield Message.Url, "ytdl:" + child.asset_url + "/video/source.mp4", {"extension": "mp4"}

        with patch.object(Fixture, "items", items):
            download = job.DownloadJob(Fixture.from_url("https://x.com/fixture/status/1"))
            download.run()
        self.assertEqual(download.status, 0)
        saved = Path(download.pathfmt.path)
        self.assertEqual(saved.parent, root)
        self.assertNotEqual(saved, collision)
        self.assertEqual(collision.read_bytes(), b"unrelated")
        self.assert_video_and_audio(saved)
        self.assertEqual(set(root.iterdir()), {collision, saved})

    def test_pinned_reddit_dash_download_preserves_video_and_audio(self):
        directory = self.video_fixture()
        subprocess.run(['ffmpeg', '-nostdin', '-loglevel', 'error', '-i', str(directory / 'source.mp4'),
                        '-map', '0:v', '-map', '0:a', '-c', 'copy', '-f', 'dash',
                        str(directory / 'manifest.mpd')], check=True)
        post = {'id': 'abc123', 'author': 'fixture', 'created_utc': 1789516800,
                'url': 'https://v.redd.it/fixture', 'is_video': True, 'is_self': False,
                'selftext_html': '', 'subreddit': 'fixture', 'title': 'video',
                'secure_media': {'reddit_video': {'dash_url': Fixture.asset_url + '/video/manifest.mpd'}}}
        with patch.object(reddit.RedditSubmissionExtractor, 'submissions', return_value=iter([(post, [])])):
            status, result = self.run_download(url='https://www.reddit.com/comments/abc123')
        self.assertEqual(status, 0)
        self.assertEqual(result['videos'], 1)
        self.assertEqual(result['downloaded'], 1)
        files = list((Path(self.temp.name) / 'Reddit').rglob('*.mp4'))
        self.assertEqual(len(files), 1)
        self.assert_video_and_audio(files[0])

    def test_pinned_tiktok_video_selects_highest_rendition(self):
        self.video_fixture()
        item = {'id': '123', 'author': {'uniqueId': 'fixture'}, 'desc': 'video',
                'createTime': 1789516800, 'video': {'format': 'mp4', 'width': 64, 'height': 64,
                'bitrateInfo': [
                    {'PlayAddr': {'Width': 16, 'Height': 16, 'UrlList': ['http://invalid.invalid/low.mp4']}},
                    {'PlayAddr': {'Width': 64, 'Height': 64, 'UrlList': [Fixture.asset_url + '/video/source.mp4']}}]}}
        response = {'webapp.video-detail': {'statusCode': 0, 'itemInfo': {'itemStruct': item}}}
        with patch.object(tiktok.TiktokExtractor, '_extract_rehydration_data', return_value=response):
            status, result = self.run_download(url='https://www.tiktok.com/@fixture/video/123')
        self.assertEqual(status, 0)
        self.assertEqual(result['videos'], 1)
        self.assertEqual(result['downloaded'], 1)
        files = list((Path(self.temp.name) / 'TikTok').rglob('*.mp4'))
        self.assertEqual(len(files), 1)
        self.assert_video_and_audio(files[0])


if __name__ == '__main__':
    unittest.main()
