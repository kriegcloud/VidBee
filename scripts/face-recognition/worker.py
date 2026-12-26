#!/usr/bin/env python3
"""Find faces in one local photo or video, on the CPU and without network access.

    python3 worker.py --models DIR --input PATH --kind image|video [--deep]

DIR holds the two OpenCV Zoo models named below. Python needs numpy and OpenCV
(opencv-python-headless). Nothing is downloaded or written to disk.

Stdout is NDJSON with one record per face in each analysed frame:

    {"seconds": 1.5, "box": [x, y, w, h], "score": 0.93, "embedding": [...], "crop": "..."}

The box is a fraction of the displayed frame, the embedding is a 128-number unit
vector (compare two with a dot product) and the crop is a base64 JPEG. The same
person appears once per analysed frame; grouping is the caller's job. Records are
streamed, so discard them if the exit status is not 0. Diagnostics use stderr.
"""
import argparse
import base64
import json
import math
import os
from pathlib import Path
import sys

DETECTOR = 'face_detection_yunet_2023mar.onnx'
RECOGNIZER = 'face_recognition_sface_2021dec.onnx'

THREADS = 2
MAX_FILE_BYTES = 256 * 1024 * 1024
MAX_PHOTO_PIXELS = 200_000_000
MAX_FRAME_PIXELS = 64_000_000

SCORE = 0.8
OVERLAP = 0.3
CROP_SIDE = 160
CROP_MARGIN = 0.25

# YuNet finds faces of roughly 10 to 300 pixels, so one photo is searched at several
# sizes: small ones for close-ups, large ones for faces in the background.
PHOTO_SIDES = {False: (640, 1280), True: (640, 1280, 1920)}
VIDEO_SIDES = {False: (640,), True: (640, 1280)}

# Seconds between frames that are compared for a cut, the longest wait inside one
# shot, and the shortest wait between two analysed frames.
SAMPLING = {False: (0.25, 3.0, 0.5), True: (0.125, 0.75, 0.25)}
CUT_DISTANCE = 0.4


class WorkerError(Exception):
    """A problem that ends the run with a readable message."""


def load_cv2():
    # OpenCV reads these once, on import. Playlists may only refer to local files.
    os.environ['OPENCV_IO_MAX_IMAGE_PIXELS'] = str(MAX_PHOTO_PIXELS)
    os.environ['OPENCV_FFMPEG_CAPTURE_OPTIONS'] = 'protocol_whitelist;file'
    # NumPy and OpenCV would each start one BLAS thread per processor, and need none.
    os.environ['OPENBLAS_NUM_THREADS'] = os.environ['OMP_NUM_THREADS'] = '1'
    try:
        import cv2
    except (ImportError, OSError) as error:
        raise WorkerError(f'OpenCV for Python is not available: {error}') from error
    cv2.setNumThreads(THREADS)
    cv2.ocl.setUseOpenCL(False)
    return cv2


def lower_priority():
    if sys.platform == 'win32':
        import ctypes
        kernel = ctypes.windll.kernel32
        kernel.GetCurrentProcess.restype = ctypes.c_void_p
        kernel.SetPriorityClass.argtypes = [ctypes.c_void_p, ctypes.c_uint32]
        kernel.SetPriorityClass(kernel.GetCurrentProcess(), 0x4000)  # BELOW_NORMAL
    else:
        os.nice(10)


def fit(cv2, image, side):
    """Shrink an image so its longest side fits; never enlarge it."""
    height, width = image.shape[:2]
    scale = side / max(height, width)
    if scale >= 1:
        return image
    size = (max(1, round(width * scale)), max(1, round(height * scale)))
    return cv2.resize(image, size, interpolation=cv2.INTER_AREA)


def cut_out(image, x, y, width, height, margin):
    """Return the part of the image around a box, and where that part starts."""
    left = max(0, math.floor(x - width * margin))
    top = max(0, math.floor(y - height * margin))
    right = min(image.shape[1], math.ceil(x + width * (1 + margin)))
    bottom = min(image.shape[0], math.ceil(y + height * (1 + margin)))
    return image[top:bottom, left:right], left, top


class Faces:
    """The detector and recognizer, applied to one frame at a time."""

    def __init__(self, cv2, models):
        self.cv2 = cv2
        self.models = models
        for name in (DETECTOR, RECOGNIZER):
            if not (models / name).is_file():
                raise WorkerError(f'Model file is missing: {name}')
        self.detector = self.load(
            cv2.FaceDetectorYN, DETECTOR, (640, 640), SCORE, OVERLAP, 5000)
        self.recognizer = None

    def load(self, kind, name, *settings):
        """Open a model. Its problems belong to the engine, never to the photo or video."""
        try:
            return kind.create(str(self.models / name), '', *settings)
        except (self.cv2.error, OSError, MemoryError) as error:
            raise WorkerError(f'Model could not be loaded: {name}: {error}') from error

    def detect(self, image, sides):
        """Return detector rows in the pixels of the original image, best first."""
        height, width = image.shape[:2]
        rows, searched = [], set()
        for side in sides:
            view = fit(self.cv2, image, side)
            size = (view.shape[1], view.shape[0])
            if size in searched:
                continue
            searched.add(size)
            self.detector.setInputSize(size)
            _, found = self.detector.detect(view)
            for row in () if found is None else found:
                row = row.astype('float64')
                row[0:14:2] *= width / size[0]
                row[1:14:2] *= height / size[1]
                rows.append(row)
        if len(searched) > 1 and rows:
            kept = self.cv2.dnn.NMSBoxes(
                [row[:4].tolist() for row in rows], [float(row[14]) for row in rows],
                SCORE, OVERLAP)
            rows = [rows[int(index)] for index in kept]
        return sorted(rows, key=lambda row: -row[14])

    def embed(self, image, row):
        # Alignment samples single pixels, so shrink large faces properly beforehand.
        face, left, top = cut_out(image, *row[:4], 0.5)
        small = fit(self.cv2, face, 448)
        row = row.copy()
        row[4:14:2] = (row[4:14:2] - left) * small.shape[1] / face.shape[1]
        row[5:14:2] = (row[5:14:2] - top) * small.shape[0] / face.shape[0]
        # Most files show no face, so load these 100 MB only for the first one.
        if self.recognizer is None:
            self.recognizer = self.load(self.cv2.FaceRecognizerSF, RECOGNIZER)
        aligned = self.recognizer.alignCrop(small, row.astype('float32'))
        vector = self.recognizer.feature(aligned).flatten().astype('float64')
        length = math.sqrt(float(vector @ vector))
        if vector.size != 128 or not math.isfinite(length) or length == 0:
            raise WorkerError('The recognition model returned an unusable embedding')
        return [round(float(value), 7) for value in vector / length]

    def crop(self, image, row):
        face, _, _ = cut_out(image, *row[:4], CROP_MARGIN)
        encoded, data = self.cv2.imencode(
            '.jpg', fit(self.cv2, face, CROP_SIDE), [self.cv2.IMWRITE_JPEG_QUALITY, 85])
        if not encoded:
            raise WorkerError('Could not encode a face crop')
        return base64.b64encode(data.tobytes()).decode('ascii')

    def records(self, image, seconds, sides):
        height, width = image.shape[:2]
        for row in self.detect(image, sides):
            left, right = (min(max(value, 0), width) for value in (row[0], row[0] + row[2]))
            top, bottom = (min(max(value, 0), height) for value in (row[1], row[1] + row[3]))
            if right - left < 1 or bottom - top < 1:
                continue
            x, y = round(left / width, 6), round(top / height, 6)
            yield {
                'seconds': round(seconds, 3),
                'box': [x, y, round(min((right - left) / width, 1 - x), 6),
                        round(min((bottom - top) / height, 1 - y), 6)],
                'score': round(min(float(row[14]), 1.0), 6),
                'embedding': self.embed(image, row),
                'crop': self.crop(image, row),
            }


def read_photo(cv2, path):
    import numpy
    if path.stat().st_size > MAX_FILE_BYTES:
        raise WorkerError('The photo file is too large')
    # Reading the bytes here also supports non-ASCII paths on Windows.
    data = path.read_bytes()
    # OpenCV fills the missing part of a cut-off JPEG with grey and reports success.
    if data.startswith(b'\xff\xd8') and data.rfind(b'\xff\xd9') < data.rfind(b'\xff\xda'):
        raise WorkerError('The photo is incomplete')
    image = cv2.imdecode(numpy.frombuffer(data, numpy.uint8), cv2.IMREAD_COLOR) if data else None
    if image is None:
        raise WorkerError('Could not decode the photo')
    return image


def appearance(cv2, frame):
    """Summarise the colours of a frame, to notice when the shot changes."""
    small = cv2.resize(frame, (64, 64), interpolation=cv2.INTER_AREA)
    histogram = cv2.calcHist([small], [0, 1, 2], None, [6, 6, 6], [0, 256] * 3)
    return cv2.normalize(histogram, None, 1, 0, cv2.NORM_L1)


def matroska_complete(path):
    """Tell whether a Matroska or WebM file has all its bytes; None for other files."""
    with path.open('rb') as file:
        def number():
            first = file.read(1)
            if not first or not first[0]:
                return None
            extra = 8 - first[0].bit_length()
            value = int.from_bytes(bytes([first[0] & (0x7f >> extra)]) + file.read(extra), 'big')
            # All ones means that the writer did not know the size, as in live streams.
            return None if value == (1 << 7 * (extra + 1)) - 1 else value

        if file.read(4) != b'\x1a\x45\xdf\xa3':
            return None
        file.seek(number() or 0, os.SEEK_CUR)
        if file.read(4) != b'\x18\x53\x80\x67':
            return True
        size = number()
        return size is None or file.tell() + size <= path.stat().st_size


def sample_video(cv2, path, deep):
    """Yield (seconds, frame) at the start, after cuts and regularly in long shots.

    Only the current frame is held. Frames in between are decoded but not converted.
    """
    complete = matroska_complete(path)
    if complete is False:
        raise WorkerError('The video is incomplete')
    capture = cv2.VideoCapture(str(path), cv2.CAP_FFMPEG, [
        cv2.CAP_PROP_N_THREADS, THREADS,
        cv2.CAP_PROP_HW_ACCELERATION, cv2.VIDEO_ACCELERATION_NONE])
    try:
        if not capture.isOpened():
            raise WorkerError('Could not open the video')
        if capture.get(cv2.CAP_PROP_FRAME_WIDTH) * capture.get(
                cv2.CAP_PROP_FRAME_HEIGHT) > MAX_FRAME_PIXELS:
            raise WorkerError('The video frames are too large')
        rate = capture.get(cv2.CAP_PROP_FPS)
        rate = rate if math.isfinite(rate) and rate > 0 else 25.0
        expected = max(0.0, capture.get(cv2.CAP_PROP_FRAME_COUNT))
        duration = expected / rate

        probe_gap, longest, shortest = SAMPLING[deep]
        if duration:  # Look at a short clip more than once.
            longest = min(longest, max(shortest, duration / 8))
        count, seconds = 0, 0.0
        probed = sampled = -math.inf
        previous, cut = None, False
        while capture.grab():
            stamp = capture.get(cv2.CAP_PROP_POS_MSEC) / 1000
            # Some files carry no usable timestamps; count frames instead.
            if count and not stamp > seconds:
                stamp = seconds + 1 / rate
            seconds = max(seconds, stamp)
            count += 1
            if seconds - probed < probe_gap - 0.001:
                continue
            read, frame = capture.retrieve()
            if not read or frame is None:
                raise WorkerError(f'Could not decode the video at {seconds:.3f} seconds')
            probed = seconds
            current = appearance(cv2, frame)
            if previous is not None and cv2.compareHist(
                    previous, current, cv2.HISTCMP_BHATTACHARYYA) > CUT_DISTANCE:
                cut = True
            previous = current
            waited = seconds - sampled + 0.001
            if waited >= longest or (cut and waited >= shortest):
                sampled, cut = seconds, False
                yield seconds, frame
        if count == 0:
            raise WorkerError('Could not decode any video frame')
        # OpenCV reports the end of the file and a read error in the same way. Matroska
        # has no frame count to compare: its duration includes audio after the picture.
        if complete is None and count < expected * 0.9 and seconds < duration * 0.9 and duration - seconds > 1:
            raise WorkerError(
                f'The video stopped at {seconds:.1f} of {duration:.1f} seconds')
    finally:
        capture.release()


def analyse(options, write):
    path = options.input.resolve()
    if not path.is_file():
        raise WorkerError('The input is not a local file')
    cv2 = load_cv2()
    try:
        faces = Faces(cv2, options.models.resolve())
        if options.kind == 'image':
            frames, sides = [(0, read_photo(cv2, path))], PHOTO_SIDES
        else:
            frames, sides = sample_video(cv2, path, options.deep), VIDEO_SIDES
        for seconds, frame in frames:
            try:
                records = list(faces.records(frame, seconds, sides[options.deep]))
            except cv2.error as error:
                # The picture was decoded, so nothing says that the file is damaged.
                raise WorkerError(f'The recognition model failed: {error}') from error
            for record in records:
                write(json.dumps(record, separators=(',', ':'), allow_nan=False) + '\n')
    except cv2.error as error:
        raise WorkerError(f'OpenCV failed: {error}') from error


def main(arguments=None):
    parser = argparse.ArgumentParser(description='Find faces in a local photo or video.')
    parser.add_argument('--models', type=Path, required=True, help='directory with both models')
    parser.add_argument('--input', type=Path, required=True, help='local photo or video')
    parser.add_argument('--kind', choices=('image', 'video'), required=True)
    parser.add_argument('--deep', action='store_true', help='look at more frames and sizes')
    options = parser.parse_args(arguments)

    # Native libraries may print to file descriptor 1; keep that away from the records.
    sys.stdout.flush()
    output = os.fdopen(os.dup(1), 'w', encoding='utf-8', newline='\n', buffering=1)
    os.dup2(2, 1)
    try:
        lower_priority()
        analyse(options, output.write)
        output.close()
    except (WorkerError, OSError, MemoryError) as error:
        print(f'face worker: {error or type(error).__name__}', file=sys.stderr)
        # Skip a second flush of a closed pipe during interpreter shutdown.
        sys.stderr.flush()
        os._exit(1)
    return 0


if __name__ == '__main__':
    sys.exit(main())
