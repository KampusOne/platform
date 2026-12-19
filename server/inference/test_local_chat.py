"""Opt-in smoke check against a running local Ollama process. Uses no student data."""
from unittest import TestCase, skipUnless, mock
import os
import secrets
import kira
from fastapi.testclient import TestClient

@skipUnless(os.getenv('KIRA_TEST_LOCAL_CHAT')=='true','Requires a provisioned Ollama host')
class LocalChatSmoke(TestCase):
    def test_model(self):
        token=secrets.token_hex(32)
        with mock.patch.dict(os.environ,KIRA_INFERENCE_SECRET=token,KIRA_OLLAMA_ENABLED="true"):
            with TestClient(kira.app) as client:
                result=client.post("/v1/chat",headers={"Authorization":"Bearer "+token},json={"messages":[
                    {"role":"system","content":"You are Kira. Keep the answer under two sentences."},
                    {"role":"user","content":"What does CPU stand for?"}
                ]})
                self.assertEqual(result.status_code,200)
                self.assertIn("central processing unit",result.json()["text"].casefold())
                self.assertEqual(result.headers.get("cache-control"),"private, no-store")
