import base64
from io import BytesIO
from unittest import TestCase, mock
import os
from fastapi.testclient import TestClient
from PIL import Image
import kira

class AdapterTest(TestCase):
    def test_access_and_validation(self):
        client=TestClient(kira.app)
        token="s"*32
        headers={"Authorization":"Bearer "+token}
        with mock.patch.dict(os.environ, KIRA_INFERENCE_SECRET=token,KIRA_POCKET_ENABLED="true"):
            data={"voice":"marius","text":"hello","scope":"a"*64}
            self.assertEqual(client.post("/v1/speech",json=data).status_code,401)
            self.assertEqual(client.post("/v1/speech",headers=headers,json={**data,"voice":"https://invalid.test"}).status_code,422)
            with mock.patch.object(kira,"synthesize",return_value=b"clip") as engine:
                for _ in range(2):
                    self.assertEqual(client.post("/v1/speech",headers=headers,json=data).content,b"clip")
                engine.assert_called_once()
            page=BytesIO()
            Image.new("RGB",(20,20)).save(page,"JPEG")
            source={"mimeType":"image/jpeg","data":base64.b64encode(page.getvalue()).decode()}
            with mock.patch.object(kira,"model") as ocr:
                ocr.predict.return_value=[{"rec_texts":["First","Second"],"rec_scores":[.96,.91]}]
                self.assertEqual(client.post("/v1/ocr",headers=headers,json=source).json(),{"text":"First\nSecond"})
                ocr.predict.return_value=[{"rec_texts":["Unknown"],"rec_scores":[.35]}]
                self.assertEqual(client.post("/v1/ocr",headers=headers,json=source).status_code,422)

    def test_weak_academic_fields_cannot_be_hidden_by_a_high_average(self):
        page=BytesIO()
        Image.new("RGB",(64,64),"white").save(page,"JPEG")
        data=kira.Scan(mimeType="image/jpeg",data=base64.b64encode(page.getvalue()).decode())
        rows=["MAT 101"]*25+["4"]
        with mock.patch.object(kira,"model") as model:
            for scores in ([0.99]*25+[0.45], [0.99]*25, [0.99]*25+[float("nan")], [0.86]*26):
                model.predict.return_value=[{"rec_texts":rows,"rec_scores":scores}]
                with self.assertRaises(kira.HTTPException) as failure:
                    kira.ocr(data)
                self.assertEqual(failure.exception.status_code,422)

    def test_private_rust_request_and_audio_encoding(self):
        import httpx
        import shutil
        import wave
        if not shutil.which("ffmpeg"):
            self.skipTest("Install FFmpeg to verify MP3 encoding.")
        # A short, silent fixture exercises the real encoder without any user voice.
        wav=BytesIO()
        with wave.open(wav,"wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(24000)
            w.writeframes(bytes(24000))
        def reply(request):
            self.assertEqual(str(request.url),"http://127.0.0.1:8000/tts")
            self.assertNotIn("Authorization",request.headers)
            self.assertIn(b'name="voice_url"\r\n\r\nalba',request.content)
            self.assertIn(b'name="text"\r\n\r\nExam review',request.content)
            return httpx.Response(200,content=wav.getvalue())
        client=httpx.Client(transport=httpx.MockTransport(reply))
        with mock.patch.object(kira.httpx,"Client",return_value=client):
            clip=kira.synthesize("alba","Exam review")
        self.assertTrue(clip.startswith(b"ID3") or clip[:1]==b"\xff")
        self.assertGreater(len(clip),128)

class LocalChatTest(TestCase):
    def test_chat_is_private_and_locked_to_configured_model(self):
        token="s"*32
        auth={"Authorization":"Bearer "+token}
        client=TestClient(kira.app)
        turns={"messages":[{"role":"system","content":"Kira"},{"role":"user","content":"Explain CPU scheduling"}]}
        with mock.patch.dict(os.environ,KIRA_INFERENCE_SECRET=token,KIRA_OLLAMA_ENABLED="true",KIRA_OLLAMA_MODEL="qwen3:4b"), mock.patch.object(kira.httpx,"Client") as factory:
            post = factory.return_value.__enter__.return_value.post
            self.assertEqual(client.post("/v1/chat",json=turns).status_code,401)
            self.assertEqual(client.post("/v1/chat",headers=auth,json={**turns,"model":"x"}).status_code,422)
            post.return_value.json.return_value={"done":True,"message":{"content":"A ready queue holds runnable tasks."}}
            response=client.post("/v1/chat",headers=auth,json=turns)
            self.assertEqual(response.status_code,200)
            self.assertIn("ready queue",response.json()["text"])
            self.assertEqual(post.call_args.args[0],"http://127.0.0.1:11434/api/chat")
            self.assertEqual(post.call_args.kwargs["json"]["model"],"qwen3:4b")
            post.return_value.json.return_value={"done":True,"done_reason":"length","message":{"content":"half"}}
            self.assertEqual(client.post("/v1/chat",headers=auth,json=turns).status_code,502)
