"""Opt-in, local OCR check. A synthetic schedule is the only input."""
import base64
from io import BytesIO
import os
import secrets
from time import monotonic
from unittest import TestCase, mock, skipUnless

from fastapi.testclient import TestClient
from PIL import Image, ImageDraw, ImageFont
import kira


def timetable():
    page = Image.new("RGB", (860, 325), "white")
    pen = ImageDraw.Draw(page)
    font = ImageFont.load_default(size=32)
    pen.text((30, 18), "Engineering timetable", font=font, fill="black")
    for row, values in enumerate([
        ("Monday", "09:00", "MAT 101", "Hall A"),
        ("Tuesday", "11:30", "PHY 203", "Room 12"),
        ("Friday", "14:00", "ENG 205", "Lab 4"),
    ]):
        for x, value in zip((30,255,428,664),values):
            pen.text((x, 91 + 74*row), value, font=font, fill="black")
    buf = BytesIO()
    page.save(buf, "JPEG", quality=85)
    return {"mimeType":"image/jpeg","data":base64.b64encode(buf.getvalue()).decode()}


@skipUnless(os.environ.get("KIRA_PADDLE_MODEL_ROOT"), "Provision local PaddleOCR models first.")
class LocalPaddleTest(TestCase):
    def test_timetable(self):
        key = secrets.token_urlsafe(48)
        with mock.patch.dict(os.environ, KIRA_INFERENCE_SECRET=key, KIRA_PADDLE_ENABLED="true"):
            with TestClient(kira.app) as client:
                page = timetable()
                for _ in range(2):
                    started = monotonic()
                    response = client.post("/v1/ocr", headers={"Authorization":"Bearer "+key}, json=page)
                    elapsed = monotonic()-started
                    self.assertEqual(response.status_code,200)
                    text = response.json()["text"]
                    print(f"OCR {elapsed:.3f}s",repr(text))
                    normalized = "".join(text.lower().split())
                    for field in ["Monday","09:00","MAT101","HallA","Tuesday","11:30","PHY203",
                                  "Room12","Friday","14:00","ENG205","Lab4"]:
                        self.assertIn(field.lower(), normalized)
