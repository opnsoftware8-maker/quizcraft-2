export const FISH_SPEECH_CELL_1_INSTALL = `# Cell 1: เช็ค GPU + ติดตั้ง Fish Speech 1.5 (รองรับอังกฤษ & หลายภาษา) บน Google Colab T4
!nvidia-smi --query-gpu=name,memory.total --format=csv,noheader || echo "WARNING: เครื่องนี้ยังไม่ได้เชื่อมต่อ GPU จริง (เป็น CPU VM)"
import os
if not os.path.exists("/content/fish-speech"):
    !git clone -q https://github.com/fishaudio/fish-speech.git /content/fish-speech

!pip install -q -e /content/fish-speech --no-build-isolation
!pip install -q fastapi uvicorn python-multipart soundfile "huggingface_hub>=0.24" ormsgpack requests
!python3 -c "import subprocess, sys, torch; has_nv = subprocess.run(['nvidia-smi'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0; print('PyTorch:', torch.__version__, '| CUDA:', torch.cuda.is_available()); sys.exit(0 if (not has_nv or torch.cuda.is_available()) else 42)" || pip install -q --force-reinstall torch torchaudio --index-url https://download.pytorch.org/whl/cu124

from huggingface_hub import snapshot_download
ckpt_dir = "/content/fish-speech/checkpoints/fish-speech-1.5"
os.makedirs(ckpt_dir, exist_ok=True)
print("กำลังดาวน์โหลดโมเดล fishaudio/fish-speech-1.5 (ครั้งแรก ~1-2 นาที)...")
snapshot_download(repo_id="fishaudio/fish-speech-1.5", local_dir=ckpt_dir)

!wget -q https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -O /usr/local/bin/cloudflared
!chmod +x /usr/local/bin/cloudflared
print("ติดตั้ง Fish Speech 1.5 เรียบร้อย! ไปกดรัน Cell 2 ต่อได้เลย")`;

export const FISH_SPEECH_CELL_2_SERVER = `# Cell 2: เปิดเซิร์ฟเวอร์ Fish Speech 1.5 บน T4 GPU + แจกลิงก์นำกลับไปใส่เว็บ QuizCraft
import base64
import os
import re
import socket
import subprocess
import sys
import threading
import time
import urllib.request

import requests
import torch
import uvicorn
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response

HAS_CUDA = torch.cuda.is_available()
DEVICE_NAME = torch.cuda.get_device_name(0) if HAS_CUDA else "CPU (ช้ามาก/อาจหลุด)"
print(f"PyTorch: {torch.__version__} | CUDA พร้อมใช้: {HAS_CUDA} | อุปกรณ์: {DEVICE_NAME}")
if not HAS_CUDA:
    print("คำเตือน: ยังไม่ได้เปิด T4 GPU! ให้ไปที่ Runtime > Change runtime type > T4 GPU ก่อนรัน Cell 2")

FISH_DIR = "/content/fish-speech"
CKPT_DIR = f"{FISH_DIR}/checkpoints/fish-speech-1.5"
DECODER_PATH = f"{CKPT_DIR}/firefly-gan-vq-fsq-8x1024-21hz-generator.pth"
if not os.path.exists(DECODER_PATH):
    raise FileNotFoundError(f"ไม่พบไฟล์โมเดล {DECODER_PATH} กรุณารัน Cell 1 ให้เสร็จก่อน")

def find_free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]

fish_port = find_free_port()
bridge_port = find_free_port()

fish_cmd = [
    sys.executable,
    "tools/api_server.py",
    "--listen", f"127.0.0.1:{fish_port}",
    "--llama-checkpoint-path", CKPT_DIR,
    "--decoder-checkpoint-path", DECODER_PATH,
    "--decoder-config-name", "firefly_gan_vq",
]
if HAS_CUDA:
    fish_cmd.append("--half")

print(f"กำลังโหลดโมเดล Fish Speech 1.5 เข้าการ์ดจอ (พอร์ต {fish_port})...")
fish_env = os.environ.copy()
fish_env["PYTHONPATH"] = FISH_DIR
fish_proc = subprocess.Popen(
    fish_cmd,
    cwd=FISH_DIR,
    env=fish_env,
    stdout=subprocess.PIPE,
    stderr=subprocess.STDOUT,
    text=True,
    bufsize=1,
)

fish_logs = []
def _drain_fish_logs():
    for line in fish_proc.stdout:
        clean = line.strip()
        if clean:
            fish_logs.append(clean)
            if len(fish_logs) > 20:
                del fish_logs[0]
            if any(k in clean.lower() for k in ["uvicorn", "running", "loaded", "error", "traceback"]):
                print("[FishSpeech]", clean)

threading.Thread(target=_drain_fish_logs, daemon=True).start()

fish_ready = False
for _ in range(180):
    if fish_proc.poll() is not None:
        raise RuntimeError("Fish Speech api_server หยุดทำงาน:\\n" + "\\n".join(fish_logs))
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{fish_port}/v1/health", timeout=1.5) as resp:
            if resp.status == 200:
                fish_ready = True
                break
    except Exception:
        pass
    time.sleep(1.0)

if not fish_ready:
    raise RuntimeError("รอโหลด Fish Speech 1.5 นานเกินกำหนด:\\n" + "\\n".join(fish_logs))

print("โหลด Fish Speech 1.5 สำเร็จ! กำลังเปิด QuizCraft Bridge...")

try:
    import ormsgpack
except ImportError:
    ormsgpack = None

app = FastAPI(title="QuizCraft Fish Speech 1.5 Colab Bridge")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

_synth_lock = threading.Lock()

@app.get("/health")
def health():
    return {
        "ok": fish_proc.poll() is None,
        "engine": "fish-speech-1.5",
        "has_gpu": HAS_CUDA,
        "device": DEVICE_NAME,
        "loaded_models": ["fish-speech-1.5"],
    }

@app.post("/tts")
def synthesize_fish_tts(
    gen_text: str = Form(...),
    ref_text: str = Form(""),
    model: str = Form("v1"),
    speed: float = Form(1.0),
    step: int = Form(16),
    cfg: float = Form(2.0),
    ref_audio: UploadFile = File(...),
):
    text = re.sub(r"\\s+", " ", (gen_text or "")).strip()
    if not text:
        raise HTTPException(status_code=400, detail="ไม่มีข้อความสำหรับพากย์เสียง")

    audio_bytes = ref_audio.file.read()
    if not audio_bytes:
        raise HTTPException(status_code=400, detail="ไม่พบไฟล์เสียงตัวละครต้นแบบ")

    clean_ref_text = re.sub(r"\\s+", " ", (ref_text or "")).strip()
    payload = {
        "text": text,
        "format": "wav",
        "normalize": True,
        "streaming": False,
        "chunk_length": 200,
        "max_new_tokens": 1024,
        "top_p": 0.7,
        "repetition_penalty": 1.2,
        "temperature": 0.7,
        "references": [
            {
                "audio": audio_bytes if ormsgpack else base64.b64encode(audio_bytes).decode("ascii"),
                "text": clean_ref_text,
            }
        ],
    }

    with _synth_lock:
        t0 = time.time()
        print(f"[FishSpeech] กำลังสร้างเสียง ({len(text)} ตัวอักษร)...")
        if ormsgpack is not None:
            resp = requests.post(
                f"http://127.0.0.1:{fish_port}/v1/tts",
                data=ormsgpack.packb(payload),
                headers={"Content-Type": "application/msgpack"},
                timeout=120,
            )
        else:
            resp = requests.post(
                f"http://127.0.0.1:{fish_port}/v1/tts",
                json=payload,
                timeout=120,
            )

        if resp.status_code != 200 or not resp.content:
            raise HTTPException(
                status_code=502,
                detail=f"Fish Speech ตอบกลับ {resp.status_code}: {resp.text[:200]}",
            )
        print(f"[FishSpeech] เสร็จใน {time.time() - t0:.1f}s ({len(resp.content) // 1024} KB)")
        return Response(content=resp.content, media_type="audio/wav")

def run_bridge():
    uvicorn.run(app, host="127.0.0.1", port=bridge_port, log_level="warning")

threading.Thread(target=run_bridge, daemon=True).start()

bridge_ready = False
for _ in range(30):
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{bridge_port}/health", timeout=1) as resp:
            if resp.status == 200:
                bridge_ready = True
                break
    except Exception:
        time.sleep(0.5)

if not bridge_ready:
    raise RuntimeError(f"เซิร์ฟเวอร์ Bridge บนพอร์ต {bridge_port} ไม่ตอบสนอง")

tunnel_proc = subprocess.Popen(
    ["cloudflared", "tunnel", "--url", f"http://127.0.0.1:{bridge_port}", "--no-autoupdate"],
    stdout=subprocess.PIPE,
    stderr=subprocess.STDOUT,
    text=True,
    bufsize=1,
)

printed_url = False
recent_logs = []
print(f"กำลังเปิดลิงก์เชื่อมต่อ Cloudflare Tunnel (พอร์ต {bridge_port})...")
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
        print("Fish Speech 1.5 พร้อมใช้งานแล้ว! คัดลอก URL ด้านล่างไปวางในเว็บ QuizCraft:")
        print(url)
        print("=" * 60 + "\\n")
        print("(เปิดหน้านี้ทิ้งไว้ห้ามกดหยุดหรือพับหน้าจอระหว่างใช้งานพากย์เสียง)")

if not printed_url:
    print("ไม่สามารถเปิดลิงก์ Cloudflare Tunnel ได้ Log ล่าสุด:")
    print("\\n".join(recent_logs))
`;
