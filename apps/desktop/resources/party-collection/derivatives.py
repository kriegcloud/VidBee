"""Suggest images that may be derivatives of each other. A person has to review every suggestion.

Command line:
    derivatives.py --database INVENTORY --root ORIGINAL --cache FILE

Prints one JSON object. It holds relative file names, so keep it local. Exit codes: 0 complete,
1 partial, 2 refused, 3 disconnected, 130 interrupted. From Python use find().

The inventory and the media are only read. Nothing is linked, tagged or moved, and similarity
never proves a source or which file came first. Fingerprints and comparisons are kept in the
cache file outside the media, so a later run continues where an earlier one stopped.

Each image becomes a small gray picture with points that keep their look after a resize or crop.
Images that share point codes are candidates. Each candidate pair is then aligned and compared
block by block. Every image has a fixed search limit, so the work grows with the number of images.
"""
import argparse
from array import array
from collections import defaultdict
from functools import lru_cache
import hashlib
import importlib.util
from itertools import accumulate
import json
import math
import os
from pathlib import Path
import shutil
import signal
import sqlite3
import stat
import struct
import subprocess
import sys
import time
import warnings
import zlib


def load_inventory():
    # Isolated mode leaves this folder out of the import path. Never write bytecode next to the app.
    spec = importlib.util.spec_from_file_location(
        "party_inventory", Path(__file__).resolve().with_name("inventory.py"))
    module = importlib.util.module_from_spec(spec)
    previous, sys.dont_write_bytecode = sys.dont_write_bytecode, True
    try:
        spec.loader.exec_module(module)
    finally:
        sys.dont_write_bytecode = previous
    return module


inventory = load_inventory()
Refused, Disconnected = inventory.Refused, inventory.Disconnected

APPLICATION = 0x56424D44
# Raise this when a fingerprint or comparison rule changes. Older caches are then refused.
VERSION = 1
SIZE = 256
SMALL = 128
MAX_PIXELS = 300_000_000
MIN_CONTRAST = 4.0
MIN_POINTS = 8
# Point sizes with the number of points for each. A crop needs many small points in its parent.
RADII = {3.0: 30, 3.8: 26, 4.8: 22, 6.0: 18, 7.6: 16, 9.5: 14, 12.0: 12, 15.0: 10, 19.0: 8, 24.0: 4}
BAND = 20
BANDS = 3
BUCKET = 64
NEIGHBORS = 12
NEAR = 14
CELLS = 32
BLOCKS = 8
# One odd block out of 64 is still normal for a compressed copy.
CLEAN = BLOCKS * BLOCKS - 1
POINT = struct.Struct("<3fQ")
FFMPEG_FORMATS = "jpeg_pipe,png_pipe,webp_pipe,tiff_pipe,gif,gif_pipe,bmp_pipe,jpegxl_pipe,mov"
# FFmpeg can return one tile of these instead of the whole picture.
TILED = {".heic", ".heif"}
SCHEMA = f"""
BEGIN;
CREATE TABLE images (
    id INTEGER PRIMARY KEY, sha256 TEXT NOT NULL UNIQUE, informative INTEGER NOT NULL,
    width INTEGER, height INTEGER, small_width INTEGER NOT NULL, small_height INTEGER NOT NULL,
    small BLOB NOT NULL, points BLOB NOT NULL);
CREATE TABLE pairs (
    first INTEGER NOT NULL REFERENCES images(id), second INTEGER NOT NULL REFERENCES images(id),
    evidence TEXT, PRIMARY KEY (first, second)) WITHOUT ROWID;
CREATE TABLE codes (code INTEGER NOT NULL, image INTEGER NOT NULL);
PRAGMA application_id={APPLICATION};
PRAGMA user_version={VERSION};
COMMIT;
"""


class Undecodable(Exception):
    """The decoder read the file and could not make a picture from it."""


class Unavailable(Exception):
    """No installed decoder handles this format."""


# Decoders return (original width or None, original height or None, width, height, gray bytes).

def pillow_decoder():
    try:
        from PIL import Image, ImageOps
    except ImportError:
        return None

    def decode(fd):
        with os.fdopen(os.dup(fd), "rb") as stream, warnings.catch_warnings():
            warnings.simplefilter("ignore")
            stream.seek(0)
            try:
                image = Image.open(stream)
            except Exception:
                # Pillow knows only the formats it was built with. Another decoder may read this one.
                raise Unavailable from None
            with image:
                try:
                    width, height = image.size
                    if width * height > MAX_PIXELS:
                        raise Undecodable
                    if image.mode[0] in "IF":
                        raise Unavailable
                    image.draft("L", (SIZE * 2, SIZE * 2))
                    turned = ImageOps.exif_transpose(image).convert("L")
                    if (turned.width > turned.height) != (image.width > image.height):
                        width, height = height, width
                    scale = SIZE / max(turned.size)
                    size = tuple(max(1, round(side * scale)) for side in turned.size)
                    small = turned.resize(size, Image.Resampling.BOX if scale < 1 else Image.Resampling.BILINEAR)
                    return width, height, *size, small.tobytes()
                except (Undecodable, Unavailable):
                    raise
                except Exception:
                    raise Undecodable from None
    return decode


def ffmpeg_decoder(tool):
    def decode(fd):
        os.lseek(fd, 0, os.SEEK_SET)
        # The open descriptor keeps names out of FFmpeg. The lists stop a file from opening another one.
        # Without the strict option half a JPEG file passes as a whole picture. TIFF files often fail with it.
        strict = ["-err_detect", "explode"] if os.pread(fd, 2, 0) == b"\xff\xd8" else []
        command = [tool, "-hide_banner", "-v", "error", "-nostdin", "-xerror", *strict, "-threads", "1",
                   "-max_pixels", str(MAX_PIXELS), "-format_whitelist", FFMPEG_FORMATS,
                   "-protocol_whitelist", "fd", "-fd", str(fd), "-i", "fd:", "-map", "0:v:0", "-frames:v", "1",
                   "-vf", f"scale={SIZE}:{SIZE}:force_original_aspect_ratio=decrease:flags=area,format=gray",
                   "-c:v", "pgm", "-f", "image2pipe", "-"]
        try:
            done = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                  stderr=subprocess.DEVNULL, pass_fds=[fd], timeout=120)
        except subprocess.TimeoutExpired:
            raise Undecodable from None
        except OSError:
            raise Unavailable from None
        try:
            kind, width, height, depth, data = done.stdout.split(maxsplit=4) if done.returncode == 0 else ()
            width, height = int(width), int(height)
            # Whitespace can also be a dark pixel, so take the pixels from the end.
            data = done.stdout[-width * height:]
            if (kind, depth) != (b"P5", b"255") or not 0 < max(width, height) <= SIZE or len(data) != width * height:
                raise ValueError
        except ValueError:
            raise Undecodable from None
        return None, None, width, height, data
    return decode


def find_decoders():
    """Return the usable decoders by name, best first."""
    result = {}
    if decode := pillow_decoder():
        result["pillow"] = decode
    if tool := shutil.which(os.getenv("VIDBEE_FFMPEG") or "ffmpeg"):
        result["ffmpeg"] = ffmpeg_decoder(tool)
    return result


class Gray:
    """A gray picture with quick sums over any rectangle."""

    def __init__(self, width, height, data):
        self.width, self.height, self.data = width, height, data
        self.sums = [array("l", bytes((width + 1) * array("l").itemsize))]
        above = self.sums[0]
        for start in range(0, width * height, width):
            row = accumulate(data[start:start + width], initial=0)
            above = array("l", map(int.__add__, row, above))
            self.sums.append(above)

    def contrast(self):
        count = len(self.data)
        mean = sum(self.data) / count
        return math.sqrt(max(0, sum(value * value for value in self.data) / count - mean * mean))

    def grid(self, left, top, step_x, step_y, columns, rows):
        """Return the sum of each cell in a grid. Edges may fall between pixels."""
        spots = []
        for index in range(columns + 1):
            x = min(max(left + index * step_x, 0), self.width)
            whole = min(int(x), self.width - 1)
            spots.append((whole, x - whole))
        lines = []
        for index in range(rows + 1):
            y = min(max(top + index * step_y, 0), self.height)
            whole = min(int(y), self.height - 1)
            part = y - whole
            upper, lower = self.sums[whole], self.sums[whole + 1]
            line = []
            for x, rest in spots:
                a = upper[x] + (upper[x + 1] - upper[x]) * rest
                line.append(a + (lower[x] + (lower[x + 1] - lower[x]) * rest - a) * part)
            lines.append(line)
        result = []
        for upper, lower in zip(lines, lines[1:]):
            result.append([lower[i + 1] - lower[i] - upper[i + 1] + upper[i] for i in range(columns)])
        return result


def describe(gray, x, y, radius):
    """Return 60 bits that compare neighboring cells around a point."""
    step = radius * 1.5
    cells = gray.grid(x - 3 * step, y - 3 * step, step, step, 6, 6)
    bits = 0
    for row in cells:
        for a, b in zip(row, row[1:]):
            bits = bits << 1 | (a > b)
    for row, below in zip(cells, cells[1:]):
        for a, b in zip(row, below):
            bits = bits << 1 | (a > b)
    return bits


def peak(before, middle, after):
    """Return where between three equal steps a curve has its top."""
    bend = before - 2 * middle + after
    return max(-0.5, min(0.5, (before - after) / (2 * bend))) if bend else 0


def find_points(gray):
    """Return spots that are lighter or darker than their surroundings, for several sizes."""
    result = []
    spare = 0
    for radius, quota in reversed(RADII.items()):
        inner, outer = round(radius), round(radius * 2)
        step = max(2, round(radius / 2))
        margin = math.ceil(radius * 4.5)
        columns = range(margin, gray.width - margin + 1, step)
        lines = []
        weight = 1 / (4 * outer * outer - 4 * inner * inner)
        share = 1 / (4 * inner * inner) + weight
        for y in range(margin, gray.height - margin + 1, step):
            a, b = gray.sums[y - inner], gray.sums[y + inner]
            c, d = gray.sums[y - outer], gray.sums[y + outer]
            lines.append([
                (b[x + inner] - b[x - inner] - a[x + inner] + a[x - inner]) * share
                - (d[x + outer] - d[x - outer] - c[x + outer] + c[x - outer]) * weight for x in columns])
        found = []
        for row in range(1, len(lines) - 1):
            upper, line, lower = lines[row - 1:row + 2]
            for column in range(1, len(line) - 1):
                value = line[column]
                if -3 < value < 3:
                    continue
                sign = 1 if value > 0 else -1
                value *= sign
                if (value > sign * line[column - 1] and value >= sign * line[column + 1]
                        and value > sign * upper[column] and value >= sign * lower[column]
                        and value > sign * upper[column - 1] and value > sign * upper[column + 1]
                        and value >= sign * lower[column - 1] and value >= sign * lower[column + 1]):
                    found.append((value, margin + step * (column + peak(line[column - 1], line[column], line[column + 1])),
                                  margin + step * (row + peak(upper[column], line[column], lower[column]))))
        found.sort(reverse=True)
        # Large sizes have few places. Smaller sizes get their unused share.
        take = quota + spare
        spare = max(0, take - len(found))
        result.extend((x, y, radius, describe(gray, x, y, radius)) for _, x, y in found[:take])
    return result


def codes(points):
    """Return the search codes of an image. Two images need only a few in common."""
    mask = (1 << BAND) - 1
    result = set()
    for *_, bits in points:
        for band in range(BANDS):
            # Every band takes bits from the whole surroundings of the point.
            value = 0
            for index in range(band, BAND * BANDS, BANDS):
                value = value << 1 | (bits >> index & 1)
            result.add(band << BAND | value & mask)
    return result


def shrink(gray):
    scale = min(1, SMALL / max(gray.width, gray.height))
    width, height = max(1, round(gray.width * scale)), max(1, round(gray.height * scale))
    step_x, step_y = gray.width / width, gray.height / height
    area = step_x * step_y
    cells = gray.grid(0, 0, step_x, step_y, width, height)
    return width, height, bytes(min(255, max(0, round(value / area))) for row in cells for value in row)


def fit(matches):
    """Return the scale and offset that carry most matched points of one image to the other."""
    best = []
    for x, y, u, v, scale in matches:
        near = [item for item in matches
                if abs(u + (item[0] - x) * scale - item[2]) < 6 + 0.13 * abs(item[0] - x) * scale
                and abs(v + (item[1] - y) * scale - item[3]) < 6 + 0.13 * abs(item[1] - y) * scale]
        if len(near) > len(best):
            best = near
    model = None
    for tolerance in (8, 5, 4):
        if len(best) < 4:
            return None
        count = len(best)
        x, y, u, v = (sum(item[index] for item in best) / count for index in range(4))
        spread = sum((item[0] - x) ** 2 + (item[1] - y) ** 2 for item in best)
        if spread < count * 25:
            return None
        scale = sum((item[0] - x) * (item[2] - u) + (item[1] - y) * (item[3] - v) for item in best) / spread
        if not 0.15 < scale < 7:
            return None
        model = scale, u - scale * x, v - scale * y
        best = [item for item in matches if abs(item[0] * scale + model[1] - item[2]) < tolerance * max(1, scale)
                and abs(item[1] * scale + model[2] - item[3]) < tolerance * max(1, scale)]
    return (*model, len({(round(item[0] / 4), round(item[1] / 4)) for item in best})) if len(best) >= 4 else None


def compare(first, second, area):
    """Compare one rectangle of the first image with its counterpart in the second."""
    (left, top, right, bottom), (left2, top2, right2, bottom2) = area
    cells = []
    for gray, x, y, x2, y2 in ((first, left, top, right, bottom), (second, left2, top2, right2, bottom2)):
        step_x, step_y = (x2 - x) / CELLS, (y2 - y) / CELLS
        size = step_x * step_y
        cells.append([[value / size for value in row] for row in gray.grid(x, y, step_x, step_y, CELLS, CELLS)])
    side = CELLS // BLOCKS
    agree = textured = 0
    marks = []
    values = [[], []]
    for row in range(0, CELLS, side):
        line = ""
        for column in range(0, CELLS, side):
            a, b = ([value for line_ in cells[index][row:row + side] for value in line_[column:column + side]]
                    for index in (0, 1))
            mean_a, mean_b = sum(a) / len(a), sum(b) / len(b)
            spread_a = sum((value - mean_a) ** 2 for value in a)
            spread_b = sum((value - mean_b) ** 2 for value in b)
            both = sum((p - mean_a) * (q - mean_b) for p, q in zip(a, b))
            rough = max(spread_a, spread_b) > len(a) * 9
            if rough:
                same = both > 0.85 * math.sqrt(spread_a * spread_b) and spread_a < 4 * spread_b < 16 * spread_a
            else:
                same = True
            same = same and abs(mean_a - mean_b) < 40
            agree += same
            textured += same and rough
            line += "." if same else "x"
            if same:
                values[0] += a
                values[1] += b
        marks.append(line)
    if not agree:
        return 0, 0, 0.0, marks
    a, b = values
    mean_a, mean_b = sum(a) / len(a), sum(b) / len(b)
    spread = math.sqrt(sum((v - mean_a) ** 2 for v in a) * sum((v - mean_b) ** 2 for v in b))
    correlation = sum((p - mean_a) * (q - mean_b) for p, q in zip(a, b)) / spread if spread else 0.0
    return agree, textured, correlation, marks


def overlap(a, b, model):
    """Return the shared rectangle in both images when the model carries the first to the second."""
    scale, dx, dy = model
    left, top = max(0, -dx / scale), max(0, -dy / scale)
    right, bottom = min(a.width, (b.width - dx) / scale), min(a.height, (b.height - dy) / scale)
    if right - left < 12 or bottom - top < 12:
        return None
    return ((left, top, right, bottom),
            (left * scale + dx, top * scale + dy, right * scale + dx, bottom * scale + dy))


def refine(a, b, area, model):
    """Move and scale a nearly right model in small steps while the pictures fit better."""
    left, top, right, bottom = area[0]
    middle_x, middle_y = (left + right) / 2, (top + bottom) / 2
    # Leave a rim, so that a step does not reach over the edge of the second image.
    left, right = left * 0.88 + middle_x * 0.12, right * 0.88 + middle_x * 0.12
    top, bottom = top * 0.88 + middle_y * 0.12, bottom * 0.88 + middle_y * 0.12
    step_x, step_y = (right - left) / CELLS, (bottom - top) / CELLS
    target = [value for row in a.grid(left, top, step_x, step_y, CELLS, CELLS) for value in row]
    mean = sum(target) / len(target)
    target = [value - mean for value in target]

    def score(scale, x, y):
        cells = [value for row in b.grid(x - (middle_x - left) * scale, y - (middle_y - top) * scale,
                                         step_x * scale, step_y * scale, CELLS, CELLS) for value in row]
        middle = sum(cells) / len(cells)
        spread = sum((value - middle) ** 2 for value in cells)
        return sum(map(float.__mul__, target, cells)) / math.sqrt(spread) if spread > 0 else 0

    # The middle stays in place while the scale changes, so the three steps hardly affect each other.
    place = [model[0], middle_x * model[0] + model[1], middle_y * model[0] + model[2]]
    best = score(*place)
    for size in (2, 1, 0.5, 0.25):
        steps = (place[0] * 0.03 * size, size, size)
        for index, step in enumerate(steps):
            for change in (step, -step):
                while True:
                    trial = list(place)
                    trial[index] += change
                    value = score(*trial)
                    if value <= best:
                        break
                    place, best = trial, value
    scale, x, y = place
    return scale, x - middle_x * scale, y - middle_y * scale


class Image:
    """One cached fingerprint, unpacked for comparisons."""

    def __init__(self, row):
        self.gray = Gray(row["small_width"], row["small_height"], zlib.decompress(row["small"]))
        self.points = list(POINT.iter_unpack(row["points"]))
        self.scale = max(self.gray.width, self.gray.height) / SIZE


def verify(first, second):
    """Return the evidence that two images share a picture, or None."""
    a, b = first.gray, second.gray
    matches = []
    others = [item[3] for item in second.points]
    for x, y, radius, bits in first.points:
        distances = [(bits ^ other).bit_count() for other in others]
        distance = min(distances)
        if distance <= NEAR:
            u, v, radius2, _ = second.points[distances.index(distance)]
            matches.append((x, y, u, v, radius2 / radius))
    areas = [((0, 0, a.width, a.height), (0, 0, b.width, b.height), 0)]
    if model := fit(matches):
        scale, dx, dy, support = model
        # Points use the large picture, comparisons the small one.
        model = scale * second.scale / first.scale, dx * second.scale, dy * second.scale
        if area := overlap(a, b, model):
            # Points close to an edge pull the scale down a little, so a fair model still needs work.
            if support >= 5 and compare(a, b, area)[0] < CLEAN:
                area = overlap(a, b, refine(a, b, area, model)) or area
            areas.append((*area, support))
    best = None
    for one, two, support in areas:
        agree, textured, correlation, marks = compare(first.gray, second.gray, (one, two))
        if best is None or (agree, correlation) > best[0]:
            best = (agree, correlation), one, two, support, textured, marks
    (agree, correlation), one, two, support, textured, marks = best
    total = BLOCKS * BLOCKS
    if agree < total * 0.7 or textured < total * 0.25 or correlation < 0.93:
        return None
    boxes = [[round(box[0] / gray.width, 3), round(box[1] / gray.height, 3),
              round(box[2] / gray.width, 3), round(box[3] / gray.height, 3)]
             for box, gray in ((one, a), (two, b))]
    covered = [(box[2] - box[0]) * (box[3] - box[1]) for box in boxes]
    altered = agree < CLEAN
    if min(covered) >= 0.93:
        kind = "watermark_or_overlay" if altered else "recompression_or_resize"
        contained = None
    elif max(covered) >= 0.93:
        kind, contained = "crop", "first" if covered[0] > covered[1] else "second"
    elif min(covered) >= 0.4:
        kind, contained = "crop", None
    else:
        return None
    return {
        "kind": kind,
        # The image that shows only a part of the other one. It can still be the original of a framed copy.
        "contained": contained,
        "overlay_suspected": altered,
        "matching_points": support,
        "correlation": round(correlation, 4),
        "matching_blocks": round(agree / total, 3),
        "block_map": marks,
        "overlap": {"first": boxes[0], "second": boxes[1]},
    }


def connect(path):
    """Open or create the cache. Never change a database that something else made."""
    try:
        if path.exists() and not path.is_file():
            raise Refused("Cache is not a file")
        if not path.exists():
            os.close(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600))
        if path.stat().st_size:
            db = sqlite3.connect(f"{path.as_uri()}?mode=ro", uri=True, timeout=30)
            try:
                found = (db.execute("PRAGMA application_id").fetchone()[0],
                         db.execute("PRAGMA user_version").fetchone()[0])
            finally:
                db.close()
            if found != (APPLICATION, VERSION):
                raise Refused("Cache was not made by this version. Choose a new file")
            db = sqlite3.connect(path, timeout=30)
        else:
            db = sqlite3.connect(path, timeout=30)
            db.executescript(SCHEMA)
        db.row_factory = sqlite3.Row
        return db
    except (OSError, sqlite3.DatabaseError) as error:
        raise Refused(f"Cache cannot be opened ({type(error).__name__})") from None


class Search:
    def __init__(self, db, guard, decoders, files):
        self.db, self.guard, self.decoders, self.files = db, guard, decoders, files
        self.counts = dict.fromkeys((
            "images", "fingerprinted", "reused", "exact_copies", "uninformative", "pairs_compared",
            "pairs_reused", "limited_searches", "reverified"), 0)
        self.missing = dict.fromkeys(("not_hashed", "changed", "no_decoder"), 0)
        self.errors = dict.fromkeys(("read", "decode"), 0)
        self.saved = time.monotonic()

    def save(self):
        if time.monotonic() - self.saved >= 1:
            self.db.commit()
            self.saved = time.monotonic()

    def fingerprints(self):
        """Fingerprint new content and return the stable files of each cached image."""
        groups = {}
        for item in self.files:
            self.counts["images"] += 1
            if item["sha256"] is None or item["error"] is not None:
                self.missing["not_hashed"] += 1
                continue
            self.guard.check()
            key = self.image(item)
            if key is not None:
                groups.setdefault(key, []).append(item)
            self.save()
        self.db.commit()
        self.counts["exact_copies"] = sum(len(items) - 1 for items in groups.values())
        flat = {row[0] for row in self.db.execute("SELECT id FROM images WHERE NOT informative")}
        self.counts["uninformative"] = sum(len(items) for key, items in groups.items() if key in flat)
        return {key: items for key, items in groups.items() if key not in flat}

    def image(self, item):
        """Return the cache ID of one unchanged file, or None after counting why there is none."""
        folder = fd = None
        try:
            parts = item["relative_path"].split("/")
            folder = inventory.open_folder(self.guard.fd, parts[:-1])
            info = os.stat(parts[-1], dir_fd=folder, follow_symlinks=False)
            # exFAT can assign a fresh inode number when an entry leaves the
            # filesystem cache. Verify the exact bytes before using even a cached
            # fingerprint. Never weaken the checks while a decoder is running.
            recheck = str(info.st_ino) != item["ino"]
            if recheck:
                item = {**item, "ino": str(info.st_ino)}
            if not self.stable(info, item):
                return None
            row = self.db.execute("SELECT id FROM images WHERE sha256=?", (item["sha256"],)).fetchone()
            if row and not recheck:
                self.counts["reused"] += 1
                return row["id"]
            fd = inventory.open_media(parts[-1], folder)
            if inventory.mount_id(fd) != self.guard.id:
                self.missing["changed"] += 1
                return None
            if not self.stable(os.fstat(fd), item):
                return None
            if recheck:
                checksum = hashlib.sha256()
                while block := os.read(fd, inventory.CHUNK):
                    checksum.update(block)
                    self.guard.check()
                if checksum.hexdigest() != item["sha256"]:
                    self.missing["changed"] += 1
                    return None
                if not self.stable(os.fstat(fd), item) or not self.stable(
                        os.stat(parts[-1], dir_fd=folder, follow_symlinks=False), item):
                    return None
                self.counts["reverified"] += 1
                if row:
                    self.counts["reused"] += 1
                    return row["id"]
                os.lseek(fd, 0, os.SEEK_SET)
            problem = picture = None
            try:
                picture = self.decode(fd, os.path.splitext(parts[-1])[1].lower())
            except (Undecodable, Unavailable) as error:
                problem = error
                # A drive that went away looks like a damaged file to a decoder.
                self.guard.check(force=True)
            if not self.stable(os.fstat(fd), item):
                return None
        except (FileNotFoundError, NotADirectoryError):
            self.guard.check(force=True)
            self.missing["changed"] += 1
            return None
        except OSError as error:
            if error.errno in inventory.LOST:
                raise Disconnected("The media device stopped responding") from None
            self.guard.check(force=True)
            self.errors["read"] += 1
            return None
        finally:
            for value in (fd, folder):
                if value is not None:
                    os.close(value)
        # Failures are not cached, so another decoder can help later.
        if isinstance(problem, Unavailable):
            self.missing["no_decoder"] += 1
            return None
        if problem:
            self.errors["decode"] += 1
            return None
        width, height, *shape = picture
        gray = Gray(*shape)
        points = find_points(gray) if gray.contrast() >= MIN_CONTRAST else []
        small = shrink(gray)
        self.counts["fingerprinted"] += 1
        return self.db.execute(
            "INSERT INTO images(sha256,informative,width,height,small_width,small_height,small,points) "
            "VALUES(?,?,?,?,?,?,?,?)",
            (item["sha256"], len(points) >= MIN_POINTS, width or item["width"], height or item["height"],
             small[0], small[1], zlib.compress(small[2]), b"".join(POINT.pack(*point) for point in points))).lastrowid

    def stable(self, info, item):
        """The checksum in the inventory only speaks for the exact file it was read from."""
        expected = (item["size"], item["mtime_ns"], item["ctime_ns"], item["dev"], item["ino"])
        if stat.S_ISREG(info.st_mode) and inventory.stamp(info) == expected:
            return True
        self.missing["changed"] += 1
        return False

    def decode(self, fd, suffix):
        failure = Unavailable()
        for name, decode in self.decoders.items():
            if name == "ffmpeg" and suffix in TILED:
                continue
            try:
                return decode(fd)
            except Unavailable:
                pass
            except Undecodable as error:
                failure = error
        raise failure

    def index(self, keys):
        """Rebuild the search codes for the files of this run only."""
        with self.db:
            self.db.execute("DROP INDEX IF EXISTS codes_code")
            self.db.execute("DELETE FROM codes")
            for key in keys:
                self.guard.check()
                self.db.executemany("INSERT INTO codes VALUES(?,?)",
                                    [(code, key) for code in codes(POINT.iter_unpack(self.row(key)["points"]))])
            self.db.execute("CREATE INDEX codes_code ON codes(code,image)")

    def row(self, key):
        return self.db.execute("SELECT * FROM images WHERE id=?", (key,)).fetchone()

    def neighbors(self, key, row):
        """Return the earlier images that share the most unusual codes with this one."""
        scores, shared = defaultdict(float), defaultdict(int)
        limited = False
        for code in codes(POINT.iter_unpack(row["points"])):
            found = self.db.execute("SELECT image FROM codes WHERE code=? AND image<? ORDER BY image DESC LIMIT ?",
                                    (code, key, BUCKET + 1)).fetchall()
            limited |= len(found) > BUCKET
            for item in found[:BUCKET]:
                scores[item[0]] += 1 / len(found)
                shared[item[0]] += 1
        ranked = sorted((other for other in scores if shared[other] > 1), key=lambda other: (-scores[other], other))
        limited |= len(ranked) > NEIGHBORS
        self.counts["limited_searches"] += limited
        return ranked[:NEIGHBORS]

    def pairs(self, keys):
        """Yield (first, second, evidence) for each likely pair."""
        image = lru_cache(maxsize=64)(lambda key: Image(self.row(key)))
        for key in keys:
            self.guard.check()
            row = self.row(key)
            for other in self.neighbors(key, row):
                known = self.db.execute("SELECT evidence FROM pairs WHERE first=? AND second=?", (other, key)).fetchone()
                if known:
                    self.counts["pairs_reused"] += 1
                    evidence = json.loads(known["evidence"])
                else:
                    evidence = verify(image(other), image(key))
                    self.db.execute("INSERT INTO pairs VALUES(?,?,?)", (other, key, json.dumps(evidence)))
                    self.counts["pairs_compared"] += 1
                    self.save()
                if evidence:
                    yield other, key, evidence
        self.db.commit()

    def run(self):
        try:
            groups = self.fingerprints()
            keys = sorted(groups)
            self.index(keys)
            candidates = []
            for first, second, evidence in self.pairs(keys):
                sides = {}
                for name, key in (("first", first), ("second", second)):
                    row = self.row(key)
                    sides[name] = {
                        "sha256": row["sha256"], "width": row["width"], "height": row["height"],
                        "size": groups[key][0]["size"],
                        "relative_paths": [item["relative_path"] for item in groups[key]]}
                candidates.append({**sides, "status": "needs_review", "evidence": evidence})
            self.guard.check(force=True)
        finally:
            # Finished fingerprints and comparisons are valid even when the run stops here.
            self.db.commit()
        candidates.sort(key=lambda item: (item["first"]["relative_paths"], item["second"]["relative_paths"]))
        state = "partial" if any(self.missing.values()) or any(self.errors.values()) else "complete"
        return {"state": state, "decoders": list(self.decoders), "counts": {**self.counts, "candidates": len(candidates)},
                "unavailable": self.missing, "errors": self.errors, "candidates": candidates}


def find(database, root, cache, *, decoders=None):
    """Compare the inventoried images of one root and return candidates for review.

    Raises Refused before any work, or Disconnected when the mount goes away. Finished work stays in
    the cache, so a later call continues after a stop. KeyboardInterrupt passes through.
    """
    root = inventory.plain_path(root, "Root")
    # Even a read-only connection can put a file next to the database, so look before it opens.
    for path in (database, cache):
        if Path(os.path.abspath(path)).resolve().is_relative_to(root):
            raise Refused("Database and cache must be outside the media")
    with inventory.Inventory(database) as items:
        record = next((item for item in items.roots() if item["path"] == str(root)), None)
        if record is None:
            raise Refused("Root is not in the inventory. Scan it first")
        held = items.db.execute("SELECT fs_path,dev,ino FROM roots WHERE id=?", (record["id"],)).fetchone()
        guard = inventory.Guard(root, record["mount"], record["device_id"])
        try:
            if guard.fs_path != held["fs_path"] or (
                    guard.device_id is None and (guard.dev, guard.ino) != (held["dev"], held["ino"])):
                raise Refused("Root is a different folder than the one in the inventory")
            inventory.outside_media(database, guard)
            path = inventory.outside_media(cache, guard)
            files = [item for item in items.files(root_id=record["id"]) if item["kind"] == "image"]
            with inventory.scanner_lock(path):
                db = connect(path)
                try:
                    result = Search(db, guard, find_decoders() if decoders is None else decoders, files).run()
                finally:
                    db.close()
        finally:
            guard.close()
    return {"version": VERSION, "root": str(root),
            "inventory_scan": {"id": record["last_scan"]["id"], "state": record["last_scan"]["state"]}, **result}


def main(arguments=None):
    parser = argparse.ArgumentParser(description="Suggest possible image derivatives for review")
    parser.add_argument("--database", required=True, help="inventory file made by inventory.py")
    parser.add_argument("--root", required=True, help="a media folder in that inventory")
    parser.add_argument("--cache", required=True, help="cache file outside the media mount")
    options = parser.parse_args(arguments)

    def stop(*_):
        raise KeyboardInterrupt

    previous = signal.signal(signal.SIGTERM, stop)
    try:
        result = find(options.database, options.root, options.cache)
        code = 0 if result["state"] == "complete" else 1
    except Refused as error:
        code, result = 2, {"error": str(error)}
    except Disconnected as error:
        code, result = 3, {"error": str(error)}
    except KeyboardInterrupt:
        code, result = 130, {"error": "Search interrupted. Run it again to continue"}
    finally:
        signal.signal(signal.SIGTERM, previous)
    print(json.dumps(result, indent=2))
    return code


if __name__ == "__main__":
    sys.exit(main())
