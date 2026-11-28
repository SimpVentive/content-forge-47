"""Offline checks for the atomic cache. No fal, no ElevenLabs, no network, no spend.

  1. A truncated piece is rejected, deleted, and made again.
  2. A piece with the wrong length, or with no audio, is rejected.
  3. An interrupted write leaves no final file and no .tmp file.
  4. A .tmp file is never uploaded, and neither is a piece that fails the check.

Run: python tools/test_cache_atomic.py
"""
import json, os, shutil, subprocess, sys, tempfile, unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "worker"))
import make_module as mm  # noqa: E402
import cache_check as cc  # noqa: E402
import worker  # noqa: E402  (imported for save_pieces and cache_files_to_save)

FF = mm.FF


def run_ff(*args):
    subprocess.run([FF, "-y", "-loglevel", "error", *args], check=True)


def make_piece(path, seconds=4.0, audio=True):
    args = ["-f", "lavfi", "-i", "testsrc2=size=160x120:rate=25"]
    if audio:
        args += ["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100"]
    args += ["-t", str(seconds), "-c:v", "libx264", "-pix_fmt", "yuv420p"]
    if audio:
        args += ["-c:a", "aac", "-shortest"]
    run_ff(*args, str(path))
    return path


def make_mp3(path, seconds=3.0):
    run_ff("-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100", "-t", str(seconds), "-c:a", "libmp3lame", str(path))
    return path


class CacheTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dir = Path(tempfile.mkdtemp(prefix="cache_atomic_"))
        cls.good = make_piece(cls.dir / "good.mp4", 4.0)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.dir, ignore_errors=True)

    def fresh(self, name):
        path = self.dir / name
        path.unlink(missing_ok=True)
        return path

    # 1. Truncated piece
    def test_truncated_piece_is_rejected_deleted_and_made_again(self):
        self.assertTrue(cc.media_ok(FF, self.good, "piece", expected_s=4.0), "the good fixture should pass")
        cached = self.fresh("piece-trunc.mp4")
        data = self.good.read_bytes()
        cached.write_bytes(data[: len(data) // 2])
        self.assertFalse(cc.reuse_cached(FF, cached, "piece", expected_s=4.0), "a truncated piece must be rejected")
        self.assertFalse(cached.exists(), "a rejected piece must be deleted, so it is made again")
        # Made again (the same way the tool would), then reused.
        make_piece(cached, 4.0)
        self.assertTrue(cc.reuse_cached(FF, cached, "piece", expected_s=4.0), "the regenerated piece must be reused")

    # 2. Wrong length, or no audio
    def test_wrong_length_is_rejected(self):
        cached = self.fresh("piece-len.mp4")
        shutil.copy(self.good, cached)
        self.assertFalse(cc.reuse_cached(FF, cached, "piece", expected_s=10.0), "4 s is not 10 s")
        self.assertFalse(cached.exists())

    def test_piece_without_audio_is_rejected(self):
        silent = make_piece(self.dir / "silent.mp4", 4.0, audio=False)
        cached = self.fresh("piece-silent.mp4")
        shutil.copy(silent, cached)
        self.assertFalse(cc.reuse_cached(FF, cached, "piece", expected_s=4.0), "a piece must have audio")

    def test_wrong_kind_is_rejected(self):
        mp3 = make_mp3(self.dir / "narration.mp3", 3.0)
        self.assertTrue(cc.media_ok(FF, mp3, "audio", expected_s=3.0))
        self.assertFalse(cc.media_ok(FF, mp3, "video"), "an audio file is not video")

    def test_json_must_parse(self):
        bad = self.fresh("align-bad.json")
        bad.write_text("{not json", "utf8")
        self.assertFalse(cc.reuse_cached(FF, bad, "json"))
        good = self.fresh("align-good.json")
        good.write_text(json.dumps({"ok": True}), "utf8")
        self.assertTrue(cc.reuse_cached(FF, good, "json"))

    # 3. Interrupted writes
    def test_interrupted_bytes_write_leaves_nothing(self):
        dst = self.fresh("narration-x.mp3")
        real_replace = cc.os.replace

        def boom(src, dst_):
            raise OSError("simulated crash before the rename")

        cc.os.replace = boom
        try:
            with self.assertRaises(OSError):
                cc.atomic_write_bytes(dst, b"abc")
        finally:
            cc.os.replace = real_replace
        self.assertFalse(dst.exists(), "no final file after an interrupted write")
        self.assertFalse(cc.tmp_path(dst).exists(), "no .tmp file left behind")

    def test_failed_ffmpeg_leaves_no_final_file(self):
        dst = self.fresh("piece-fail.mp4")
        with self.assertRaises(subprocess.CalledProcessError):
            cc.atomic_ffmpeg(mm.ffmpeg, dst, "mp4", "-i", str(self.dir / "does-not-exist.mp4"), "-c", "copy")
        self.assertFalse(dst.exists())
        self.assertFalse(cc.tmp_path(dst).exists())

    def test_successful_ffmpeg_write_is_renamed_into_place(self):
        dst = self.fresh("piece-ok.mp4")
        cc.atomic_ffmpeg(mm.ffmpeg, dst, "mp4", "-i", str(self.good), "-c", "copy")
        self.assertTrue(dst.exists())
        self.assertFalse(cc.tmp_path(dst).exists(), "the .tmp file is gone after the rename")
        self.assertTrue(cc.media_ok(FF, dst, "piece", expected_s=4.0))

    # 4. What is uploaded
    def test_tmp_files_and_failed_pieces_are_never_uploaded(self):
        folder = self.dir / "job"
        cache = folder / "cache"
        shutil.rmtree(folder, ignore_errors=True)
        cache.mkdir(parents=True)
        shutil.copy(self.good, cache / "piece-ok.mp4")
        data = self.good.read_bytes()
        (cache / "piece-trunc.mp4").write_bytes(data[: len(data) // 2])
        shutil.copy(self.good, cache / "piece-ok.mp4.tmp")          # a complete-looking .tmp file: still never uploaded
        make_mp3(cache / "narration-x.mp3", 3.0)
        (cache / "junk.avi").write_bytes(b"not a video")
        (cache / "narration-x.json").write_text(json.dumps({"ok": 1}), "utf8")

        names = [p.name for p in worker.cache_files_to_save(folder)]
        self.assertIn("piece-ok.mp4", names)
        self.assertIn("narration-x.mp3", names)
        self.assertIn("narration-x.json", names)
        self.assertNotIn("piece-trunc.mp4", names, "a truncated piece must not be uploaded")
        self.assertFalse(any(".tmp" in n for n in names), "a .tmp file must never be uploaded")
        self.assertNotIn("junk.avi", names, "a file type that is not uploaded")

    def test_only_narration_and_piece_files_are_uploaded(self):
        folder = self.dir / "job-names"
        cache = folder / "cache"
        shutil.rmtree(folder, ignore_errors=True)
        cache.mkdir(parents=True)
        shutil.copy(self.good, cache / "piece-ok.mp4")
        make_mp3(cache / "narration-x.mp3", 3.0)
        (cache / "narration-x.json").write_text(json.dumps({"ok": 1}), "utf8")
        # Working files that are not paid results: never uploaded, even when they are valid media.
        shutil.copy(self.good, cache / "base-abc.mp4")
        shutil.copy(self.good, cache / "norm-piece-abc-def.mp4")
        shutil.copy(self.good, cache / "trim-norm-piece-abc-0-100.mp4")
        make_mp3(cache / "audio-abc.mp3", 3.0)

        names = [p.name for p in worker.cache_files_to_save(folder)]
        self.assertEqual(sorted(names), ["narration-x.json", "narration-x.mp3", "piece-ok.mp4"])

    def test_save_pieces_uploads_only_what_passes(self):
        folder = self.dir / "job2"
        cache = folder / "cache"
        shutil.rmtree(folder, ignore_errors=True)
        cache.mkdir(parents=True)
        shutil.copy(self.good, cache / "piece-keep.mp4")
        shutil.copy(self.good, cache / "piece-keep.mp4.tmp")
        (cache / "piece-cut.mp4").write_bytes(self.good.read_bytes()[:1000])

        sent, uploaded = {}, []

        def fake_gateway(op, **fields):
            if op == "links_upload":
                sent["names"] = fields["names"]
                return {"cache": [{"name": n, "url": f"https://signed.example/module-cache/{n}"} for n in fields["names"]],
                        "outputs": {"final": "f", "proof": "p", "report": "r"}}
            raise AssertionError(f"unexpected gateway op {op}")

        def fake_put(url, src, content_type):
            uploaded.append(Path(src).name)

        real_gateway, real_put = worker.gateway, worker.put
        worker.gateway, worker.put = fake_gateway, fake_put
        try:
            up = worker.save_pieces("job-id", "token", folder)
        finally:
            worker.gateway, worker.put = real_gateway, real_put
        self.assertIsNotNone(up, "a successful save returns the upload links")
        self.assertEqual(sent["names"], ["piece-keep.mp4"], f"only the complete piece is asked for: {sent['names']}")
        self.assertEqual(uploaded, ["piece-keep.mp4"], f"only the complete piece is uploaded: {uploaded}")


if __name__ == "__main__":
    unittest.main(verbosity=2)
