export const FISH_SPEECH_CELL_1_INSTALL = `# Cell 1: เช็ค GPU + ติดตั้ง Fish Speech v1.5.1 (รองรับอังกฤษ & หลายภาษา) บน Google Colab T4
!nvidia-smi --query-gpu=name,memory.total --format=csv,noheader || echo "WARNING: เครื่องนี้ยังไม่ได้เชื่อมต่อ GPU จริง (เป็น CPU VM)"

import os
import shutil
import subprocess
import sys

FISH_DIR = "/content/fish-speech"
CFG_CHECK = f"{FISH_DIR}/fish_speech/configs/firefly_gan_vq.yaml"

# ถ้ามีโฟลเดอร์เก่าที่โคลนผิดเวอร์ชัน (เช่น main/v3.0) ให้ลบทิ้งแล้วโคลน v1.5.1 ใหม่
if os.path.exists(FISH_DIR) and not os.path.exists(CFG_CHECK):
    print("พบโฟลเดอร์ fish-speech เวอร์ชันเก่า/ไม่ตรงรุ่น กำลังล้างเพื่อโคลน v1.5.1 ใหม่...")
    shutil.rmtree(FISH_DIR, ignore_errors=True)

if not os.path.exists(FISH_DIR):
    print("กำลังโคลนโค้ด Fish Speech v1.5.1...")
    subprocess.run(
        [
            "git",
            "clone",
            "-q",
            "--branch",
            "v1.5.1",
            "--depth",
            "1",
            "https://github.com/fishaudio/fish-speech.git",
            FISH_DIR,
        ],
        check=True,
    )

# ตรวจสอบ PyTorch CUDA (คงของ Colab ไว้ถ้ามี CUDA พร้อมอยู่แล้ว)
!python3 -c "import subprocess, sys, torch; has_nv = subprocess.run(['nvidia-smi'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0; print('PyTorch:', torch.__version__, '| CUDA:', torch.cuda.is_available()); sys.exit(0 if (not has_nv or torch.cuda.is_available()) else 42)" || pip install -q --force-reinstall torch torchaudio --index-url https://download.pytorch.org/whl/cu124

# ติดตั้งแบบ --no-deps เพื่อไม่ให้แพ็กเกจ training/pyaudio/numpy เก่าตีกับ Colab
!pip install -q --no-deps -e /content/fish-speech
!pip install -q hydra-core omegaconf einops "einx[torch]==0.2.2" "vector_quantize_pytorch==1.14.24" loralib loguru pyrootutils natsort soundfile safetensors tiktoken cachetools "transformers>=4.45.2" "huggingface_hub>=0.24" "lightning>=2.1.0" "pytorch-lightning>=2.1.0" rich fastapi uvicorn python-multipart requests

from huggingface_hub import snapshot_download
ckpt_dir = f"{FISH_DIR}/checkpoints/fish-speech-1.5"
os.makedirs(ckpt_dir, exist_ok=True)
print("กำลังดาวน์โหลดโมเดล fishaudio/fish-speech-1.5 (ครั้งแรก ~1-2 นาที)...")
snapshot_download(repo_id="fishaudio/fish-speech-1.5", local_dir=ckpt_dir)

required_files = [
    "config.json",
    "model.pth",
    "tokenizer.tiktoken",
    "firefly-gan-vq-fsq-8x1024-21hz-generator.pth",
]
for fname in required_files:
    fpath = os.path.join(ckpt_dir, fname)
    if not os.path.exists(fpath):
        raise FileNotFoundError(f"ดาวน์โหลดไฟล์โมเดลไม่ครบ: ไม่พบ {fpath}")

!wget -q https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -O /usr/local/bin/cloudflared
!chmod +x /usr/local/bin/cloudflared

# ทดสอบ import ให้ชัวร์ใน Cell 1 ทันที
if FISH_DIR not in sys.path:
    sys.path.insert(0, FISH_DIR)
os.chdir(FISH_DIR)
from fish_speech.inference_engine import TTSInferenceEngine  # noqa: F401
from fish_speech.models.text2semantic.inference import launch_thread_safe_queue  # noqa: F401
from fish_speech.models.vqgan.inference import load_model as load_decoder_model  # noqa: F401
print("ติดตั้งและตรวจสอบ Fish Speech v1.5.1 สำเร็จ! ไปกดรัน Cell 2 ต่อได้เลย")`;

export const FISH_SPEECH_CELL_2_SERVER = `# Cell 2: โหลด Fish Speech v1.5.1 เข้า T4 GPU + เปิดลิงก์นำกลับไปใส่เว็บ QuizCraft
import io
import os
import re
import socket
import subprocess
import sys
import threading
import time
import urllib.request

FISH_DIR = "/content/fish-speech"
CKPT_DIR = f"{FISH_DIR}/checkpoints/fish-speech-1.5"
DECODER_PATH = f"{CKPT_DIR}/firefly-gan-vq-fsq-8x1024-21hz-generator.pth"
LLAMA_PATH = f"{CKPT_DIR}/model.pth"

if not os.path.exists(f"{FISH_DIR}/fish_speech/configs/firefly_gan_vq.yaml"):
    raise FileNotFoundError("ไม่พบโค้ด Fish Speech v1.5.1 กรุณากดรัน Cell 1 ใหม่อีกครั้ง")
if not os.path.exists(DECODER_PATH) or not os.path.exists(LLAMA_PATH):
    raise FileNotFoundError(f"ไม่พบไฟล์โมเดลใน {CKPT_DIR} กรุณารัน Cell 1 ให้เสร็จก่อน")

if FISH_DIR not in sys.path:
    sys.path.insert(0, FISH_DIR)
os.chdir(FISH_DIR)

import numpy as np
import soundfile as sf
import torch
import torchaudio
import uvicorn
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response

# รองรับ TorchAudio รุ่นใหม่ที่ถอด list_audio_backends ออก
if not hasattr(torchaudio, "list_audio_backends"):
    torchaudio.list_audio_backends = lambda: ["soundfile"]

from fish_speech.inference_engine import TTSInferenceEngine
from fish_speech.models.text2semantic.inference import launch_thread_safe_queue
from fish_speech.models.vqgan.inference import load_model as load_decoder_model
from fish_speech.utils.schema import ServeReferenceAudio, ServeTTSRequest

HAS_CUDA = torch.cuda.is_available()
DEVICE = "cuda" if HAS_CUDA else "cpu"
PRECISION = torch.half if HAS_CUDA else torch.float32
DEVICE_NAME = torch.cuda.get_device_name(0) if HAS_CUDA else "CPU (ช้ามาก/อาจหลุด)"
print(f"PyTorch: {torch.__version__} | CUDA พร้อมใช้: {HAS_CUDA} | อุปกรณ์: {DEVICE_NAME}")
if not HAS_CUDA:
    print("คำเตือน: ยังไม่ได้เปิด T4 GPU! ให้ไปที่ Runtime > Change runtime type > T4 GPU ก่อนรัน Cell 2")

class QuizCraftFishEngine(TTSInferenceEngine):
    def load_audio(self, reference_audio, sr):
        if isinstance(reference_audio, (bytes, bytearray)):
            data, orig_sr = sf.read(io.BytesIO(reference_audio), dtype="float32", always_2d=True)
        else:
            data, orig_sr = sf.read(str(reference_audio), dtype="float32", always_2d=True)
        mono = data.mean(axis=1)
        waveform = torch.from_numpy(mono).unsqueeze(0)
        if orig_sr != sr:
            waveform = torchaudio.functional.resample(waveform, orig_sr, sr)
        return waveform.squeeze(0).cpu().numpy().astype(np.float32)

print("กำลังโหลดโมเดล Fish Speech 1.5 (LLaMA + Firefly VQ)...")
t_load = time.time()
llama_queue = launch_thread_safe_queue(
    checkpoint_path=CKPT_DIR,
    device=DEVICE,
    precision=PRECISION,
    compile=False,
)
decoder_model = load_decoder_model(
    config_name="firefly_gan_vq",
    checkpoint_path=DECODER_PATH,
    device=DEVICE,
)
fish_engine = QuizCraftFishEngine(
    llama_queue=llama_queue,
    decoder_model=decoder_model,
    precision=PRECISION,
    compile=False,
)
print(f"โหลดโมเดล Fish Speech 1.5 เสร็จใน {time.time() - t_load:.1f}s! กำลังอุ่นเครื่อง...")

# อุ่นเครื่อง 1 ครั้งเพื่อให้การพากย์ครั้งแรกตอบสนองเร็วที่สุด
warmup_req = ServeTTSRequest(
    text="Hello.",
    references=[],
    reference_id=None,
    max_new_tokens=256,
    chunk_length=200,
    top_p=0.7,
    repetition_penalty=1.2,
    temperature=0.7,
    format="wav",
    normalize=True,
    streaming=False,
    use_memory_cache="off",
)
for _res in fish_engine.inference(warmup_req):
    if _res.code == "error":
        raise RuntimeError(f"Fish Speech อุ่นเครื่องไม่ผ่าน: {_res.error}")
print("อุ่นเครื่อง Fish Speech 1.5 พร้อมใช้งานแล้ว!")

app = FastAPI(title="QuizCraft Fish Speech 1.5 Colab Server")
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
        "ok": True,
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
    req = ServeTTSRequest(
        text=text,
        format="wav",
        normalize=True,
        streaming=False,
        chunk_length=200,
        max_new_tokens=1024,
        top_p=0.7,
        repetition_penalty=1.2,
        temperature=0.7,
        use_memory_cache="off",
        references=[ServeReferenceAudio(audio=audio_bytes, text=clean_ref_text)],
    )

    with _synth_lock:
        t0 = time.time()
        print(f"[FishSpeech] กำลังสร้างเสียง ({len(text)} ตัวอักษร)...")
        sample_rate = 44100
        audio_np = None
        for res in fish_engine.inference(req):
            if res.code == "error":
                raise HTTPException(status_code=500, detail=f"Fish Speech ผิดพลาด: {res.error}")
            if res.code == "final" and res.audio is not None:
                sample_rate, audio_np = res.audio
                break

        if audio_np is None or len(audio_np) == 0:
            raise HTTPException(status_code=500, detail="ไม่สามารถสร้างเสียงพูดจากข้อความนี้ได้")

        buf = io.BytesIO()
        sf.write(buf, np.asarray(audio_np, dtype=np.float32), int(sample_rate), format="WAV", subtype="PCM_16")
        wav_bytes = buf.getvalue()
        print(f"[FishSpeech] เสร็จใน {time.time() - t0:.1f}s ({len(wav_bytes) // 1024} KB)")
        return Response(content=wav_bytes, media_type="audio/wav")

def find_free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]

api_port = find_free_port()

def run_api():
    uvicorn.run(app, host="127.0.0.1", port=api_port, log_level="warning")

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
        print("Fish Speech 1.5 พร้อมใช้งานแล้ว! คัดลอก URL ด้านล่างไปวางในเว็บ QuizCraft:")
        print(url)
        print("=" * 60 + "\\n")
        print("(เปิดหน้านี้ทิ้งไว้ห้ามกดหยุดหรือพับหน้าจอระหว่างใช้งานพากย์เสียง)")

if not printed_url:
    print("ไม่สามารถเปิดลิงก์ Cloudflare Tunnel ได้ Log ล่าสุด:")
    print("\\n".join(recent_logs))
`;
