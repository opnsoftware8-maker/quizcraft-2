export const COLAB_CELL_1_INSTALL = `# Cell 1: ติดตั้ง F5-TTS-THAI และตัวเปิดลิงก์ฟรี (รันครั้งเดียวตอนเปิด Colab)
!pip install -q f5-tts-th fastapi uvicorn python-multipart soundfile
!wget -q https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -O /usr/local/bin/cloudflared
!chmod +x /usr/local/bin/cloudflared
print("ติดตั้งเรียบร้อย! หากมี error เรื่อง numpy ให้กด Runtime > Restart session แล้วไปรัน Cell 2 ได้เลย")`;

export const COLAB_CELL_2_SERVER = `# Cell 2: เปิดเซิร์ฟเวอร์พากย์เสียงภาษาไทย F5-TTS-THAI + แจกลิงก์นำกลับไปใส่เว็บ QuizCraft
import io
import os
import re
import subprocess
import tempfile
import threading
import time
import numpy as np

# ป้องกัน AttributeError: module 'numpy' has no attribute '_no_nep50_warning' บน Colab Python 3.13
if not hasattr(np, "_no_nep50_warning"):
    def _no_nep50_warning_shim(*args, **kwargs):
        def _decorator(obj):
            return obj
        return _decorator
    np._no_nep50_warning = _no_nep50_warning_shim

import soundfile as sf
import uvicorn
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from f5_tts_th.tts import TTS

app = FastAPI(title="QuizCraft F5-TTS-THAI Colab Bridge")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

_model_lock = threading.Lock()
_models = {}

def get_tts_model(version: str = "v1"):
    ver = "v2" if str(version).strip().lower() == "v2" else "v1"
    with _model_lock:
        if ver not in _models:
            print(f"กำลังโหลดโมเดล F5-TTS-THAI ({ver})...")
            _models[ver] = TTS(model=ver)
            print(f"โหลดโมเดล {ver} เสร็จแล้ว!")
        return _models[ver]

def split_thai_chunks(text: str, max_len: int = 170):
    clean = re.sub(r"\\s+", " ", (text or "")).strip()
    if not clean:
        return []
    raw_lines = [p.strip() for p in re.split(r"[\\n;!?]+", clean) if p.strip()]
    chunks = []
    for seg in raw_lines:
        if len(seg) <= max_len:
            chunks.append(seg)
            continue
        words = seg.split(" ")
        buf = ""
        for w in words:
            candidate = f"{buf} {w}".strip() if buf else w
            if len(candidate) <= max_len:
                buf = candidate
            else:
                if buf:
                    chunks.append(buf)
                if len(w) > max_len:
                    for i in range(0, len(w), max_len):
                        chunks.append(w[i:i + max_len])
                    buf = ""
                else:
                    buf = w
        if buf:
            chunks.append(buf)
    return chunks

# โหลด v1 รอไว้ทันทีตอนเริ่ม
get_tts_model("v1")

@app.get("/health")
def health():
    return {
        "ok": True,
        "engine": "f5-tts-th",
        "loaded_models": list(_models.keys()),
    }

@app.post("/tts")
async def synthesize_thai_tts(
    gen_text: str = Form(...),
    ref_text: str = Form(""),
    model: str = Form("v1"),
    speed: float = Form(0.95),
    step: int = Form(28),
    cfg: float = Form(2.0),
    ref_audio: UploadFile = File(...),
):
    chunks = split_thai_chunks(gen_text, max_len=170)
    if not chunks:
        raise HTTPException(status_code=400, detail="ไม่มีข้อความภาษาไทยสำหรับพากย์เสียง")

    audio_bytes = await ref_audio.read()
    if not audio_bytes:
        raise HTTPException(status_code=400, detail="ไม่พบไฟล์เสียงตัวละครต้นแบบ")

    safe_speed = max(0.6, min(1.3, float(speed)))
    safe_step = max(12, min(48, int(step)))
    safe_cfg = max(1.0, min(4.0, float(cfg)))

    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        tmp.write(audio_bytes)
        tmp_path = tmp.name

    try:
        tts = get_tts_model(model)
        pieces = []
        pause = np.zeros(int(24000 * 0.14), dtype=np.float32)

        with _model_lock:
            for idx, chunk in enumerate(chunks):
                wav = tts.infer(
                    ref_audio=tmp_path,
                    ref_text=ref_text.strip(),
                    gen_text=chunk,
                    step=safe_step,
                    cfg=safe_cfg,
                    speed=safe_speed,
                )
                arr = np.asarray(wav, dtype=np.float32).flatten()
                if arr.size > 0:
                    pieces.append(arr)
                    if idx < len(chunks) - 1:
                        pieces.append(pause)

        if not pieces:
            raise HTTPException(status_code=500, detail="ไม่สามารถสังเคราะห์เสียงได้")

        full_wav = np.concatenate(pieces)
        out_buf = io.BytesIO()
        sf.write(out_buf, full_wav, 24000, format="WAV")
        return Response(content=out_buf.getvalue(), media_type="audio/wav")
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)

def run_api():
    uvicorn.run(app, host="127.0.0.1", port=8000, log_level="warning")

threading.Thread(target=run_api, daemon=True).start()
time.sleep(2)

tunnel_proc = subprocess.Popen(
    ["cloudflared", "tunnel", "--url", "http://127.0.0.1:8000", "--no-autoupdate"],
    stdout=subprocess.PIPE,
    stderr=subprocess.STDOUT,
    text=True,
    bufsize=1,
)

printed_url = False
print("กำลังเปิดลิงก์เชื่อมต่อ Cloudflare Tunnel...")
for line in tunnel_proc.stdout:
    m = re.search(r"https://[a-zA-Z0-9-]+\\.trycloudflare\\.com", line)
    if m and not printed_url:
        printed_url = True
        url = m.group(0)
        print("\\n" + "=" * 60)
        print("พร้อมใช้งานแล้ว! คัดลอก URL ด้านล่างไปวางในเว็บ QuizCraft:")
        print(url)
        print("=" * 60 + "\\n")
        print("(เปิดหน้านี้ทิ้งไว้ห้ามกดหยุดระหว่างใช้งานพากย์เสียง)")
`;
