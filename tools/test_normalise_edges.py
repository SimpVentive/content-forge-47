"""Offline checks for the face-normalisation fix: the shift limit, the crop margin, the flat-edge check and its gate,
the normalised output on a swaying face, and the cache key. No fal, no ElevenLabs, no face model.

Run: python tools/test_normalise_edges.py
"""
import shutil, sys, tempfile, unittest
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import make_module as mm  # noqa: E402

W, H, FRAMES = 320, 400, 60


def write_video(path, frames):
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"MJPG"), 25, (W, H))
    for f in frames:
        writer.write(f)
    writer.release()


def textured_frame(rng, face_x):
    """Textured background (standard deviation about 40, so it is never flat) and a face-like block at face_x."""
    frame = np.clip(rng.normal(120, 40, (H, W, 3)), 0, 255).astype(np.uint8)
    x = int(face_x)
    frame[150:250, x - 40:x + 40] = (60, 180, 230)
    return frame


def flat_frame():
    frame = np.zeros((H, W, 3), np.uint8)
    frame[:, :] = (150, 40, 40)   # one solid colour, as a blank strip would be
    frame[150:250, 120:200] = (60, 180, 230)
    return frame


class ShiftAndMarginTests(unittest.TestCase):
    def test_the_shift_is_limited_to_a_few_pixels(self):
        self.assertEqual(mm.correction_shift(160, 300), -mm.NORM_MAX_SHIFT_PX)
        self.assertEqual(mm.correction_shift(160, 20), mm.NORM_MAX_SHIFT_PX)
        self.assertAlmostEqual(mm.correction_shift(160, 158), 2.0)

    def test_the_crop_margin_is_larger_than_the_largest_shift(self):
        self.assertGreater(mm.NORM_MARGIN * W, mm.NORM_MAX_SHIFT_PX)
        self.assertGreater(mm.NORM_MARGIN * H, mm.NORM_MAX_SHIFT_PX)


class FlatEdgeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dir = Path(tempfile.mkdtemp(prefix="edges_"))
        rng = np.random.default_rng(7)
        cls.textured = cls.dir / "textured.avi"
        write_video(cls.textured, [textured_frame(rng, 160) for _ in range(FRAMES)])
        cls.flat = cls.dir / "flat.avi"
        write_video(cls.flat, [flat_frame() for _ in range(FRAMES)])

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.dir, ignore_errors=True)

    def test_a_flat_edge_is_counted(self):
        self.assertGreater(mm.flat_edge_share(self.flat), 0.99)

    def test_a_textured_edge_is_not_counted(self):
        self.assertEqual(mm.flat_edge_share(self.textured), 0.0)

    def test_the_gate_refuses_when_normalisation_adds_flat_edges(self):
        # The source has a textured edge; the normalised piece is flat (an uncovered, blank strip).
        with self.assertRaises(SystemExit):
            mm.check_flat_edges(self.flat, self.textured)

    def test_the_gate_passes_when_the_edges_are_not_flat(self):
        share, base = mm.check_flat_edges(self.textured, self.textured)
        self.assertEqual((share, base), (0.0, 0.0))

    def test_flat_source_edges_are_not_refused(self):
        # A plain wall in the source is not a fault: the normalised piece is no flatter than the source.
        share, base = mm.check_flat_edges(self.flat, self.flat)
        self.assertEqual(share, base)


class NormaliseTests(unittest.TestCase):
    """A face that sways far to one side must not leave an uncovered, flat edge after normalisation."""

    @classmethod
    def setUpClass(cls):
        cls.dir = Path(tempfile.mkdtemp(prefix="normalise_edges_"))
        rng = np.random.default_rng(11)
        cls.src = cls.dir / "sway.avi"
        # The face sways from 60 px to 260 px across the frame: far more than the shift limit.
        xs = np.linspace(60, 260, FRAMES)
        write_video(cls.src, [textured_frame(rng, x) for x in xs])
        cls.track = [(float(x), 200.0, 80.0) for x in xs]
        cls.ref = (160.0, 200.0, 80.0)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.dir, ignore_errors=True)

    def test_a_swaying_face_leaves_no_flat_edge(self):
        dst = self.dir / "norm.mp4"
        mm.normalise_piece(self.src, dst, self.track, self.ref, fill=(0.0, 0.0, 0.0))
        self.assertLessEqual(mm.flat_edge_share(dst), mm.NORM_FLAT_MAX_SHARE)

    def test_the_output_has_the_same_size_and_length(self):
        dst = self.dir / "size.mp4"
        mm.normalise_piece(self.src, dst, self.track, self.ref, fill=(0.0, 0.0, 0.0))
        cap = cv2.VideoCapture(str(dst))
        w, h, n = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT)), int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        cap.release()
        self.assertEqual((w, h), (W, H))
        self.assertEqual(n, FRAMES)


class CacheKeyTests(unittest.TestCase):
    REF = (160.0, 200.0, 80.0)

    def test_the_key_changes_with_the_reference(self):
        self.assertNotEqual(mm.normalise_key(self.REF), mm.normalise_key((150.0, 200.0, 80.0)))

    def test_the_key_changes_with_each_setting(self):
        base = mm.normalise_key(self.REF)
        saved = (mm.NORM_MARGIN, mm.NORM_MAX_SHIFT_PX, mm.NORM_SMOOTH_FRAMES)
        try:
            mm.NORM_MARGIN = 0.10
            self.assertNotEqual(mm.normalise_key(self.REF), base)
            mm.NORM_MARGIN = saved[0]
            mm.NORM_MAX_SHIFT_PX = 9.0
            self.assertNotEqual(mm.normalise_key(self.REF), base)
            mm.NORM_MAX_SHIFT_PX = saved[1]
            mm.NORM_SMOOTH_FRAMES = 7
            self.assertNotEqual(mm.normalise_key(self.REF), base)
        finally:
            mm.NORM_MARGIN, mm.NORM_MAX_SHIFT_PX, mm.NORM_SMOOTH_FRAMES = saved
        self.assertEqual(mm.normalise_key(self.REF), base)


if __name__ == "__main__":
    unittest.main(verbosity=2)
