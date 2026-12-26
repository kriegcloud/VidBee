"""Exercise the packaged detector and recognizer on a stationary camera."""
import pathlib
import sys
import tempfile

package = pathlib.Path(sys.argv[1]).resolve()
sys.path.insert(0, str(package))
import worker

cv = worker.load_cv2()
faces = worker.Faces(cv, package / 'models')
photo = cv.imread(str(pathlib.Path(__file__).with_name('drawn.png')))
reference, = faces.records(photo, 0, worker.PHOTO_SIDES[False])
visits = [(1, 5), (15.5, 16.5), (26, 30)]
background = cv.resize(photo, (1280, 720))
background[:] = 128
guest = background.copy()
guest[200:520, 480:800] = photo
distance = cv.compareHist(worker.appearance(cv, background), worker.appearance(cv, guest),
                          cv.HISTCMP_BHATTACHARYYA)
assert distance < worker.CUT_DISTANCE
with tempfile.TemporaryDirectory() as directory:
    clip = pathlib.Path(directory) / 'fixed.avi'
    writer = cv.VideoWriter(str(clip), cv.VideoWriter_fourcc(*'MJPG'), 8, (1280, 720))
    assert writer.isOpened()
    for index in range(32 * 8):
        visible = any(a <= index / 8 < b for a, b in visits)
        writer.write(guest if visible else background)
    writer.release()
    for deep in (False, True):
        hits, misses, negatives, false = set(), [], 0, 0
        for timestamp, frame in worker.sample_video(cv, clip, deep):
            matches = [record for record in faces.records(frame, timestamp, worker.VIDEO_SIDES[deep])
                       if sum(a*b for a, b in zip(record['embedding'], reference['embedding'])) >= 0.60]
            visit = next((v for v in visits if v[0] <= timestamp < v[1]), None)
            if visit and matches:
                hits.add(visit)
            if not visit:
                negatives += 1
                false += bool(matches)
        misses = sorted(set(visits) - hits)
        print(f'deep={deep} missed {misses} of {len(visits)}, false {false}/{negatives}')
        assert not false and misses == ([] if deep else [visits[1]])
