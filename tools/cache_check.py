"""Atomic writes and checks for cached media. Shared by tools/make_module.py and worker/worker.py.

Writes: every cached file is written to <name>.tmp in the same folder, then renamed to its final name with os.replace
once it is complete. A crash leaves only a .tmp file, which is never reused and never uploaded.

Checks: a cached file is reused only if it reads, has the streams it should have, and has a duration within a sane range
of what is expected. A file that fails is deleted and made again.

ffprobe is not bundled with imageio-ffmpeg (or on Render), so the checks use the bundled ffmpeg itself: its header gives
the duration and streams, and decoding the whole file finds truncation.

Standard library only, so the worker can import it cheaply.
"""
import json, os, pathlib, re, shutil, subprocess

TMP_SUFFIX = ".tmp"
DURATION_RE = re.compile(r"Duration: (\d+):(\d+):([\d.]+)")
VIDEO_RE = re.compile(r"Stream #\d+:\d+.*Video:")
AUDIO_RE = re.compile(r"Stream #\d+:\d+.*Audio:")
MIN_SECONDS = 0.2
MAX_PIECE_SECONDS = 41.0   # a LatentSync piece is at most 40 s, plus a little for rounding


def tmp_path(dst):
    """The temporary name for dst: the same folder, and it ends in .tmp."""
    dst = pathlib.Path(dst)
    return dst.with_name(dst.name + TMP_SUFFIX)


def atomic_write_bytes(dst, data):
    """Writes bytes to dst all at once: temporary name first, then renamed. Nothing is left behind on failure."""
    dst = pathlib.Path(dst)
    tmp = tmp_path(dst)
    try:
        tmp.write_bytes(data)
        os.replace(tmp, dst)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise


def atomic_copy(src, dst):
    """Copies src to dst through a temporary name."""
    dst = pathlib.Path(dst)
    tmp = tmp_path(dst)
    try:
        shutil.copyfile(src, tmp)
        os.replace(tmp, dst)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise


def atomic_ffmpeg(run, dst, fmt, *args):
    """Runs ffmpeg with the output going to a temporary name, then renames it to dst.
    run is the ffmpeg runner (it takes the arguments). fmt is the container, given explicitly because the
    temporary name ends in .tmp and ffmpeg cannot guess the format from it."""
    dst = pathlib.Path(dst)
    tmp = tmp_path(dst)
    try:
        run(*args, "-f", fmt, str(tmp))
        if not tmp.exists() or tmp.stat().st_size == 0:
            raise RuntimeError("ffmpeg produced no output")
        os.replace(tmp, dst)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise


def find_ffmpeg():
    """ffmpeg for the worker: FFMPEG_PATH, else the imageio-ffmpeg package, else the PATH."""
    env = os.environ.get("FFMPEG_PATH")
    if env and pathlib.Path(env).exists():
        return env
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except ImportError:
        pass
    return shutil.which("ffmpeg") or "ffmpeg"


def probe(ffmpeg_bin, path):
    """(duration_seconds, has_video, has_audio) for a readable file, or None if it cannot be read in full."""
    header = subprocess.run([ffmpeg_bin, "-hide_banner", "-i", str(path)], capture_output=True, text=True)
    text = header.stderr or ""
    m = DURATION_RE.search(text)
    if not m:
        return None
    duration = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))
    decode = subprocess.run([ffmpeg_bin, "-v", "error", "-i", str(path), "-f", "null", "-"], capture_output=True, text=True)
    if decode.returncode != 0 or (decode.stderr or "").strip():
        return None
    return duration, bool(VIDEO_RE.search(text)), bool(AUDIO_RE.search(text))


def media_ok(ffmpeg_bin, path, kind, expected_s=None):
    """True if the file is complete and matches its kind.
    kind: "piece" (video and audio, at most 41 s), "video" (video), "audio" (audio only), "json" (parses).
    expected_s: the length we planned. The duration must be within 3% (at least 0.5 s) of it."""
    path = pathlib.Path(path)
    if not path.exists() or path.stat().st_size == 0:
        return False
    if kind == "json":
        try:
            json.loads(path.read_text("utf8"))
            return True
        except (ValueError, OSError):
            return False
    result = probe(ffmpeg_bin, path)
    if result is None:
        return False
    duration, has_video, has_audio = result
    if kind == "piece" and not (has_video and has_audio):
        return False
    if kind == "video" and not has_video:
        return False
    if kind == "audio" and (has_video or not has_audio):
        return False
    if duration < MIN_SECONDS:
        return False
    if kind == "piece" and duration > MAX_PIECE_SECONDS:
        return False
    if expected_s is not None and abs(duration - expected_s) > max(0.5, 0.03 * expected_s):
        return False
    return True


def reuse_cached(ffmpeg_bin, path, kind, expected_s=None):
    """True if the cached file can be reused. A file that fails the check is deleted, so the caller makes it again."""
    path = pathlib.Path(path)
    if not path.exists():
        return False
    if media_ok(ffmpeg_bin, path, kind, expected_s):
        return True
    path.unlink(missing_ok=True)
    return False
