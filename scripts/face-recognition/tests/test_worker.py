"""Offline tests for the face worker, run as a real process on generated media.

    uv run --no-project --with opencv-python-headless --with onnx \
        python -B -m unittest discover -s scripts/face-recognition/tests

The two models are tiny ONNX stand-ins with the real models' input and output layout.
The detector reports one face per pure red 32-pixel cell, so expected results are
exact. They prove the worker's plumbing, not the accuracy of YuNet or SFace.
"""
import base64
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

try:
    import cv2
    import numpy as np
    import onnx
    from onnx import TensorProto, helper, numpy_helper
except ImportError as error:
    raise unittest.SkipTest(f'needs opencv-python-headless and onnx: {error}')

WORKER = Path(__file__).resolve().parents[1] / 'worker.py'
sys.path.insert(0, str(WORKER.parent))
import worker

RED, GREY, BLUE = (0, 0, 255), (90, 90, 90), (200, 40, 0)


def save_model(path, nodes, constants, size, outputs):
    graph = helper.make_graph(
        nodes, path.stem, [helper.make_tensor_value_info('input', TensorProto.FLOAT, size)],
        [helper.make_tensor_value_info(name, TensorProto.FLOAT, shape) for name, shape in outputs],
        [numpy_helper.from_array(value, name) for name, value in constants.items()])
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid('', 13)])
    model.ir_version = 8
    onnx.checker.check_model(model)
    onnx.save(model, path)


def save_detector(path):
    """YuNet's twelve outputs; only the 32-pixel grid can report a face."""
    nodes, constants, outputs = [], {}, []
    # Blue, green, red: 1 for pure red and at most 0 for grey, blue and black.
    colour = np.array([-1, -1, 1], np.float32).reshape(1, 3, 1, 1) / 255
    # Centre of the cell, 32 pixels square, eyes above the nose above the mouth.
    values = {
        'cls': [0], 'obj': [0], 'bbox': [0.5, 0.5, 0, 0],
        'kps': [0.7, 0.35, 0.3, 0.35, 0.5, 0.5, 0.65, 0.7, 0.35, 0.7]}
    for stride in (8, 16, 32):
        for kind, offsets in values.items():
            name, size = f'{kind}_{stride}', len(offsets)
            confidence = kind in ('cls', 'obj')
            weight = np.repeat(colour, size, 0) * (confidence and stride == 32)
            constants[f'{name}_w'] = weight.astype(np.float32)
            constants[f'{name}_b'] = np.array(offsets, np.float32)
            constants[f'{name}_s'] = np.array([1, -1, size], np.int64)
            nodes += [
                helper.make_node('AveragePool', ['input'], [f'{name}_p'],
                                 kernel_shape=[stride] * 2, strides=[stride] * 2),
                helper.make_node('Conv', [f'{name}_p', f'{name}_w', f'{name}_b'], [f'{name}_c'], kernel_shape=[1, 1]),
                helper.make_node('Transpose', [f'{name}_c'], [f'{name}_t'], perm=[0, 2, 3, 1]),
                helper.make_node('Reshape', [f'{name}_t', f'{name}_s'], [name])]
            outputs.append((name, [1, (640 // stride) ** 2, size]))
    save_model(path, nodes, constants, [1, 3, 640, 640], outputs)


def save_recognizer(path):
    """An aligned 112-pixel face in, 128 numbers out."""
    weight = np.random.default_rng(1).normal(size=(128, 3, 112, 112)).astype(np.float32)
    save_model(path, [
        helper.make_node('Conv', ['input', 'w'], ['c'], kernel_shape=[112, 112]),
        helper.make_node('Flatten', ['c'], ['fc1'])],
        {'w': weight}, [1, 3, 112, 112], [('fc1', [1, 128])])


def scene(colour=GREY, face=None, width=320, height=192):
    frame = np.full((height, width, 3), colour, np.uint8)
    if face:
        x, y = face
        frame[y:y + 32, x:x + 32] = RED
    return frame


class WorkerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temporary = tempfile.TemporaryDirectory(prefix='face-worker-test-')
        cls.addClassCleanup(temporary.cleanup)
        cls.root = Path(temporary.name)
        cls.models = cls.root / 'models'
        cls.models.mkdir()
        save_detector(cls.models / worker.DETECTOR)
        save_recognizer(cls.models / worker.RECOGNIZER)

    def run_worker(self, path, kind, *extra, models=None):
        return subprocess.run(
            [sys.executable, '-B', WORKER, '--models', models or self.models,
             '--input', path, '--kind', kind, *extra],
            capture_output=True, text=True, timeout=100)

    def records(self, path, kind, *extra):
        result = self.run_worker(path, kind, *extra)
        self.assertEqual(result.returncode, 0, result.stderr)
        return [json.loads(line) for line in result.stdout.splitlines()]

    def assert_fails(self, path, kind, message, **options):
        result = self.run_worker(path, kind, **options)
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn(message, result.stderr)
        self.assertNotIn('Traceback', result.stderr)
        return result

    def photo(self, name, image):
        path = self.root / name
        self.assertTrue(cv2.imwrite(str(path), image))
        return path

    def video(self, name, frames, rate=10, size=(320, 192)):
        path = self.root / name
        codec = 'MJPG' if path.suffix == '.avi' else 'mp4v'
        writer = cv2.VideoWriter(str(path), cv2.VideoWriter.fourcc(*codec), rate, size)
        self.assertTrue(writer.isOpened())
        for frame in frames:
            writer.write(frame)
        writer.release()
        return path

    def test_photo_record(self):
        [record] = self.records(self.photo('one photo é.png', scene(face=(64, 96))), 'image')
        self.assertEqual(set(record), {'seconds', 'box', 'score', 'embedding', 'crop'})
        self.assertEqual(record['seconds'], 0)
        for actual, expected in zip(record['box'], [0.2, 0.5, 0.1, 1 / 6], strict=True):
            self.assertAlmostEqual(actual, expected, places=4)
        self.assertGreater(record['score'], 0.99)
        self.assertLessEqual(record['score'], 1)
        self.assertEqual(len(record['embedding']), 128)
        self.assertAlmostEqual(math.hypot(*record['embedding']), 1, places=5)
        data = base64.b64decode(record['crop'], validate=True)
        crop = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
        self.assertEqual(crop.shape, (48, 48, 3))
        self.assertGreater(crop[24, 24, 2], 240)

    def test_large_photo_merges_sizes_and_limits_crops(self):
        # At 640 pixels this face fills one cell; at 1280 it fills four half-size ones.
        image = scene(width=6400, height=3200)
        image[640:960, 640:960] = RED
        records = self.records(self.photo('large.png', image), 'image', '--deep')
        self.assertTrue(records)
        for record in records:
            x, y, width, height = record['box']
            self.assertTrue(0 <= x and x + width <= 1.000001 and 0 <= y and y + height <= 1.000001)
            crop = cv2.imdecode(
                np.frombuffer(base64.b64decode(record['crop']), np.uint8), cv2.IMREAD_COLOR)
            self.assertLessEqual(max(crop.shape[:2]), 160)

    def test_several_faces_none_and_small_photos(self):
        image = scene(face=(0, 0))
        image[160:192, 288:320] = RED
        self.assertEqual(len(self.records(self.photo('two.png', image), 'image')), 2)
        self.assertEqual(self.records(self.photo('none.jpg', scene()), 'image'), [])
        self.assertEqual(self.records(self.photo('dot.png', scene(width=1, height=1)), 'image'), [])

    def test_video_samples_long_shots_and_cuts(self):
        frames = [scene(face=(32, 32))] * 153 + [scene(BLUE, (256, 128))] * 147
        for name in ('shots.mp4', 'shots.avi'):
            path = self.video(name, frames)
            normal = [record['seconds'] for record in self.records(path, 'video')]
            self.assertEqual(normal[0], 0)
            self.assertLessEqual(max(b - a for a, b in zip(normal, normal[1:])), 3.3)
            self.assertTrue(any(15.3 <= second <= 15.6 for second in normal), normal)
            deep = [record['seconds'] for record in self.records(path, 'video', '--deep')]
            self.assertGreater(len(deep), 2 * len(normal))
            self.assertEqual(deep, sorted(set(deep)))

    def test_long_video_is_covered_in_bounded_memory(self):
        # One hour at two frames a second; a face only in the last minute.
        plain, face = scene(), scene(face=(64, 64))
        path = self.video('hour.mp4', (plain if i < 7080 else face for i in range(7200)), rate=2)
        probe = '''import resource, runpy, sys
sys.argv = sys.argv[1:]
try: runpy.run_path(sys.argv[0], run_name='__main__')
finally: print('PEAK', resource.getrusage(resource.RUSAGE_SELF).ru_maxrss, file=sys.stderr)
'''
        if sys.platform != 'linux':
            self.assertTrue(self.records(path, 'video'))
            return
        result = subprocess.run(
            [sys.executable, '-B', '-c', probe, WORKER, '--models', self.models,
             '--input', path, '--kind', 'video'], capture_output=True, text=True, timeout=100)
        self.assertEqual(result.returncode, 0, result.stderr)
        seconds = [json.loads(line)['seconds'] for line in result.stdout.splitlines()]
        self.assertTrue(19 <= len(seconds) <= 22, seconds)
        self.assertGreaterEqual(seconds[0], 3540)
        self.assertGreaterEqual(seconds[-1], 3595)
        self.assertLess(int(result.stderr.split('PEAK ')[1].split()[0]), 700 * 1024)

    def test_bad_input_fails_without_records(self):
        noise = np.random.default_rng(2).integers(0, 255, (400, 400, 3), np.uint8)
        for suffix in ('jpg', 'png'):
            whole = self.photo(f'whole.{suffix}', noise)
            cut = self.root / f'cut.{suffix}'
            cut.write_bytes(whole.read_bytes()[:whole.stat().st_size // 2])
            self.assertEqual(self.assert_fails(cut, 'image', 'photo').stdout, '')
        junk = self.root / 'junk.bin'
        junk.write_bytes(b'not media' * 100)
        empty = self.root / 'empty'
        empty.touch()
        for path in (junk, empty):
            self.assertEqual(self.assert_fails(path, 'image', 'decode').stdout, '')
            self.assertEqual(self.assert_fails(path, 'video', 'video').stdout, '')
        self.assert_fails(self.root / 'absent.jpg', 'image', 'not a local file')
        self.assert_fails('https://example.invalid/a.mp4', 'video', 'not a local file')

    def test_cut_off_video_fails(self):
        for suffix in ('avi', 'mkv'):
            whole = self.video(f'whole.{suffix}', [scene(face=(32, 32))] * 300)
            self.assertTrue(self.records(whole, 'video'))
            cut = self.root / f'cut.{suffix}'
            cut.write_bytes(whole.read_bytes()[:whole.stat().st_size // 2])
            self.assert_fails(cut, 'video', 'video')

    def test_bad_models_fail(self):
        photo = self.photo('models.png', scene())
        broken = self.root / 'broken'
        broken.mkdir()
        self.assert_fails(photo, 'image', worker.DETECTOR, models=broken)
        for name in (worker.DETECTOR, worker.RECOGNIZER):
            (broken / name).write_bytes(b'broken')
        self.assert_fails(photo, 'image', f'worker: Model could not be loaded: {worker.DETECTOR}', models=broken)
        # A model that loads but cannot be used says nothing about the photo either.
        save_recognizer(broken / worker.DETECTOR)
        self.assert_fails(photo, 'image', 'worker: The recognition model failed', models=broken)

    def test_recognizer_loads_with_the_first_face(self):
        models = self.root / 'half'
        models.mkdir()
        save_detector(models / worker.DETECTOR)
        none, face = self.photo('no.png', scene()), self.photo('yes.png', scene(face=(64, 96)))
        self.assert_fails(none, 'image', worker.RECOGNIZER, models=models)
        (models / worker.RECOGNIZER).write_bytes(b'broken')
        result = self.run_worker(none, 'image', models=models)
        self.assertEqual((result.returncode, result.stdout), (0, ''), result.stderr)
        self.assert_fails(face, 'image', f'worker: Model could not be loaded: {worker.RECOGNIZER}', models=models)

    @unittest.skipUnless(sys.platform == 'linux', 'counts threads in /proc')
    def test_libraries_start_no_threads(self):
        probe = 'import os, worker; worker.load_cv2(); print(len(os.listdir("/proc/self/task")))'
        env = {key: value for key, value in os.environ.items() if not key.endswith('_NUM_THREADS')}
        result = subprocess.run([sys.executable, '-B', '-c', probe], cwd=WORKER.parent, env=env,
                                capture_output=True, text=True, timeout=100)
        self.assertEqual(result.stdout.strip(), '1', result.stderr)

    def test_bad_arguments_fail(self):
        result = self.run_worker('x', 'audio')
        self.assertEqual((result.returncode, result.stdout), (2, ''))


if __name__ == '__main__':
    unittest.main()
