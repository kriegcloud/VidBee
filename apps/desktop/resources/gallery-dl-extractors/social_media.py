"""VidBee collection adapter for the pinned gallery-dl runtime.

Upstream extractors own site protocols. This adapter owns scope, strict image
quality, durable deduplication, and a versioned JSON-lines completion protocol.
"""
import datetime
import hashlib
import importlib.util
import json
import logging
import os
import re
import sqlite3
import struct
import time
import tempfile
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit
import html

from gallery_dl import config, extractor, exception
from gallery_dl.extractor.common import Extractor, Message

PREFIX = "__VIDBEE_SOCIAL__\t"
IMAGE_EXTENSIONS = {"jpg", "jpeg", "png", "gif", "webp", "avif", "heic", "heif", "bmp"}
VIDEO_EXTENSIONS = {"mp4", "webm", "mov", "mkv", "m4v", "gifv", "ts"}
AUDIO_EXTENSIONS = {"mp3", "m4a", "aac", "ogg", "opus", "wav"}
SOCIAL = {"twitter", "reddit", "tiktok", "instagram"}
MEDIA_HOSTS = {"imgur", "redgifs", "gfycat", "twitter", "reddit", "tiktok", "instagram"}
LINKED_CATEGORIES = {
    "twitter": {"tweet", "image"}, "reddit": {"submission", "image", "redirect"},
    "tiktok": {"post", "vmpost"}, "instagram": {"post"}, "imgur": {"image", "album", "gallery"},
    "redgifs": {"image"}, "gfycat": {"gfycat"},
}
GRAPH_CATEGORIES = {"following", "followers", "list-members"}

# Incremental refresh: stop after this many consecutive already-mapped posts.
KNOWN_RUN_STOP = 12

# Reddit stops every listing near 1000 posts and leaves removed ones out of the count.
REDDIT_LISTING_END = 900
REDDIT_COMMENT = re.compile(r"https://www\.reddit\.com/comments/([a-z0-9]+)/comment/([a-z0-9]+)/?$", re.I)
# Upstream reports a post whose media is gone with these messages. The listing itself is still intact.
REDDIT_MISSING_MEDIA = re.compile(r"(?:gallery|embed) \w+: (?:deleted|missing|skipping item|unable to fetch)")
REDDIT_LINKED_HOSTS = {"imgur", "redgifs", "gfycat"}


def _load_source_metadata():
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "source_metadata.py")
    spec = importlib.util.spec_from_file_location("vidbee_source_metadata", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


source_metadata = _load_source_metadata()


def post_page_url(child, data, post_id, author, kind):
    """The page a viewer opens for this post; embedded in every saved file."""
    if child.category == "twitter":
        return f"https://x.com/i/web/status/{post_id}"
    if child.category == "tiktok":
        post_type = "photo" if kind == "image" else "video"
        return f"https://www.tiktok.com/@{author}/{post_type}/{post_id}"
    permalink = data.get("permalink")
    if child.category == "reddit" and isinstance(permalink, str) and permalink.startswith("/"):
        return "https://www.reddit.com" + permalink
    post_url = data.get("post_url")
    if isinstance(post_url, str) and post_url.startswith("https://"):
        return post_url
    return child.url


def reddit_page(data):
    """The canonical page of a submission or comment. A comment keeps its own identity."""
    comment = data.get("comment")
    if comment:
        parent = str(comment.get("link_id") or "").removeprefix("t3_")
        return f"https://www.reddit.com/comments/{parent}/comment/{comment.get('id')}"
    return f"https://www.reddit.com/comments/{data.get('id')}"


def reddit_thumbnail(*posts):
    """A preview of at least 320 pixels wide when Reddit has one, else the largest."""
    for post in posts:
        previews = [[*(image.get("resolutions") or []), image.get("source") or {}]
                    for image in (post.get("preview") or {}).get("images") or []]
        media = post.get("media_metadata") or {}
        order = [item.get("media_id") for item in (post.get("gallery_data") or {}).get("items") or []]
        for key in order or media:
            asset = media.get(key) or {}
            previews.append([{"url": size.get("u") or size.get("gif"), "width": size.get("x")}
                             for size in [*(asset.get("p") or []), asset.get("s") or {}]])
        for sizes in previews:
            sizes = [size for size in sizes if size.get("url")]
            if sizes:
                return html.unescape(next((size for size in sizes if (size.get("width") or 0) >= 320), sizes[-1])["url"])
        # Text such as "self" or "nsfw" can stand in for a thumbnail.
        if str(post.get("thumbnail") or "").startswith("https://"):
            return html.unescape(post["thumbnail"])
    return None


def linked_page(child):
    """One stable page per linked asset, however the submission spelled its address."""
    key = getattr(child, "key", None)
    if key and child.category in ("redgifs", "gfycat"):
        return f"https://www.redgifs.com/watch/{key.lower()}"
    if key and child.category == "imgur":
        return f"https://imgur.com/{'a/' if child.subcategory == 'album' else ''}{key}"
    return child.url


def reddit_details(data, linked=None, linked_data=None):
    """Optional facts about a mapped Reddit item; absent when Reddit does not state them."""
    comment = data.get("comment") or {}
    parents = data.get("crosspost_parent_list") or []
    origin = parents[-1] if parents else {}
    media = origin or data
    video = ((media.get("secure_media") or media.get("media") or {}).get("reddit_video") or {})
    duration, creator, external = video.get("duration"), origin.get("author"), None
    if origin.get("id"):
        external = f"https://www.reddit.com/comments/{origin['id']}"
    if linked is not None:
        external = linked_page(linked)
        duration = linked_data.get("duration") or duration
        creator = linked_data.get("userName") or (linked_data.get("account") or {}).get("username") or creator
    details = {
        "title": html.unescape(str(comment.get("link_title") or data.get("title") or "")).strip()[:300],
        "thumbnail": reddit_thumbnail(*([comment] if comment else [data, media])),
        "duration": duration if isinstance(duration, (int, float)) and duration > 0 else None,
        "originalAuthor": None if creator == "[deleted]" else creator,
        "externalUrl": external,
    }
    return {key: value for key, value in details.items() if value}


def load_known_items(path):
    """Post ids from a previous map, written by VidBee to a JSON array file."""
    if not path:
        return frozenset()
    try:
        with open(path, encoding="utf-8") as handle:
            data = json.load(handle)
    except (OSError, ValueError):
        return frozenset()
    return frozenset(str(item) for item in data if isinstance(item, (str, int))) \
        if isinstance(data, list) else frozenset()


def safe(value):
    value = re.sub(r"[^\w.-]", "_", str(value or "unknown"), flags=re.ASCII).strip(". ")
    return value[:120] or "unknown"


def digest(filename):
    with open(filename, "rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def dimensions(filename):
    """Read dimensions without decoding or rewriting the original image bytes."""
    with open(filename, "rb") as handle:
        data = handle.read(32)
        if data.startswith(b"\x89PNG\r\n\x1a\n") and len(data) >= 24:
            return struct.unpack(">II", data[16:24])
        if data[:6] in (b"GIF87a", b"GIF89a"):
            return struct.unpack("<HH", data[6:10])
        if data[:2] == b"\xff\xd8":
            handle.seek(2)
            while True:
                byte = handle.read(1)
                if not byte:
                    raise ValueError("Truncated JPEG")
                if byte != b"\xff":
                    continue
                marker = handle.read(1)
                while marker == b"\xff":
                    marker = handle.read(1)
                if marker in (b"\xd8", b"\x01") or (marker and 0xD0 <= marker[0] <= 0xD7):
                    continue
                if marker in (b"\xd9", b"\xda", b""):
                    break
                raw = handle.read(2)
                if len(raw) != 2:
                    break
                length = int.from_bytes(raw, "big")
                if length < 2:
                    break
                if marker[0] in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                    frame = handle.read(5)
                    height, width = struct.unpack(">HH", frame[1:5])
                    return width, height
                handle.seek(length - 2, 1)
            raise ValueError("JPEG dimensions missing")
        if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
            if data[12:16] == b"VP8X":
                return 1 + int.from_bytes(data[24:27], "little"), 1 + int.from_bytes(data[27:30], "little")
            if data[12:16] == b"VP8L" and data[20] == 0x2F:
                bits = int.from_bytes(data[21:25], "little")
                return (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
            if data[12:16] == b"VP8 " and data[23:26] == b"\x9d\x01\x2a":
                width, height = struct.unpack("<HH", data[26:30])
                return width & 0x3FFF, height & 0x3FFF
        # AVIF/HEIF store dimensions in an ispe full box. Bound the header scan.
        if data[4:8] == b"ftyp":
            handle.seek(0)
            header = handle.read(1024 * 1024)
            offset = header.find(b"ispe")
            if offset >= 0 and len(header) >= offset + 16:
                return struct.unpack(">II", header[offset + 8:offset + 16])
        if data[:2] == b"BM":
            return struct.unpack("<ii", data[18:26])
    raise ValueError("Unrecognized or unreadable image; highest-quality verification failed")


class PartyPublication:
    """Only the desktop can opt a routed download into the party receipt store."""
    def __init__(self, options, destination):
        location = Path(__file__).resolve().parents[1] / "party-collection" / "originals.py"
        spec = importlib.util.spec_from_file_location("vidbee_originals", location)
        self.worker = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.worker)
        self.root = Path(options["root"]).resolve(strict=True)
        self.excluded = tuple(Path(item).resolve() for item in options["excluded"])
        self.database = Path(options["database"])
        self.destination = Path(destination)
        if not self.allowed(self.destination) or self.database.resolve().is_relative_to(self.root):
            raise ValueError("Unsafe party configuration")
        self.stage = tempfile.TemporaryDirectory(dir=self.destination / ".vidbee", prefix="incoming-")

    def allowed(self, path):
        return path.is_relative_to(self.root) and not any(path.is_relative_to(item) for item in self.excluded)

    def publish(self, data, filename):
        part = Path(filename)
        target = self.destination / part.relative_to(self.stage.name)
        record = source_metadata.party.collect(data)
        page = record["page"] if record and source_metadata.party.stable_page(record) else data.get("vb_page_url")
        try:
            source = self.worker.source_page(page)
        except ValueError:
            source = None
        return self.worker.publish_staged(self.root, target, part, source, self.database, self.excluded,
                                          tag_new_media=source_metadata.tag_staged)


class Manifest:
    def __init__(self, root, run_id):
        private = os.path.join(root, ".vidbee")
        os.makedirs(private, mode=0o700, exist_ok=True)
        self.path = os.path.join(private, "social-media.sqlite")
        if os.path.islink(private) or os.path.islink(self.path):
            raise exception.AbortExtraction("Manifest directory contains an unsafe symbolic link")
        self.db = sqlite3.connect(self.path, timeout=30)
        os.chmod(self.path, 0o600)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, path TEXT, size INTEGER, sha256 TEXT, width INTEGER, height INTEGER, quality TEXT)")
        self.db.execute("CREATE INDEX IF NOT EXISTS assets_sha256 ON assets (sha256)")
        # Source URLs are embedded after download, so sha256 hashes the tagged file on
        # disk; origin_sha256 keeps the downloaded bytes for cross-post deduplication.
        columns = {row[1] for row in self.db.execute("PRAGMA table_info(assets)")}
        if "origin_sha256" not in columns:
            self.db.execute("ALTER TABLE assets ADD COLUMN origin_sha256 TEXT")
        self.db.execute("CREATE INDEX IF NOT EXISTS assets_origin_sha256 ON assets (origin_sha256)")
        self.db.execute("CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, summary TEXT NOT NULL)")
        self.db.execute("CREATE TEMP TABLE seen (kind TEXT, id TEXT, PRIMARY KEY(kind,id))")
        self.run_id = run_id

    def first(self, kind, value):
        result = self.db.execute("INSERT OR IGNORE INTO seen VALUES (?,?)", (kind, str(value)))
        return result.rowcount == 1

    def verified(self, key, path, width, height, allow_account_alias=False, publication=None):
        row = self.db.execute("SELECT path,size,sha256,width,height,quality FROM assets WHERE id=?", (key,)).fetchone()
        if not row or row[5] != "highest-v1":
            return None
        saved, size, sha256, saved_width, saved_height, _ = row
        # CDNs can return JPEG bytes for a .webp URL. gallery-dl corrects the
        # extension; keep those native bytes and find the verified final path.
        same_asset_path = (os.path.dirname(saved) == os.path.dirname(path) and
                           os.path.splitext(os.path.basename(saved))[0] == os.path.splitext(os.path.basename(path))[0])
        account_directory = os.path.dirname(path)
        account_alias = (allow_account_alias and
                         os.path.commonpath((saved, account_directory)) == account_directory)
        # The desktop library can rename a new image to its content hash.
        # Only follow the exact hash name under this asset's own directory,
        # and prove the bytes before changing the saved path.
        suffix = os.path.splitext(saved)[1].lower()
        if (size <= 0 or (width and saved_width < width) or (height and saved_height < height)):
            return None
        choices = []
        if publication and not publication.allowed(Path(saved)):
            return None
        if same_asset_path or account_alias or publication:
            choices.append(saved)
        if (os.path.dirname(saved) == account_directory and suffix[1:] in IMAGE_EXTENSIONS
                and re.fullmatch("[a-f0-9]{64}", sha256 or "")):
            choices.append(os.path.join(account_directory, sha256 + suffix))
        for candidate in choices:
            try:
                if (os.path.realpath(candidate) != candidate or not os.path.isfile(candidate)
                        or os.path.getsize(candidate) != size or digest(candidate) != sha256):
                    continue
                if candidate != saved:
                    self.db.execute("UPDATE assets SET path=? WHERE id=? AND path=? AND sha256=?",
                                    (candidate, key, saved, sha256))
                    self.db.commit()
                return candidate
            except OSError:
                continue
        return None

    def duplicate_content(self, path, width, height):
        sha256 = digest(path)
        account_directory = os.path.dirname(path)
        for saved, size, saved_sha256, saved_width, saved_height in self.db.execute(
                "SELECT path,size,sha256,width,height FROM assets "
                "WHERE (sha256=? OR origin_sha256=?) AND quality='highest-v1'", (sha256, sha256)):
            if saved == path or os.path.realpath(saved) != saved:
                continue
            if os.path.commonpath((saved, account_directory)) != account_directory:
                continue
            if (os.path.isfile(saved) and os.path.getsize(saved) == size and size > 0 and
                    (not width or saved_width >= width) and (not height or saved_height >= height) and
                    digest(saved) == saved_sha256):
                return saved
        return None

    def alias(self, key, saved):
        self.db.execute("INSERT OR REPLACE INTO assets (id,path,size,sha256,width,height,quality,origin_sha256) "
                        "SELECT ?,path,size,sha256,width,height,quality,origin_sha256 FROM assets WHERE path=? LIMIT 1",
                        (key, saved))
        self.db.commit()

    def record(self, key, path, width, height, origin_sha256=None):
        size = os.path.getsize(path)
        if size <= 0:
            raise ValueError("Empty media file")
        self.db.execute("INSERT OR REPLACE INTO assets (id,path,size,sha256,width,height,quality,origin_sha256) "
                        "VALUES (?,?,?,?,?,?,?,?)",
                        (key, path, size, digest(path), width, height, "highest-v1", origin_sha256))
        self.db.commit()
        return size

    def summary(self, summary):
        self.db.execute("INSERT OR REPLACE INTO runs VALUES (?,?)", (self.run_id, json.dumps(summary)))
        self.db.commit()


def record_asset(data):
    """gallery-dl's built-in Python postprocessor calls this only after success."""
    adapter = data["_extr"]
    adapter.record(data, str(data["_path"]))


class ErrorCapture(logging.Handler):
    def __init__(self, adapter):
        super().__init__(logging.WARNING)
        self.adapter = adapter

    def emit(self, record):
        # Upstream can log a missing post/asset and exit zero. Do not call that
        # an exhausted collection. Rate-limit waits themselves are not errors.
        message = record.getMessage().lower()
        if self.adapter.mapping and REDDIT_MISSING_MEDIA.match(message):
            self.adapter.coverage["unavailable"] += 1
            return
        if record.levelno >= logging.ERROR or any(word in message for word in (
                "missing", "unavailable", "failed", "could not", "unable to", "skipping item", "deleted", "error while")):
            self.adapter.extraction_error = True


class VidBeeSocialExtractor(Extractor):
    category = "vidbee-social"
    subcategory = "collection"
    pattern = r"vidbee-social:(https?://.+)"
    directory_fmt = ("{vb_platform}", "{vb_owner}", "{vb_post}")
    filename_fmt = "{vb_asset}.{extension}"
    cookies_domain = None

    def _init(self):
        self.inspect_mode = self.config("inspect", False)
        self.mapping = bool(self.inspect_mode and self.config("map-items", False))
        self.coverage = {"scanned": 0, "unavailable": 0}
        self.known_stop = False
        self.origins = {}
        self.failed_hosts = set()
        self.source_url = self.groups[0]
        self.options = self.config("options", {})
        self.source = self.config("source", {})
        if self.source.get("platform") in ("tiktok", "x"):
            self.directory_fmt = ("{vb_platform}", "{vb_owner}")
            self.filename_fmt = "{vb_post}_{vb_asset}.{extension}"
        self.root_directory = os.path.realpath(self.config("destination"))
        self.manifest = Manifest(self.root_directory, self.config("run-id"))
        options = self.config("publication")
        self.publication = PartyPublication(options, self.root_directory) if options and not self.inspect_mode else None
        self.summary = {"posts": 0, "images": 0, "videos": 0, "downloaded": 0,
                        "existing": 0, "failed": 0, "totalSize": 0, "reason": "incomplete",
                        "manifestPath": self.manifest.path, "startedAt": int(time.time() * 1000)}
        self.extraction_error = False
        self.limit_reached = False
        self.known_items = load_known_items(self.config("known-items-file"))
        self.known_run = 0
        self.known_counted = set()
        self.asset_done = False
        self.root_author = None
        self.picture_reported = False
        self.request_sequence = 0
        self.handler = ErrorCapture(self)
        config.set(("extractor", self.category), "postprocessors", [{
            "name": "python", "function": __file__ + ":record_asset", "event": "after"}])
        config.set(("extractor", self.category), "skip", False)
        config.set(("extractor", self.category), "directory", list(self.directory_fmt))
        config.set(("extractor", self.category), "filename", self.filename_fmt)
        config.set(("extractor", self.category), "base-directory", self.publication.stage.name if self.publication else self.root_directory)
        self._configure_sites()

    def _configure_sites(self):
        thread = self.options.get("scope") == "thread" or self.options.get("expandThreads", False)
        # A saved listing mixes submissions and comments. Only a map reads both without opening threads.
        reddit_comments = {"comments", "comment", "saved"} if self.mapping else {"comments", "comment"}
        settings = {
            "twitter": {"size": ["orig"], "previews": False, "conversations": thread,
                        "showreplies": True, "showmore": True, "replies": True,
                        "retweets": self.source.get("kind") != "profile" and self.source.get("category") != "tweets", "quoted": self.options.get("linkedMedia", True),
                        "text-tweets": True, "videos": True, "ratelimit": "abort:1"},
            "reddit": {"api": "rest", "comments": 500 if thread or self.source.get("category") in reddit_comments else 0,
                       "morecomments": True, "previews": False, "embeds": True,
                       "videos": "dash", "pinned": True, "recursion": 1 if self.options.get("linkedMedia", True) else 0, "selftext": self.options.get("linkedMedia", True)},
            "tiktok": {"photos": True, "videos": True, "covers": False,
                       "audio": self.options.get("slideshowAudio", False), "subtitles": False},
            "instagram": {"videos": True, "previews": False, "audio": False},
        }
        if thread:
            settings["reddit"]["only"] = False
        for site, values in settings.items():
            for key, value in values.items():
                config.set(("extractor", site), key, value)

    def event(self, kind):
        self.manifest.summary(self.summary)
        print(PREFIX + json.dumps({"type": kind, "summary": self.summary}), flush=True)

    def asset(self, path, kind):
        """Report one verified file so the host can open this post's own media."""
        print(PREFIX + json.dumps({"type": "asset", "path": path, "kind": kind}), flush=True)

    def picture(self, child, data):
        """Report the mapped profile's own picture once; other authors' pictures are ignored."""
        if self.picture_reported or not self.inspect_mode or not self.config("map-items", False):
            return
        if child.category == "twitter":
            person, name, keys = data.get("user"), "name", ("profile_image",)
        elif child.category == "tiktok":
            person, name, keys = data.get("author"), "uniqueId", ("avatarLarger", "avatarMedium")
        else:
            return
        if not isinstance(person, dict):
            return
        url = next((person[key] for key in keys if person.get(key)), None)
        if url and str(person.get(name)).lower() == str(self.source.get("owner")).lower():
            self.picture_reported = True
            print(PREFIX + json.dumps({"type": "profile", "picture": url}), flush=True)

    def _track_reddit(self, child):
        """Count what a mapped listing returns, and open one comment by its own page."""
        submissions = child.submissions
        comment = REDDIT_COMMENT.match(self.source_url)

        def single_comment():
            post_id, comment_id = comment.groups()
            post, replies = child.api._call(f"/comments/{post_id}/.json",
                                            {"comment": comment_id, "context": "0", "depth": "1"})
            found = [reply for reply in child.api._flatten(replies) if reply.get("id") == comment_id]
            if not found:
                raise exception.NotFoundError("comment")
            found[0].setdefault("link_title", post["data"]["children"][0]["data"].get("title"))
            yield None, found

        def listing():
            self._expand_listing(getattr(child, "api", None))
            for submission, comments in submissions():
                self.coverage["scanned"] += 1
                self._reddit_picture(child.kwdict.get("user"), submission or (comments or ({},))[0])
                yield submission, comments

        child.submissions = single_comment if comment else listing

    def _expand_listing(self, api):
        """Ask for full pages with community details. Saved posts must not open their threads."""
        if api is None:
            return
        call = api._call

        def expanded(endpoint, params):
            listing = endpoint.startswith(("/r/", "/user/")) and endpoint.endswith("/.json")
            if listing:
                params.setdefault("limit", "100")
                params.setdefault("sr_detail", "1")
            data = call(endpoint, params)
            if listing:
                for entry in data["data"]["children"]:
                    if entry["kind"] == "t3":
                        entry["data"]["num_comments"] = 0
            return data
        api._call = expanded

    def _reddit_picture(self, user, post):
        """Report the user's or community's own picture once; Reddit's default avatars are not pictures."""
        if self.picture_reported:
            return
        person = user or post.get("sr_detail") or {}
        name = person.get("name") if user else person.get("display_name")
        keys = ("snoovatar_img", "icon_img") if user else ("community_icon", "icon_img")
        url = next((person[key] for key in keys if person.get(key)), None)
        if (url and "://www.redditstatic.com/" not in url
                and str(name).lower() == str(self.source.get("owner")).lower()):
            self.picture_reported = True
            print(PREFIX + json.dumps({"type": "profile", "picture": html.unescape(url)}), flush=True)

    def _report_coverage(self):
        end = ("interrupted" if self.summary["reason"] == "incomplete" else "incremental" if self.known_stop
               else "site-limit" if self.coverage["scanned"] >= REDDIT_LISTING_END else "exhausted")
        print(PREFIX + json.dumps({"type": "coverage", "coverage": {**self.coverage, "end": end}}), flush=True)

    def _walk_submission_link(self, host, target, submission):
        """Read a submission's linked media. One removed asset must not end the whole map."""
        if host in self.failed_hosts:
            return
        failed = self.extraction_error
        try:
            yield from self._walk(target, 1, {"submission": submission})
        except (exception.ExtractionError, AttributeError, KeyError, TypeError, ValueError) as error:
            # Host APIs wrap the HTTP failure in their own error.
            status = getattr(error, "status", 0) or getattr(error.__context__, "status", 0)
            if isinstance(error, exception.NotFoundError) or status in (404, 410, 451):
                self.coverage["unavailable"] += 1
                self.extraction_error = failed
                return
            self.extraction_error = True
            self.failed_hosts.add(host)
            self.log.warning("Linked %s media could not be read (HTTP %s): %s", host, status or "unknown", error)

    def record(self, data, filename):
        filename = os.path.realpath(filename)
        if os.path.commonpath((filename, self.root_directory)) != self.root_directory:
            raise ValueError("Media path escaped the download directory")
        if self.publication and not Path(filename).is_relative_to(self.publication.stage.name):
            raise ValueError("Social quality checks require a private staged file")
        width = height = 0
        if data["vb_kind"] == "image":
            try:
                width, height = dimensions(filename)
                if width < data["vb_width"] or height < data["vb_height"]:
                    raise ValueError("Image is smaller than the highest available rendition")
            except (ValueError, OSError, struct.error, IndexError):
                os.replace(filename, filename + ".quality-failed")
                self.summary["failed"] += 1
                self.asset_done = True
                self.log.error("Image quality verification failed; lower-quality copies are not accepted")
                self.event("progress")
                return
        if self.publication:
            original = digest(filename)
            result = self.publication.publish(data, filename)
            saved = result["path"]
            # Metadata changes affect every saved source pointing at this original.
            self.manifest.db.execute("UPDATE assets SET sha256=?,size=? WHERE path=? AND sha256=?",
                                     (digest(saved), os.path.getsize(saved), saved, result["previous"]))
            size = self.manifest.record(data["vb_key"], saved, width, height, original)
            source_metadata.tag_asset(data, saved, existing=True)
            self.asset(saved, data["vb_kind"])
            self.asset_done = True
            self.summary["existing" if result["reused"] else "downloaded"] += 1
            self.summary["totalSize"] += size
            self.event("progress")
            return
        if data["vb_platform"] == "X":
            duplicate = self.manifest.duplicate_content(filename, width, height)
            if duplicate:
                os.remove(filename)
                self.manifest.alias(data["vb_key"], duplicate)
                self.asset(duplicate, data["vb_kind"])
                self.asset_done = True
                self.summary["existing"] += 1
                self.summary["totalSize"] += os.path.getsize(duplicate)
                self.event("progress")
                return
        origin_sha256 = digest(filename)
        if self.config("staged", False):
            # The desktop decides later whether this file may join the party.
            self._stage_file(data, filename)
        else:
            source_metadata.tag_asset(data, filename)
        size = self.manifest.record(data["vb_key"], filename, width, height, origin_sha256)
        self.asset(filename, data["vb_kind"])
        self.asset_done = True
        self.summary["downloaded"] += 1
        self.summary["totalSize"] += size
        self.event("progress")

    def _stage_file(self, data, filename):
        location = Path(__file__).resolve().with_name("party_publication.py")
        spec = importlib.util.spec_from_file_location("vidbee_party_publication", location)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        record = source_metadata.party.collect(data)
        page = record["page"] if record and source_metadata.party.stable_page(record) else data.get("vb_page_url")
        module.stage_file(data, filename, page)

    def _guard_requests(self, child):
        request = child.request
        self.request_sequence += 1
        sequence = self.request_sequence

        def guarded(url, *args, **kwargs):
            params = kwargs.get("params") or {}
            if isinstance(params, dict):
                cursor = params.get("after") or params.get("cursor") or params.get("maxCursor") or params.get("max_id")
                variables = params.get("variables")
                if isinstance(variables, str):
                    try:
                        cursor = cursor or json.loads(variables).get("cursor")
                    except (ValueError, AttributeError):
                        pass
                if cursor and not self.manifest.first("cursor", f"{sequence}:{urlsplit(url).path}:{cursor}"):
                    raise exception.AbortExtraction("Pagination did not advance; collection is incomplete")
            response = request(url, *args, **kwargs)
            self.event("progress")
            return response
        child.request = guarded

    def _post(self, child, data):
        comment = data.get("comment") or {}
        post_id = str(comment.get("id") or data.get("tweet_id") or data.get("id") or data.get("post_id") or data.get("filename") or "unknown")
        author = comment.get("author") or data.get("author") or data.get("user") or data.get("username") or self.source.get("owner")
        if isinstance(author, dict):
            author = author.get("uniqueId") or author.get("name") or author.get("screen_name") or author.get("username") or author.get("id")
        return post_id, str(author or "unknown")

    def _in_date_range(self, data):
        date = data.get("date") or data.get("created_utc") or data.get("createTime")
        if isinstance(date, (int, float)):
            date = datetime.datetime.fromtimestamp(date, datetime.timezone.utc)
        if isinstance(date, datetime.datetime):
            date = date.date().isoformat()
        elif isinstance(date, str):
            date = date[:10]
        else:
            if (self.options.get("since") or self.options.get("until")) and self.source.get("kind") != "image":
                raise exception.AbortExtraction("Post date is unavailable; cannot apply the requested date limit")
            return True
        return ((not self.options.get("since") or date >= self.options["since"]) and
                (not self.options.get("until") or date <= self.options["until"]))

    def _walk(self, url, depth=0, context=None):
        if not self.manifest.first("url", url):
            return
        child = extractor.find(url)
        if child is None and depth:
            return
        if child is None:
            raise exception.AbortExtraction("Linked media has no supported extractor")
        if depth and child.category not in MEDIA_HOSTS:
            return
        if (depth and not (context or {}).get("graph", False) and
                child.subcategory not in LINKED_CATEGORIES.get(child.category, set())):
            return
        self._guard_requests(child)
        child.log.addHandler(self.handler)
        current = {}
        if (depth == 0 and child.category == "reddit" and hasattr(child, "submissions")
                and (self.mapping or REDDIT_COMMENT.match(self.source_url))):
            self._track_reddit(child)
        submission = (context or {}).get("submission")
        try:
            child.initialize()
            if self.session is None or depth == 0:
                self.session = child.session
                self.cookies = child.cookies
            expanded = False
            for message, target, original in child.items():
                data = dict(original)
                if message == Message.Directory:
                    if depth == 0 and self.known_run >= KNOWN_RUN_STOP:
                        # Stop between posts, so the last known gallery keeps all its assets.
                        self.known_stop = self.limit_reached = True
                        return
                    current = data
                    self.picture(child, data)
                    expanded = (child.category == "twitter" and self.options.get("expandThreads")
                                and depth == 0 and child.subcategory != "tweet")
                    if expanded:
                        post_id, _ = self._post(child, data)
                        if self._in_date_range(data):
                            yield from self._walk(f"https://x.com/i/web/status/{post_id}", depth + 1)
                        if self.limit_reached:
                            return
                    if (child.category == "twitter" and not expanded and depth < 1
                            and self.options.get("linkedMedia", True) and self._in_date_range(data)):
                        for linked in re.findall(r"https?://[^\s<>]+", data.get("content", "")):
                            linked = linked.rstrip(".,;!)]}")
                            linked_child = extractor.find(linked)
                            if linked_child and linked_child.category in {"imgur", "redgifs", "gfycat"}:
                                yield from self._walk(linked, depth + 1)
                                if self.limit_reached:
                                    return
                    if child.category == "reddit" and data.get("id") and data.get("author"):
                        self.root_author = str(data["author"])
                    continue
                if message == Message.Queue and data.get("_ytdl_manifest"):
                    message, target = Message.Url, "ytdl:" + target.removeprefix("ytdl:")
                    data["extension"] = "mp4"
                if message == Message.Queue:
                    is_graph = depth == 0 and child.subcategory in GRAPH_CATEGORIES
                    # Internal redirects and dispatch are traversal, not link recursion.
                    native = child.category in SOCIAL and extractor.find(target)
                    internal = native and native.category == child.category and (
                        child.subcategory in {"user", "redirect", "vmpost", "hashtag", "quotes"} or is_graph)
                    if submission:
                        # An Imgur gallery only names its album or image.
                        yield from self._walk(target, depth, context)
                    elif (depth == 0 and child.category == "reddit" and self.mapping and native
                            and (native.category in REDDIT_LINKED_HOSTS
                                 or (native.category, native.subcategory) == ("reddit", "image"))):
                        # Keep the submission as the downloadable page, even for external embeds.
                        yield from self._walk_submission_link(native.category, target, {**current, **data})
                    elif internal:
                        yield from self._walk(target, depth if not is_graph else depth + 1,
                                              {"graph": is_graph or (context or {}).get("graph", False)})
                    elif self.options.get("linkedMedia", True) and depth < 1:
                        yield from self._walk(target, depth + 1, {"graph": False})
                    if self.limit_reached:
                        return
                    continue
                if expanded:
                    continue
                if message != Message.Url:
                    continue
                data = {**current, **data}
                if child.category == "reddit" and not self.mapping and not self.options.get("linkedMedia", True) and data.get("crosspost_parent_list"):
                    continue
                post_id, author = self._post(child, data)
                if child.category == "twitter" and child.subcategory == "tweet":
                    root = getattr(child, "_user_obj", None) or {}
                    self.root_author = (root.get("legacy") or {}).get("screen_name") or self.root_author
                if self.root_author is None:
                    self.root_author = author
                if self.options.get("authorOnly") and author.lower() != self.root_author.lower():
                    continue
                if not self._in_date_range(data):
                    continue
                post_key = f"{child.category}:{post_id}"
                if self.manifest.first("post", post_key):
                    limit = self.options.get("maxPosts")
                    if limit and self.summary["posts"] >= limit:
                        self.limit_reached = True
                        return
                    self.summary["posts"] += 1
                if child.category == "reddit" and urlsplit(target).hostname in {"preview.redd.it", "i.redd.it"}:
                    parsed = urlsplit(html.unescape(target))
                    target = urlunsplit(("https", "i.redd.it", parsed.path, "", ""))
                ext = str(data.get("extension") or urlsplit(target.removeprefix("ytdl:")).path.rpartition(".")[2]).lower()
                kind = "image" if ext in IMAGE_EXTENSIONS else "video" if ext in VIDEO_EXTENSIONS or target.startswith("ytdl:") else "audio" if ext in AUDIO_EXTENSIONS else "unknown"
                if kind == "unknown":
                    raise exception.AbortExtraction("Unknown media format; collection is incomplete")
                media = self.options.get("media", "all")
                if (kind == "image" and media == "videos") or (kind == "video" and media == "images") or (kind == "audio" and not self.options.get("slideshowAudio")):
                    continue
                if kind == "image":
                    data.pop("_fallback", None)
                if kind == "image" and child.category not in SOCIAL:
                    # Linked hosts must provide their original asset, not a thumbnail.
                    data.pop("_fallback", None)
                asset_id = str(data.get("num") or data.get("file_id") or data.get("filename") or "1")
                # Multiple direct Reddit links can share post ID but no item number.
                if child.category == "reddit":
                    asset_id = hashlib.sha256(urlsplit(target).path.encode()).hexdigest()[:16]
                key = f"{post_key}:{asset_id}:{kind}"
                if not self.manifest.first("asset", key):
                    continue
                width = int(data.get("width") or 0) if kind == "image" else 0
                height = int(data.get("height") or 0) if kind == "image" else 0
                if child.category == "reddit" and kind == "image":
                    media = (data.get("crosspost_parent_list") or [data])[-1]
                    media = (data.get("comment") or media).get("media_metadata") or {}
                    for rendition in media.values():
                        original_image = rendition.get("s") or {}
                        image_url = original_image.get("u") or original_image.get("gif") or ""
                        if urlsplit(image_url).path == urlsplit(target).path:
                            width = int(original_image.get("x") or width)
                            height = int(original_image.get("y") or height)
                            break
                if child.category == "tiktok" and kind == "image":
                    image = data.get("image") or {}
                    width = int(image.get("imageWidth") or width)
                    height = int(image.get("imageHeight") or height)
                platform = {"twitter": "X", "reddit": "Reddit", "tiktok": "TikTok", "instagram": "Instagram"}.get(child.category, safe(child.category))
                metadata = {**data, "vb_platform": platform, "vb_owner": safe(data.get("subreddit") or author),
                            "vb_post": safe(post_id), "vb_asset": safe(asset_id), "vb_key": key,
                            "vb_kind": kind, "vb_width": width, "vb_height": height, "extension": ext,
                            "vb_page_url": post_page_url(child, data, post_id, author, kind)}
                if child.category in ("tiktok", "twitter"):
                    relative_path = (platform, metadata["vb_owner"],
                                     f"{metadata['vb_post']}_{metadata['vb_asset']}.{ext}")
                else:
                    relative_path = (platform, metadata["vb_owner"], metadata["vb_post"],
                                     safe(asset_id) + "." + ext)
                filename = os.path.join(self.root_directory, *relative_path)
                if os.path.commonpath((os.path.realpath(filename), self.root_directory)) != self.root_directory:
                    raise exception.AbortExtraction("Media directory contains an unsafe symbolic link")
                if kind in ("image", "video"):
                    self.summary["images" if kind == "image" else "videos"] += 1
                if self.inspect_mode:
                    if self.mapping and (submission or child.category in ("twitter", "tiktok", "reddit")):
                        linked_data = data
                        if submission:
                            data = submission
                            post_id, author = self._post(child, data)
                        item = {"id": post_id, "url": metadata["vb_page_url"], "kind": kind, "author": author}
                        if submission or child.category == "reddit":
                            item["url"] = reddit_page(data)
                            item.update(reddit_details(data, child if submission and child.category != "reddit" else None,
                                                       linked_data))
                            # A crosspost, its original and a repeated link are one item. The first one wins.
                            origin = item.get("externalUrl", item["url"])
                            if self.origins.setdefault(origin, post_id) != post_id:
                                continue
                        date = data.get("date")
                        if isinstance(date, datetime.datetime):
                            item["date"] = int(date.replace(tzinfo=datetime.timezone.utc).timestamp() * 1000)
                        print(PREFIX + json.dumps({"type": "item", "item": item}), flush=True)
                        if self.known_items and post_id not in self.known_counted:
                            self.known_counted.add(post_id)
                            self.known_run = self.known_run + 1 if post_id in self.known_items else 0
                    self.event("progress")
                    continue
                if verified_path := self.manifest.verified(
                        key, filename, width, height, child.category == "twitter", self.publication):
                    self.summary["existing"] += 1
                    self.summary["totalSize"] += os.path.getsize(verified_path)
                    if child.category in ("tiktok", "instagram"):
                        source_metadata.tag_asset(metadata, verified_path, existing=True)
                    self.asset(verified_path, kind)
                    self.event("progress")
                    continue
                self.asset_done = False
                yield Message.Directory, self.source_url, metadata
                yield Message.Url, target, metadata
                if not self.asset_done:
                    self.summary["failed"] += 1
                    self.event("progress")
                if self.limit_reached:
                    return
        finally:
            child.log.removeHandler(self.handler)

    def items(self):
        try:
            yield from self._walk(self.source_url)
            if self.extraction_error or self.summary["failed"]:
                raise exception.AbortExtraction("Collection is incomplete; retry the failed media or refresh authentication")
            self.summary["reason"] = "limit" if (self.limit_reached or self.options.get("since") or self.options.get("until")) else "exhausted"
        finally:
            if self.mapping and self.source.get("platform") == "reddit":
                self._report_coverage()
            self.summary["finishedAt"] = int(time.time() * 1000)
            self.event("complete")
            self.manifest.db.close()
            if self.publication:
                self.publication.stage.cleanup()
