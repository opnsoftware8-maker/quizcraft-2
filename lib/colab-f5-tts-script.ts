export const COLAB_CELL_1_INSTALL = `# Cell 1: เช็ค GPU + ติดตั้ง F5-TTS-THAI แบบไม่ทับ PyTorch/CUDA ของ Colab
!nvidia-smi --query-gpu=name,memory.total --format=csv,noheader || echo "WARNING: เครื่องนี้ยังไม่ได้เชื่อมต่อ GPU จริง (เป็น CPU VM)"
!pip install -q cached_path jieba pydub pypinyin soundfile torchdiffeq vocos "x_transformers>=1.31.14" pythainlp python-crfsuite ssg fastapi uvicorn python-multipart
!pip install -q --no-deps f5-tts-th
!python3 -c "import subprocess, sys, torch; has_nv = subprocess.run(['nvidia-smi'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0; print('PyTorch:', torch.__version__, '| CUDA:', torch.cuda.is_available()); sys.exit(0 if (not has_nv or torch.cuda.is_available()) else 42)" || pip install -q --force-reinstall torch torchaudio --index-url https://download.pytorch.org/whl/cu124
!wget -q https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -O /usr/local/bin/cloudflared
!chmod +x /usr/local/bin/cloudflared
print("ติดตั้งเรียบร้อย! ไปกดรัน Cell 2 ต่อได้เลย")`;

export const COLAB_CELL_2_SERVER = `# Cell 2: เปิดเซิร์ฟเวอร์พากย์เสียงภาษาไทย F5-TTS-THAI + แจกลิงก์นำกลับไปใส่เว็บ QuizCraft
import io
import os
import re
import socket
import subprocess
import tempfile
import threading
import time
import traceback
import urllib.request
import numpy as np

# ป้องกัน AttributeError: module 'numpy' has no attribute '_no_nep50_warning' บน Colab Python 3.13
if not hasattr(np, "_no_nep50_warning"):
    def _no_nep50_warning_shim(*args, **kwargs):
        def _decorator(obj):
            return obj
        return _decorator
    np._no_nep50_warning = _no_nep50_warning_shim

import soundfile as sf
import torch
import torchaudio
import uvicorn
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response

# ป้องกัน torchaudio.load พังจาก torchcodec/ffmpeg บน Colab Python 3.13
_orig_torchaudio_load = torchaudio.load
def _safe_torchaudio_load(uri, *args, **kwargs):
    try:
        return _orig_torchaudio_load(uri, *args, **kwargs)
    except Exception:
        data, sr = sf.read(uri, dtype="float32", always_2d=True)
        return torch.from_numpy(data.T.copy()), sr
torchaudio.load = _safe_torchaudio_load

from f5_tts_th.tts import TTS

HAS_CUDA = torch.cuda.is_available()
DEVICE_NAME = torch.cuda.get_device_name(0) if HAS_CUDA else "CPU (ช้ามาก/อาจหลุด)"
nv_check = subprocess.run(["nvidia-smi", "--query-gpu=name", "--format=csv,noheader"], capture_output=True, text=True)
print(f"PyTorch: {torch.__version__} | CUDA พร้อมใช้: {HAS_CUDA} | การ์ดจอระบบ: {nv_check.stdout.strip() or 'ไม่พบการ์ดจอใน VM นี้'}")
print(f"อุปกรณ์ประมวลผล: {DEVICE_NAME}")
if not HAS_CUDA:
    print("คำเตือน: ยังไม่ได้ใช้ GPU! ถ้าเลือก T4 GPU ไว้แล้วให้กดเมนู Runtime > Disconnect and delete runtime แล้วกด Connect ใหม่ (หรือโควตา GPU ฟรีวันนี้เต็ม)")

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

def split_thai_chunks(text: str, max_len: int = 120):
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
        "has_gpu": HAS_CUDA,
        "device": DEVICE_NAME,
        "loaded_models": list(_models.keys()),
    }

# ใช้ def (sync) เพื่อให้ FastAPI รันใน threadpool ไม่บล็อก event loop ของ /health และ Cloudflare Tunnel
@app.post("/tts")
def synthesize_thai_tts(
    gen_text: str = Form(...),
    ref_text: str = Form(""),
    model: str = Form("v1"),
    speed: float = Form(0.95),
    step: int = Form(20),
    cfg: float = Form(2.0),
    ref_audio: UploadFile = File(...),
):
    chunks = split_thai_chunks(gen_text, max_len=120)
    if not chunks:
        raise HTTPException(status_code=400, detail="ไม่มีข้อความภาษาไทยสำหรับพากย์เสียง")

    audio_bytes = ref_audio.file.read()
    if not audio_bytes:
        raise HTTPException(status_code=400, detail="ไม่พบไฟล์เสียงตัวละครต้นแบบ")

    safe_speed = max(0.6, min(1.3, float(speed)))
    safe_step = max(12, min(40, int(step)))
    safe_cfg = max(1.0, min(4.0, float(cfg)))

    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        tmp.write(audio_bytes)
        tmp_path = tmp.name

    try:
        tts = get_tts_model(model)
        pieces = []
        pause = np.zeros(int(24000 * 0.14), dtype=np.float32)

        with _model_lock:
            with torch.inference_mode():
                for idx, chunk in enumerate(chunks):
                    t0 = time.time()
                    print(f"[TTS] ท่อน {idx + 1}/{len(chunks)} ({len(chunk)} ตัวอักษร, step={safe_step})...")
                    wav = tts.infer(
                        ref_audio=tmp_path,
                        ref_text=ref_text.strip(),
                        gen_text=chunk,
                        step=safe_step,
                        cfg=safe_cfg,
                        speed=safe_speed,
                    )
                    if isinstance(wav, tuple):
                        wav = wav[0]
                    if hasattr(wav, "detach"):
                        wav = wav.detach().cpu().numpy()
                    arr = np.asarray(wav, dtype=np.float32).flatten()
                    if arr.size > 0:
                        pieces.append(arr)
                        if idx < len(chunks) - 1:
                            pieces.append(pause)
                    print(f"[TTS] ท่อน {idx + 1} เสร็จใน {time.time() - t0:.1f}s")
            if HAS_CUDA:
                torch.cuda.empty_cache()

        if not pieces:
            raise HTTPException(status_code=500, detail="ไม่สามารถสังเคราะห์เสียงได้")

        full_wav = np.concatenate(pieces)
        out_buf = io.BytesIO()
        sf.write(out_buf, full_wav, 24000, format="WAV")
        print(f"[TTS] เสร็จสมบูรณ์ ({len(full_wav) / 24000:.2f} วินาที)")
        return Response(content=out_buf.getvalue(), media_type="audio/wav")
    except HTTPException:
        raise
    except Exception as exc:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"F5-TTS infer error: {exc}")
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)

def find_free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]

api_port = find_free_port()

def run_api():
    uvicorn.run(app, host="127.0.0.1", port=api_port, log_level="info")

threading.Thread(target=run_api, daemon=True).start()

api_ready = False
for _ in range(30):
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{api_port}/health", timeout=1) as resp:
            if resp.status == 200:
                api_ready = True
                break
    except Exception:
        time.sleep(0.5)

if not api_ready:
    raise RuntimeError(f"เซิร์ฟเวอร์ FastAPI บนพอร์ต {api_port} ไม่ตอบสนอง")

tunnel_proc = subprocess.Popen(
    ["cloudflared", "tunnel", "--url", f"http://127.0.0.1:{api_port}", "--no-autoupdate"],
    stdout=subprocess.PIPE,
    stderr=subprocess.STDOUT,
    text=True,
    bufsize=1,
)

printed_url = False
recent_logs = []
print(f"กำลังเปิดลิงก์เชื่อมต่อ Cloudflare Tunnel (พอร์ต {api_port})...")
for line in tunnel_proc.stdout:
    clean_line = line.strip()
    if clean_line:
        recent_logs.append(clean_line)
        recent_logs = recent_logs[-12:]
    m = re.search(r"https://[a-zA-Z0-9-]+\\.trycloudflare\\.com", line)
    if m and not printed_url:
        printed_url = True
        url = m.group(0)
        time.sleep(2.5)
        print("\\n" + "=" * 60)
        print("พร้อมใช้งานแล้ว! คัดลอก URL ด้านล่างไปวางในเว็บ QuizCraft:")
        print(url)
        print("=" * 60 + "\\n")
        print("(เปิดหน้านี้ทิ้งไว้ห้ามกดหยุดหรือพับหน้าจอระหว่างใช้งานพากย์เสียง)")

if not printed_url:
    print("ไม่สามารถเปิดลิงก์ Cloudflare Tunnel ได้ Log ล่าสุด:")
    print("\\n".join(recent_logs))
`;
