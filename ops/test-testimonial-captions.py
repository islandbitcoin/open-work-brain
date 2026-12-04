"""Offline synthetic tests. No cloud credentials, real uploads or model required."""
import importlib.util
import json
import os
from pathlib import Path
import shlex
import shutil
import signal
import sqlite3
import struct
import subprocess
import sys
import tempfile
import time
from types import SimpleNamespace as N
import unittest
from unittest import mock
import wave

SCRIPT = Path(__file__).resolve().with_name("testimonial-captions.py")
spec = importlib.util.spec_from_file_location("testimonial_captions", SCRIPT)
c = importlib.util.module_from_spec(spec)
spec.loader.exec_module(c)
ID = "00000000-0000-4000-8000-000000000001"
ARGS = N(limit=0, ffmpeg="ffmpeg", ffprobe="ffprobe", wrangler="wrangler", config="/unused/private.jsonc")


class FakeStore:
    def __init__(self):
        self.objects, self.downloads = {}, 0
        self.eligible, self.decline = True, None

    def ids(self, only=None):
        return [ID] if self.eligible else []

    def exists(self, key):
        return key in self.objects

    def download(self, ref, path):
        self.downloads += 1
        self.assert_ref(ref)
        path.write_bytes(b"video fixture")

    def put(self, key, path):
        self.objects[key] = json.loads(path.read_bytes())
        if self.decline == "during_put":
            self.eligible = False

    def discard_track(self, ref):
        self.assert_ref(ref)
        self.objects.pop(c.PREFIX + ref + ".json")

    @staticmethod
    def assert_ref(ref):
        assert ref == ID


class BatchTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.store = FakeStore()
        self.track = {"version": 1, "language": "es", "cues": [{"start": 1, "end": 2, "text": "Hola."}]}

    def run_batch(self, duration=2, infer=None):
        with mock.patch.object(c, "audio_file", return_value=duration):
            value = c.batch(ARGS, self.store, self.root, infer or (lambda *_: self.track))
        self.assertEqual(list(self.root.iterdir()), [])
        return value

    def test_creation_repeat_and_counts_only(self):
        self.assertEqual(self.run_batch()["captioned"], 1)
        self.assertEqual(self.store.objects, {c.PREFIX + ID + ".json": self.track})
        second = self.run_batch()
        self.assertEqual((second["existing"], self.store.downloads), (1, 1))
        for private in (ID, "Hola"):
            self.assertNotIn(private, json.dumps(second))

    def test_no_audio(self):
        infer = mock.Mock(side_effect=AssertionError())
        self.assertEqual(self.run_batch(0, infer)["silent"], 1)
        infer.assert_not_called()
        self.assertEqual(list(self.store.objects.values()), [c.SILENCE])

    def test_errors_and_interruption_cleanup(self):
        failed = self.run_batch(infer=mock.Mock(side_effect=RuntimeError("private person " + ID)))
        self.assertEqual(failed["errors"], {"processing": 1})
        self.assertFalse(self.store.objects)
        with self.assertRaises(c.Interrupted):
            self.run_batch(infer=mock.Mock(side_effect=c.Interrupted()))
        self.assertEqual(list(self.root.iterdir()), [])

    def test_decline_during_model_or_publication(self):
        def infer(*_):
            self.store.eligible = False
            return self.track
        self.assertEqual(self.run_batch(infer=infer)["no_longer_eligible"], 1)
        self.store.eligible, self.store.decline = True, "during_put"
        self.assertEqual(self.run_batch()["no_longer_eligible"], 1)
        self.assertFalse(self.store.objects)

    def test_crash_recovery_and_lock(self):
        scratch = self.root / "scratch"
        scratch.mkdir()
        (scratch / "original").write_bytes(b"old")
        with c.locked_state(self.root) as work:
            self.assertEqual(list(work.iterdir()), [])
            self.assertEqual(work.stat().st_mode & 0o777, 0o700)
            with c.locked_state(self.root) as other:
                self.assertIsNone(other)
        self.assertFalse(scratch.exists())

    def test_query_filters_and_error_handling(self):
        store = c.Store(ARGS, self.root)
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.execute("CREATE TABLE impression_answers(id, answer, state, at)")
        for idx, (answer, state) in enumerate([("video:v1","pending"), ("video:v1","accepted"), ("video:v1","declined"), ("text","accepted")]):
            db.execute("INSERT INTO impression_answers VALUES (?,?,?,?)", (ID[:-1] + str(idx),answer,state,idx))
        def query(args):
            rows = db.execute(args[args.index("--command")+1])
            self.assertEqual([x[0] for x in rows.description], ["id"])
            return (0,json.dumps([{"success":True,"results":[{"id":r[0]} for r in rows]}]).encode(), b"")
        with mock.patch.object(store, "run", side_effect=query):
            self.assertEqual(store.ids(), [ID[:-1] + "0", ID])
            self.assertEqual(store.ids(only=ID), [ID])
        with mock.patch.object(store, "run", return_value=(1,b"",b"The specified key does not exist.")):
            self.assertFalse(store.exists("sidecar"))
        with mock.patch.object(store, "run", return_value=(1,b"",b"Authentication failed")):
            with self.assertRaisesRegex(c.Failure,"lookup"):
                store.exists("sidecar")
        self.assertEqual(store.env["WRANGLER_WRITE_LOGS"], "false")

    def test_term_during_download(self):
        # Stand-in CLI waits after writing an original. Assert that signal cleanup
        # removes the file, stops child processes and emits no remote diagnostics.
        cli = self.root / "fake-wrangler"
        cli.write_text(f"""#!/bin/sh
exec {shlex.quote(sys.executable)} - "$@" <<'MOCK_CLI'
import sys,time,json
from pathlib import Path
a=sys.argv[1:]
if a[0]=='d1':
 print(json.dumps([{{'success':True,'results':[{{'id':'{ID}'}}]}}]))
elif '/testimonial-captions/' in a[3]:
 print('The specified key does not exist.', file=sys.stderr)
 sys.exit(1)
else:
 Path(a[a.index('--file')+1]).write_text('private')
 time.sleep(30)
MOCK_CLI
""")
        cli.chmod(0o700)
        state = self.root / "state"
        proc = subprocess.Popen([sys.executable, "-B", str(SCRIPT), "--wrangler", str(cli),
                                 "--model", "/unused", "--config", "/unused", "--state-dir", str(state)],
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            for _ in range(150):
                if list(state.glob("scratch/*/original")):
                    break
                time.sleep(.04)
            else:
                self.fail("fake download never began")
            proc.send_signal(signal.SIGTERM)
            out, err = proc.communicate(timeout=5)
            self.assertEqual((proc.returncode, json.loads(out), err), (130, {"interrupted":True}, b""))
            self.assertEqual([p.name for p in state.iterdir()], ["runner.lock"])
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()
            proc.stdout.close()
            proc.stderr.close()


class TranscriptTests(unittest.TestCase):
    def test_cues_follow_word_times_and_pauses(self):
        words = [N(start=1.2,end=1.62,word=" Hola"),N(start=1.7,end=2.1,word=" mundo."),N(start=9.0,end=10.1,word=" Adiós.")]
        result = c.cue_track([N(words=words)], "es", 10)
        self.assertEqual(result["cues"], [{"start":1.2,"end":2.1,"text":"Hola mundo."},{"start":9.0,"end":10,"text":"Adiós."}])
        self.assertEqual(result["language"], "es")
        self.assertEqual(c.cue_track([], "en", 1), c.SILENCE)

    def test_whisper_stays_offline_and_transcribes(self):
        with tempfile.TemporaryDirectory() as d:
            for f in ("model.bin", "tokenizer.json"):
                (Path(d)/f).touch()
            model = mock.Mock()
            model.model.is_multilingual = True
            model.transcribe.return_value = ([N(words=None, start=1, end=3, text=" Buenos días.")], N(language="es"))
            factory = mock.Mock(return_value=model)
            with mock.patch.dict(sys.modules, faster_whisper=N(WhisperModel=factory)):
                got = c.Transcriber(d)(Path("unused.wav"), 3)
                self.assertEqual(got["cues"][0]["text"], "Buenos días.")
                self.assertTrue(factory.call_args.kwargs["local_files_only"])
                self.assertEqual(model.transcribe.call_args.kwargs["task"], "transcribe")
                self.assertIsNone(model.transcribe.call_args.kwargs["language"])
                model.model.is_multilingual = False
                with self.assertRaisesRegex(c.Failure, "model"):
                    c.Transcriber(d)(Path("unused.wav"), 3)


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "requires FFmpeg")
class MediaTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)

    def media(self, suffix, spec, vcodec="mpeg4", acodec="aac"):
        dest = self.root / ("fixture." + suffix)
        cmd = ["ffmpeg","-v","error","-f","lavfi","-i","color=c=black:size=64x64:rate=8:duration=3",
               *spec,"-c:v",vcodec,"-c:a",acodec,"-y",str(dest)]
        subprocess.run(cmd,check=True,stdin=subprocess.DEVNULL)
        return dest

    def test_media_origin_delayed_audio_and_complete_decode(self):
        for suffix,vcodec,acodec in [("mp4","mpeg4","aac"),("mov","mpeg4","aac"),("3gp","mpeg4","aac"),("webm","libvpx","libopus")]:
            with self.subTest(container=suffix):
                video = self.media(suffix, ["-itsoffset","1","-f","lavfi","-i","sine=frequency=900:duration=1"], vcodec, acodec)
                wav = self.root / "audio.wav"
                self.assertGreater(c.audio_file(ARGS,video,wav),1.94)
                with wave.open(str(wav)) as fi:
                    samples=struct.unpack("<"+"h"*fi.getnframes(),fi.readframes(fi.getnframes()))
                onset = next(i for i,s in enumerate(samples) if abs(s)>900)/16000
                self.assertAlmostEqual(onset,1.0,delta=.04)

    def test_no_track_silence_and_empty(self):
        wav = self.root/"audio.wav"
        self.assertEqual(c.audio_file(ARGS,self.media("mp4",[]),wav),0)
        self.assertEqual(c.audio_file(ARGS,self.media("mp4",["-f","lavfi","-i","anullsrc=d=1:r=16000"]),wav),0)
        invalid=self.root/"empty"
        invalid.touch()
        with self.assertRaisesRegex(c.Failure,"probe"):
            c.audio_file(ARGS,invalid,wav)


if __name__ == "__main__":
    unittest.main()
