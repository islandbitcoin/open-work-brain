#!/usr/bin/env python3
"""Generate private original-language testimonial caption tracks. Run once, then exit."""
import argparse
from contextlib import contextmanager
import fcntl
import json
import logging
import math
import os
from pathlib import Path
import re
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import unicodedata
import wave

BUCKET = "openwork-private-testimonials"
PREFIX = "testimonial-captions/v1/"
QUERY = "SELECT id FROM impression_answers WHERE answer='video:v1' AND state IN ('pending','accepted')"
UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")
SILENCE = {"version": 1, "language": "und", "cues": []}
# Only containers accepted by the upload service. Never open URLs or playlists.
INPUT_OPTIONS = ["-protocol_whitelist", "file", "-format_whitelist", "mov,matroska,webm"]


class Failure(Exception):
    """Only fixed operation names may be returned to the operator."""


class Interrupted(BaseException):
    pass


def command(args, *, env=None, timeout=900):
    child = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                             stderr=subprocess.PIPE, env=env, start_new_session=True)
    try:
        out, err = child.communicate(timeout=timeout)
    except BaseException:
        # Wrangler's executable can spawn a Node child. Stop the whole group
        # before unlinking files it may still be writing.
        try:
            os.killpg(child.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        child.communicate()
        raise
    return child.returncode, out, err


def data_command(args, stage):
    # The media is supplied by strangers. Keep Cloudflare credentials and
    # optional ffmpeg reporting/debug variables out of the decoder process.
    env = {k: os.environ[k] for k in ("PATH", "LANG", "LC_ALL", "TMPDIR") if k in os.environ}
    rc, out, _ = command(args, env=env)
    if rc:
        raise Failure(stage)
    return out


class Store:
    def __init__(self, args, scratch):
        self.wrangler = args.wrangler
        self.config = str(Path(args.config).resolve())
        self.env = dict(os.environ, WRANGLER_WRITE_LOGS="false", WRANGLER_SEND_METRICS="false",
                        WRANGLER_SEND_ERROR_REPORTS="false", WRANGLER_LOG_SANITIZE="true", WRANGLER_LOG_PATH=str(scratch),
                        NO_COLOR="1", CI="true")
        for k in ["WRANGLER_OUTPUT_FILE_PATH", "WRANGLER_OUTPUT_FILE_DIRECTORY", "NODE_DEBUG"]:
            self.env.pop(k, None)

    def run(self, args):
        return command([self.wrangler, *args, "--remote", "--config", self.config], env=self.env)

    def ids(self, only=None):
        sql = QUERY
        if only is not None:
            if not UUID.fullmatch(only):
                raise Failure("invalid_id")
            sql += " AND id='" + only + "'"
        rc, out, _ = self.run(["d1", "execute", "DB", "--command", sql + " ORDER BY at,id", "--json"])
        if rc:
            raise Failure("list")
        try:
            result, = json.loads(out)
            if result.get("success") is not True:
                raise ValueError()
            rows = result["results"]
            if not isinstance(rows, list) or any(set(row) != {"id"} or not UUID.fullmatch(row["id"]) for row in rows):
                raise ValueError()
            return [row["id"] for row in rows]
        except (TypeError, ValueError, KeyError):
            raise Failure("list") from None

    def exists(self, key):
        # Wrangler has no R2 head command. Discard the small sidecar on receipt.
        rc, out, err = self.run(["r2", "object", "get", BUCKET + "/" + key, "--file", os.devnull])
        if not rc:
            return True
        if b"The specified key does not exist." in err + out:
            return False
        raise Failure("lookup")

    def download(self, ref, dest):
        rc, _, _ = self.run(["r2", "object", "get", BUCKET + "/" + ref, "--file", str(dest)])
        if rc:
            raise Failure("download")

    def discard_track(self, ref):
        if not UUID.fullmatch(ref):
            raise Failure("invalid_id")
        key = BUCKET + "/" + PREFIX + ref + ".json"
        rc, _, _ = self.run(["r2", "object", "delete", key])
        if rc:
            raise Failure("discard")

    def put(self, key, dest):
        rc, _, _ = self.run(["r2", "object", "put", BUCKET + "/" + key, "--file", str(dest),
                             "--content-type", "application/json", "--cache-control", "private, no-store"])
        if rc:
            raise Failure("publish")


def audio_file(args, original, wav):
    out = data_command([args.ffprobe, "-v", "error", *INPUT_OPTIONS, "-show_entries",
                        "stream=index,codec_type:stream_disposition=default", "-of", "json", "-i", str(original)], "probe")
    try:
        streams = json.loads(out)["streams"]
        if not any(s["codec_type"] == "video" for s in streams):
            raise Failure("probe")
        audio = [s for s in streams if s["codec_type"] == "audio"]
        if not audio:
            return 0
        selected = next((s for s in audio if s.get("disposition", {}).get("default") == 1), audio[0])
        index = int(selected["index"])
    except (ValueError, KeyError, TypeError):
        raise Failure("probe") from None
    # Normalize the container origin once. Pad a late audio track and preserve
    # timestamp gaps in the PCM itself, so Whisper's clock is the player's clock.
    data_command([args.ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-xerror",
                  "-copyts", "-start_at_zero", *INPUT_OPTIONS, "-i", str(original), "-vn",
                  "-map", f"0:{index}", "-ac", "1", "-af", "aresample=16000:async=1:first_pts=0",
                  "-c:a", "pcm_s16le", "-f", "wav", "-y", str(wav)], "decode")
    with wave.open(str(wav), "rb") as audio:
        length = audio.getnframes() / audio.getframerate()
        while True:
            block = audio.readframes(65536)
            if not block:
                return 0
            if block.strip(b"\x00"):
                return length


@contextmanager
def quiet_model():
    # Third-party Python and native libraries may write directly to stdout/stderr.
    sys.stdout.flush()
    sys.stderr.flush()
    with open(os.devnull, "wb") as sink:
        saved = [os.dup(fd) for fd in (1, 2)]
        try:
            for fd in (1, 2):
                os.dup2(sink.fileno(), fd)
            yield
        finally:
            sys.stdout.flush()
            sys.stderr.flush()
            for fd, original in zip((1, 2), saved):
                os.dup2(original, fd)
                os.close(original)


def cue_track(segments, language, duration):
    cues = []

    def add(start, end, text):
        if not all(math.isfinite(x) for x in (start, end)):
            raise Failure("timestamps")
        start = round(min(duration, max(0, start)), 3)
        end = round(min(duration, max(0, end)), 3)
        text = " ".join("".join(" " if unicodedata.category(ch) == "Cc" else ch for ch in text).split())
        if end <= start or not text:
            return
        if end > 86400 or len(text.encode("utf-16-le")) // 2 > 2048 or len(cues) >= 4096 or (cues and start < cues[-1]["start"]):
            raise Failure("track_limits")
        cues.append({"start": start, "end": end, "text": text})

    for seg in segments:
        words = getattr(seg, "words", None)
        if not words:
            add(seg.start, seg.end, seg.text)
            continue
        start = end = None
        text = ""
        for w in words:
            if start is not None and (w.start - end > 0.8 or w.end - start > 6 or len(text + w.word) > 84):
                add(start, end, text)
                text, start = "", None
            if start is None:
                start = w.start
            end, text = w.end, text + w.word
        add(start, end, text)
    lang = language if cues and re.fullmatch(r"[a-z]{2,3}", language or "") else "und"
    return {"version": 1, "language": lang, "cues": cues}


class Transcriber:
    def __init__(self, model):
        self.path = Path(model)
        self.model = None

    def __call__(self, wav, duration):
        with quiet_model():
            if self.model is None:
                # A missing tokenizer can make faster-whisper look up a fallback.
                if not all((self.path / f).is_file() for f in ["model.bin", "tokenizer.json"]):
                    raise Failure("model")
                os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1")
                logging.disable(logging.CRITICAL)
                from faster_whisper import WhisperModel
                self.model = WhisperModel(str(self.path.resolve()), device="cpu", compute_type="int8",
                                          local_files_only=True)
                if not self.model.model.is_multilingual:
                    self.model = None
                    raise Failure("model")
            segments, info = self.model.transcribe(str(wav), task="transcribe", language=None,
                                                   vad_filter=True, word_timestamps=True,
                                                   condition_on_previous_text=False)
            return cue_track(segments, info.language, duration)


def process(args, store, ref, work, transcribe):
    key = PREFIX + ref + ".json"
    if store.exists(key):
        return "existing"
    original, wav, track = [work / name for name in ("original", "audio.wav", "track.json")]
    store.download(ref, original)
    duration = audio_file(args, original, wav)
    original.unlink()
    result = transcribe(wav, duration) if duration else SILENCE
    payload = json.dumps(result, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
    if len(payload) > 1024 * 1024:
        raise Failure("track_limits")
    if ref not in store.ids(only=ref):
        return "no_longer_eligible"
    track.write_bytes(payload)
    store.put(key, track)
    # A reviewer may decline during PUT, after their cleanup has already run.
    try:
        still_eligible = ref in store.ids(only=ref)
    except Exception:
        store.discard_track(ref)
        raise
    if not still_eligible:
        store.discard_track(ref)
        return "no_longer_eligible"
    return "captioned" if result["cues"] else "silent"


def batch(args, store, run_dir, transcribe):
    refs = store.ids()
    counts = dict(eligible=len(refs), captioned=0, silent=0, existing=0, no_longer_eligible=0, failed=0)
    failures = {}
    for ref in refs:
        if args.limit and sum(counts[k] for k in ("captioned", "silent", "no_longer_eligible", "failed")) >= args.limit:
            break
        try:
            with tempfile.TemporaryDirectory(dir=run_dir) as d:
                result = process(args, store, ref, Path(d), transcribe)
            counts[result] += 1
        except Exception as exc:
            stage = str(exc) if isinstance(exc, Failure) else "processing"
            failures[stage] = failures.get(stage, 0) + 1
            counts["failed"] += 1
    return dict(counts, errors=failures)


@contextmanager
def locked_state(path):
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) & 0o077:
        raise Failure("state_permissions")
    flags = os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW
    with os.fdopen(os.open(str(path / "runner.lock"), flags, 0o600), "r+") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            yield None
            return
        scratch = path / "scratch"
        # After a hard crash or power loss, remove only our reserved directory.
        if scratch.exists():
            shutil.rmtree(scratch)
        scratch.mkdir(mode=0o700)
        try:
            yield scratch
        finally:
            shutil.rmtree(scratch)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("config", "model", "state-dir"):
        p.add_argument("--" + name, required=True)
    for name in ("wrangler", "ffmpeg", "ffprobe"):
        p.add_argument("--" + name, default=name)
    p.add_argument("--limit", type=int, default=0, help="Maximum new attempts per pass (0 processes all)")
    args = p.parse_args()
    if args.limit < 0:
        p.error("limit must be nonnegative")
    os.umask(0o077)

    def stop(*_):
        raise Interrupted()
    for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, stop)
    try:
        with locked_state(Path(args.state_dir)) as scratch:
            report = {"busy": True} if scratch is None else batch(args, Store(args, scratch), scratch, Transcriber(args.model))
        print(json.dumps(report, separators=(",", ":")))
        return int(bool(report.get("failed")))
    except Interrupted:
        print('{"interrupted":true}')
        return 130
    except Exception as exc:
        stage = str(exc) if isinstance(exc, Failure) else "setup"
        print(json.dumps({"error": stage}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
