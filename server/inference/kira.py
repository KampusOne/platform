"""Private adapter. Only expose these routes to the authenticated Worker."""
from base64 import b64decode
from hashlib import sha256
from io import BytesIO
import os
import math
import re
from secrets import compare_digest
from pathlib import Path
import subprocess
import threading
from time import monotonic
from typing import Literal
from contextlib import asynccontextmanager

import httpx
import numpy as np
from PIL import Image, ImageOps
from fastapi import FastAPI, Request, Response, HTTPException
from fastapi.responses import JSONResponse
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, Field, ConfigDict

ocr_lock, speech_lock = threading.Lock(), threading.Lock()
# Only compressed audio is cached in memory. No page image, text or student ID.
clips = {}
model = None

@asynccontextmanager
async def lifespan(app):
    global model
    if len(os.environ.get("KIRA_INFERENCE_SECRET","")) < 32:
        raise RuntimeError("Configure a private inference secret.")
    if os.environ.get("KIRA_PADDLE_ENABLED") == "true":
        det, rec = "PP-OCRv5_mobile_det", "en_PP-OCRv5_mobile_rec"
        options = {}
        root = os.environ.get("KIRA_PADDLE_MODEL_ROOT")
        if root:
            # An explicitly provisioned host must never fall back to downloading models.
            for kind, name in [("detection",det),("recognition",rec)]:
                folder = Path(root) / (name + "_infer")
                if not all((folder / file).is_file() for file in
                           ["inference.pdiparams","inference.json","inference.yml"]):
                    raise RuntimeError("Missing local PaddleOCR " + kind + " model files.")
                options["text_" + kind + "_model_dir"] = str(folder)
            os.environ["PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK"] = "True"
        # Limit detector work and cached oneDNN primitives on a CPU host.
        # Recognition crops still come from the original higher-resolution pixels.
        edge = int(os.getenv("KIRA_PADDLE_DETECTOR_EDGE","640"))
        if edge not in (640,896,1280):
            raise RuntimeError("Set KIRA_PADDLE_DETECTOR_EDGE to 640, 896 or 1280.")
        os.environ.setdefault("DNNL_PRIMITIVE_CACHE_CAPACITY","64")
        from paddleocr import PaddleOCR
        model = PaddleOCR(device="cpu", cpu_threads=1, mkldnn_cache_capacity=2,
                          enable_mkldnn=os.getenv("KIRA_PADDLE_ONEDNN","true")=="true",
                          text_detection_model_name=det, text_recognition_model_name=rec,
                          text_recognition_batch_size=6,
                          text_det_limit_side_len=edge, text_det_limit_type="max",
                          use_doc_orientation_classify=False, use_doc_unwarping=False,
                          use_textline_orientation=False, **options)
    try:
        yield
    finally:
        model = None
        clips.clear()

app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

@app.middleware("http")
async def authenticate(request: Request, call_next):
    token = os.environ.get("KIRA_INFERENCE_SECRET","")
    if len(token)<32 or not compare_digest(request.headers.get("Authorization","").encode(), ("Bearer "+token).encode()):
        return Response(status_code=401)
    if request.method!="POST":
        return Response(status_code=405)
    # Configure the reverse proxy to enforce the same limits on streamed requests.
    limit=11_186_000 if request.url.path=="/v1/ocr" else 48_000 if request.url.path=="/v1/chat" else 10000
    length=request.headers.get("Content-Length","")
    if not length.isdecimal() or len(length)>9 or int(length)>limit:
        return Response(status_code=413)
    response=await call_next(request)
    response.headers["Cache-Control"]="private, no-store"
    return response

@app.exception_handler(RequestValidationError)
async def invalid(request, exc):
    return Response(status_code=422)

class Scan(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mimeType: Literal["image/jpeg","image/webp","image/png"]
    data: str = Field(min_length=12, max_length=11_185_000)

class Speech(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(min_length=1,max_length=800)
    voice: Literal["alba","marius"]
    scope: str = Field(pattern="^[0-9a-f]{64}$")

@app.post("/v1/ocr")
def ocr(item:Scan):
    if model is None or not ocr_lock.acquire(timeout=2):
        raise HTTPException(503)
    try:
        with Image.open(BytesIO(b64decode(item.data,validate=True)), formats=("JPEG","PNG","WEBP")) as page:
            if page.width*page.height>18_000_000 or Image.MIME[page.format]!=item.mimeType:
                raise HTTPException(422)
            upright=ImageOps.exif_transpose(page).convert("RGB")
            upright.thumbnail((2400,3000))
            pixels=np.ascontiguousarray(np.asarray(upright)[:,:,::-1])
        result=next(iter(model.predict(input=pixels)))
        # Low confidence pages fall back to the configured vision reader.
        scores=[float(score) for score in result["rec_scores"]]
        lines=list(result["rec_texts"])
        if (not scores or len(scores)!=len(lines) or
            any(not math.isfinite(score) or not 0.60<=score<=1.0 for score in scores) or
            sum(scores)/len(scores)<0.87):
            raise HTTPException(422)
        text="\n".join(lines).strip()
        if not text or len(text)>45000:
            raise HTTPException(422)
        return {"text":text}
    except HTTPException:
        raise
    except Exception:
        return Response(status_code=422)
    finally:
        ocr_lock.release()

def synthesize(voice,text):
    # The Rust server is bound to loopback only. Never accept paths, URLs,
    # user audio or inference options in the voice field.
    deadline=monotonic()+50
    with httpx.Client(timeout=50.0, trust_env=False) as client:
        with client.stream("POST","http://127.0.0.1:8000/tts",
                           files={"text":(None,text),"voice_url":(None,voice)}) as r:
            r.raise_for_status()
            wav=bytearray()
            for chunk in r.iter_bytes():
                if monotonic()>deadline or len(wav)+len(chunk)>9_600_000:
                    raise ValueError("clip exceeds limit")
                wav.extend(chunk)
    if not wav.startswith(b"RIFF") or len(wav)<48:
        raise ValueError("empty voice")
    clip=subprocess.run(["ffmpeg","-v","error","-f","wav","-i","pipe:0","-ac","1","-ar","24000",
                         "-b:a","56k","-f","mp3","pipe:1"],input=bytes(wav),stdout=subprocess.PIPE,
                         stderr=subprocess.DEVNULL,check=True,timeout=10).stdout
    if len(clip)<128 or len(clip)>1_400_000:
        raise ValueError("invalid clip size")
    return clip

@app.post("/v1/speech")
def speech(item:Speech):
    if os.getenv("KIRA_POCKET_ENABLED")!="true" or not speech_lock.acquire(timeout=6):
        raise HTTPException(503)
    try:
        now=monotonic()
        for name in list(clips):
            if clips[name][0]<now: del clips[name]
        key=sha256((item.scope+item.voice+item.text).encode()).digest()
        if key not in clips:
            if len(clips)>=48: del clips[next(iter(clips))]
            clips[key]=(now+300,synthesize(item.voice,item.text))
        return Response(clips[key][1],media_type="audio/mpeg")
    except Exception:
        return Response(status_code=503)
    finally:
        speech_lock.release()

# A single local model is chosen by the host operator. The Worker cannot
# cause model downloads, change network destinations, or supply executable tools.
chat_slots = threading.BoundedSemaphore(2)

class Turn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    role: Literal["system","user","assistant"]
    content: str = Field(min_length=1, max_length=32000)

class Chat(BaseModel):
    model_config = ConfigDict(extra="forbid")
    messages: list[Turn] = Field(min_length=2, max_length=26)

@app.post("/v1/chat")
def chat(item:Chat):
    name = os.getenv("KIRA_OLLAMA_MODEL","")
    if (os.getenv("KIRA_OLLAMA_ENABLED")!="true" or
        not re.fullmatch(r"[A-Za-z0-9._-]{1,80}:[A-Za-z0-9._-]{1,60}",name) or
        "cloud" in name.lower()):
        raise HTTPException(503)
    if (item.messages[0].role!="system" or item.messages[-1].role!="user" or
        any(turn.role=="system" for turn in item.messages[1:])):
        raise HTTPException(422)
    if not chat_slots.acquire(blocking=False):
        raise HTTPException(503)
    try:
        payload={"model":name, "messages":[t.model_dump() for t in item.messages],
                 "stream":False,"think":False,"keep_alive":"5m",
                 "options":{"temperature":0.25,"num_ctx":16384,"num_predict":2048}}
        with httpx.Client(timeout=httpx.Timeout(15,connect=1),trust_env=False,follow_redirects=False) as client:
            response=client.post("http://127.0.0.1:11434/api/chat",json=payload)
            response.raise_for_status()
            data=response.json()
        message=data.get("message") or {}
        answer=message.get("content")
        if (data.get("done") is not True or data.get("done_reason")=="length" or
            message.get("tool_calls") or not isinstance(answer,str) or not answer.strip() or len(answer)>24000):
            raise HTTPException(502)
        return {"text":answer.strip()}
    except (httpx.HTTPError,ValueError,AttributeError):
        raise HTTPException(503) from None
    finally:
        chat_slots.release()
