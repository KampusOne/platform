"""Opt-in adapter check against the real Rust server bound to loopback."""
from array import array
import os
import secrets
import subprocess
from time import monotonic
from unittest import TestCase, mock, skipUnless

from fastapi.testclient import TestClient
import kira


@skipUnless(os.getenv("KIRA_TEST_LOCAL_POCKET")=="true", "Start a local Pocket TTS server first.")
class LocalPocketTest(TestCase):
    def test_one_sentence(self):
        key = secrets.token_urlsafe(48)
        headers = {"Authorization":"Bearer "+key}
        sample = {
            "voice":"alba",
            "text":"Power is the rate at which work is done.",
            "scope":secrets.token_hex(32),
        }
        with mock.patch.dict(os.environ, KIRA_INFERENCE_SECRET=key, KIRA_POCKET_ENABLED="true",
                             KIRA_PADDLE_ENABLED="false"):
            with TestClient(kira.app) as client:
                started = monotonic()
                response = client.post("/v1/speech",headers=headers,json=sample)
                elapsed = monotonic()-started
                self.assertEqual(response.status_code,200)
                self.assertEqual(response.headers["Content-Type"],"audio/mpeg")
                self.assertEqual(int(response.headers["Content-Length"]),len(response.content))
                with mock.patch.object(kira, "synthesize", side_effect=AssertionError("Unexpected resynthesis")):
                    replay = client.post("/v1/speech",headers=headers,json=sample)
                    self.assertEqual(replay.content,response.content)
                pcm = subprocess.run([
                    "ffmpeg","-v","error","-threads","1","-f","mp3","-i","pipe:0",
                    "-ar","24000","-ac","1","-f","s16le","pipe:1"
                ],input=response.content,capture_output=True,timeout=10,check=True)
                samples = array("h",pcm.stdout)
                self.assertGreater(len(samples),12000)
                self.assertGreater(max(map(abs,samples)),500)
                print(f"Speech {elapsed:.3f}s, {len(response.content)} bytes, {len(samples)/24000:.3f}s decoded")
