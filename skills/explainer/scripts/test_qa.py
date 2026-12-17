import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import qa


class VideoChecks(unittest.TestCase):
    @patch("qa.subprocess.run")
    def test_decoder_failure(self, run):
        run.return_value = subprocess.CompletedProcess(["ffmpeg"], 1, b"", b"x" * 800 + b"\xffbad stream")
        for _, ok, detail in [qa.motion_liveliness("bad", 60), qa.motion_liveliness("bad", 0.2), qa.black_gap_check("bad")]:
            self.assertFalse(ok)
            self.assertIn("measurement failed", detail)
            self.assertIn("bad stream", detail)
            self.assertLess(len(detail), 550)
        run.return_value.stderr = "text diagnostic"
        self.assertIn("text diagnostic", qa.black_gap_check("bad")[2])

    @patch("qa.subprocess.run")
    def test_sample_count(self, run):
        frame = bytes(qa.MOTION_W * qa.MOTION_H)
        run.return_value = subprocess.CompletedProcess(["ffmpeg"], 0, frame, "")
        self.assertTrue(qa.motion_liveliness("short", 0.5)[1])
        self.assertFalse(qa.motion_liveliness("long", 60)[1])
        self.assertTrue(qa.black_gap_check("clear")[1])
        run.return_value.stdout = frame * 20
        self.assertFalse(qa.motion_liveliness("frozen", 10)[1])
        run.return_value.stderr = "black_start:1 black_end:2"
        self.assertFalse(qa.black_gap_check("gap")[1])

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "Requires FFmpeg and ffprobe")
    def test_damaged_video(self):
        encoders = subprocess.check_output(["ffmpeg", "-hide_banner", "-encoders"])
        if b"libx264 " not in encoders:
            self.skipTest("Requires the libx264 encoder")
        with tempfile.TemporaryDirectory() as folder:
            video = Path(folder) / "sample.mp4"
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:duration=5:rate=25",
                            "-c:v", "libx264", "-g", "25", "-threads", "1", video], check=True)
            self.assertTrue(qa.motion_liveliness(video, 5)[1])
            self.assertTrue(qa.black_gap_check(video)[1])
            packets = json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries",
                                                          "packet=pos,size", "-of", "json", video]))["packets"]
            packet = packets[28]
            with video.open("r+b") as stream:
                stream.seek(int(packet["pos"]) + 8)
                stream.write(bytes(int(packet["size"]) - 8))
            for label, ok, detail in [qa.motion_liveliness(video, 5), qa.black_gap_check(video)]:
                with self.subTest(label=label):
                    self.assertFalse(ok, detail)
                    self.assertIn("measurement failed", detail)
