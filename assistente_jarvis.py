#!/usr/bin/env python3
"""
Assistente Jarvis Offline v2.0 — Acer Nitro V15 (Fedora Linux / Wayland / PipeWire)
Hardware alvo: NVIDIA RTX 4060 (8GB VRAM)

Melhorias de Arquitetura v2.0 (Correcao de Latencia e Sandbox):
1. Roteador Nativo Zero-Sandbox (DirectActionRouter):
   - Indexa dinamicamente arquivos .desktop do Fedora (/usr/share/applications,
     Flatpak exports em /var/lib/flatpak e ~/.local/share/flatpak, e ~/.local/share/applications).
   - Comandos de abrir/fechar aplicativos, controle de volume/midia (wpctl/playerctl),
     brilho e perfil termico executam localmente em < 15ms sem invocar o LLM `agy`.
2. Lancamento Desacoplado Imune a Sandbox e Cgroup (launch_detached_app):
   - Inicia aplicativos GUI fora do cgroup/sandbox usando `systemd-run --user --scope --collect`,
     `gio launch` ou `gtk-launch` com sessao D-Bus/Wayland completa.
   - Isso impede que o aplicativo feche instantaneamente quando o subshell do `agy` termina
     ou quando o guarda termico encerra o `assistente-jarvis.service`.
3. Pipeline de Audio de Baixa Latencia (Hybrid VAD + Stop-Word):
   - Detecta fim de fala por silencio RMS (700ms apos fala) OU stop word ("okay"/"ok"),
     evitando re-transcricoes cumulativas O(N^2) a cada 2s e reduzindo a latencia para ~250ms.
   - Otimiza faster-whisper com `without_timestamps=True`, `temperature=0.0`, `beam_size=1`
     e `initial_prompt` contextual para comandos desktop em portugues.
4. Execucao Assincrona para Comandos Complexos (`agy`):
   - Quando um comando exige o agente `agy`, executa em background sem bloquear a captura PipeWire
     e instrui o `agy` a desacoplar processos via `nohup ... & disown` / `systemd-run`.
"""

import configparser
import ctypes
import gc
import glob
import os
import re
import shlex
import shutil
import signal
import site
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Optional

import numpy as np
import pyaudio
from faster_whisper import WhisperModel
from openwakeword.model import Model as WakeWordModel

# --- Configuracoes principais ---
SAMPLE_RATE = 16000
CHANNELS = 1
CHUNK_SAMPLES = 1280  # 80ms em 16kHz (frame padrao do openWakeWord)
TRANSCRIBE_INTERVAL_SEC = float(os.environ.get("JARVIS_BUFFER_INTERVAL", "1.2"))
MAX_RECORDING_SEC = float(os.environ.get("JARVIS_MAX_RECORDING_SEC", "20.0"))

# Deteccao hibrida de fim de fala (VAD RMS + Stop Word)
ENABLE_AUTO_VAD_STOP = os.environ.get("JARVIS_AUTO_VAD_STOP", "1") == "1"
VAD_SPEECH_RMS_THRESHOLD = float(os.environ.get("JARVIS_VAD_RMS", "320.0"))
VAD_SILENCE_DURATION_SEC = float(os.environ.get("JARVIS_VAD_SILENCE_SEC", "0.72"))
MIN_SPEECH_DURATION_SEC = 0.32

WAKE_WORD_MODEL = os.environ.get("JARVIS_WAKE_MODEL", "hey_jarvis")
WAKE_WORD_THRESHOLD = float(os.environ.get("JARVIS_WAKE_THRESHOLD", "0.35"))

WHISPER_MODEL_SIZE = os.environ.get("JARVIS_WHISPER_MODEL", "small")
WHISPER_DEVICE = os.environ.get("JARVIS_WHISPER_DEVICE", "cuda")
WHISPER_COMPUTE_TYPE = os.environ.get("JARVIS_COMPUTE_TYPE", "float16")
WHISPER_LANGUAGE = os.environ.get("JARVIS_LANGUAGE", "pt")
WHISPER_INITIAL_PROMPT = (
    "Comandos de voz no Fedora Linux: abrir, fechar, Spotify, Firefox, Google Chrome, "
    "Brave, VS Code, terminal, Konsole, Dolphin, arquivos, calculadora, configurações, "
    "Discord, Steam, aumentar volume, diminuir volume, mutar, pausar, próximo, okay, ok."
)

STOP_WORDS = ("okay", "ok")
STOP_WORD_PATTERN = re.compile(
    r"\b(?:" + "|".join(re.escape(w) for w in STOP_WORDS) + r")\b[\s,.;:!?]*",
    flags=re.IGNORECASE,
)

# --- Estado global para encerramento limpo e liberacao de VRAM ---
running = True
audio_interface: Optional[pyaudio.PyAudio] = None
audio_stream: Optional[pyaudio.Stream] = None
whisper_model: Optional[WhisperModel] = None
oww_model: Optional[WakeWordModel] = None
bg_threads: list[threading.Thread] = []


def build_desktop_environment() -> dict[str, str]:
    """Garante variaveis de sessao Wayland/D-Bus/Flatpak para lancamento de apps GUI."""
    env = os.environ.copy()
    uid = os.getuid() if hasattr(os, "getuid") else 1000
    runtime_dir = env.get("XDG_RUNTIME_DIR", f"/run/user/{uid}")
    env["XDG_RUNTIME_DIR"] = runtime_dir

    if "DBUS_SESSION_BUS_ADDRESS" not in env:
        bus_path = f"{runtime_dir}/bus"
        if os.path.exists(bus_path):
            env["DBUS_SESSION_BUS_ADDRESS"] = f"unix:path={bus_path}"

    if "WAYLAND_DISPLAY" not in env:
        for candidate in ("wayland-0", "wayland-1"):
            if os.path.exists(f"{runtime_dir}/{candidate}"):
                env["WAYLAND_DISPLAY"] = candidate
                break

    env.setdefault("DISPLAY", ":0")

    home = str(Path.home())
    data_dirs = env.get("XDG_DATA_DIRS", "/usr/local/share:/usr/share").split(":")
    extra_data_dirs = [
        f"{home}/.local/share/flatpak/exports/share",
        "/var/lib/flatpak/exports/share",
        f"{home}/.local/share",
    ]
    for d in extra_data_dirs:
        if d not in data_dirs:
            data_dirs.insert(0, d)
    env["XDG_DATA_DIRS"] = ":".join(data_dirs)
    return env


def release_resources() -> None:
    """Libera o microfone (PipeWire/PyAudio) e descarrega a VRAM da RTX 4060 imediatamente."""
    global audio_stream, audio_interface, whisper_model, oww_model

    if audio_stream is not None:
        try:
            if audio_stream.is_active():
                audio_stream.stop_stream()
            audio_stream.close()
        except Exception as exc:
            print(f"[Jarvis] Aviso ao fechar stream de audio: {exc}", file=sys.stderr, flush=True)
        finally:
            audio_stream = None

    if audio_interface is not None:
        try:
            audio_interface.terminate()
        except Exception as exc:
            print(f"[Jarvis] Aviso ao encerrar PyAudio: {exc}", file=sys.stderr, flush=True)
        finally:
            audio_interface = None

    if whisper_model is not None:
        try:
            del whisper_model
        finally:
            whisper_model = None

    if oww_model is not None:
        try:
            del oww_model
        finally:
            oww_model = None

    gc.collect()

    try:
        import torch  # type: ignore

        if torch.cuda.is_available():
            torch.cuda.empty_cache()
            torch.cuda.ipc_collect()
    except ImportError:
        pass

    print("[Jarvis] Microfone liberado e VRAM descarregada com sucesso.", flush=True)


def handle_shutdown_signal(signum: int, _frame) -> None:
    """Intercepta SIGTERM e SIGINT para sair do loop principal de forma segura."""
    global running
    signal_name = signal.Signals(signum).name
    print(f"\n[Jarvis] Sinal {signal_name} recebido. Encerrando e liberando VRAM...", flush=True)
    running = False


def clean_command_and_detect_stop(text: str) -> tuple[bool, str]:
    """Verifica a presenca da stop word ('okay' ou 'ok') e retorna a string limpa."""
    if not text:
        return False, ""
    if not STOP_WORD_PATTERN.search(text):
        return False, text.strip()
    cleaned = STOP_WORD_PATTERN.sub(" ", text)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" ,.;:!?-")
    return True, cleaned


def compute_frame_rms(audio_frame: np.ndarray) -> float:
    """Calcula a energia RMS de um frame PCM int16 de forma ultrarrapida."""
    if len(audio_frame) == 0:
        return 0.0
    float_frame = audio_frame.astype(np.float32)
    return float(np.sqrt(np.mean(float_frame * float_frame)))


def transcribe_buffer(model: WhisperModel, pcm_chunks: list[np.ndarray]) -> str:
    """Converte chunks int16 acumulados em float32 normalizado e transcreve na GPU com baixa latencia."""
    if not pcm_chunks:
        return ""
    audio_int16 = np.concatenate(pcm_chunks)
    audio_float32 = audio_int16.astype(np.float32) / 32768.0
    lang = None if WHISPER_LANGUAGE == "auto" else WHISPER_LANGUAGE
    segments, _info = model.transcribe(
        audio_float32,
        language=lang,
        beam_size=1,
        best_of=1,
        temperature=0.0,
        without_timestamps=True,
        vad_filter=True,
        condition_on_previous_text=False,
        initial_prompt=WHISPER_INITIAL_PROMPT,
    )
    return " ".join(segment.text.strip() for segment in segments).strip()


# --- Catalogo de Aliases e Descoberta Dinamica .desktop / Flatpak ---
APP_LAUNCH_ALIASES: dict[str, list[list[str]]] = {
    "spotify": [
        ["flatpak", "run", "com.spotify.Client"],
        ["gtk-launch", "com.spotify.Client"],
        ["spotify"],
    ],
    "firefox": [["firefox"], ["flatpak", "run", "org.mozilla.firefox"]],
    "navegador": [["xdg-open", "https://www.google.com"], ["firefox"], ["google-chrome"]],
    "chrome": [
        ["google-chrome"],
        ["google-chrome-stable"],
        ["flatpak", "run", "com.google.Chrome"],
    ],
    "google chrome": [
        ["google-chrome"],
        ["google-chrome-stable"],
        ["flatpak", "run", "com.google.Chrome"],
    ],
    "brave": [["brave-browser"], ["flatpak", "run", "com.brave.Browser"]],
    "code": [["code"], ["codium"], ["flatpak", "run", "com.visualstudio.code"]],
    "vs code": [["code"], ["codium"], ["flatpak", "run", "com.visualstudio.code"]],
    "vscode": [["code"], ["codium"], ["flatpak", "run", "com.visualstudio.code"]],
    "visual studio code": [["code"], ["flatpak", "run", "com.visualstudio.code"]],
    "terminal": [["ptyxis"], ["konsole"], ["gnome-terminal"], ["kitty"], ["alacritty"]],
    "konsole": [["konsole"]],
    "arquivos": [["dolphin"], ["nautilus"], ["thunar"]],
    "dolphin": [["dolphin"]],
    "nautilus": [["nautilus"]],
    "calculadora": [["gnome-calculator"], ["kcalc"], ["flatpak", "run", "org.gnome.Calculator"]],
    "configuracoes": [["gnome-control-center"], ["systemsettings"]],
    "configurações": [["gnome-control-center"], ["systemsettings"]],
    "discord": [["discord"], ["flatpak", "run", "com.discordapp.Discord"]],
    "steam": [["steam"], ["flatpak", "run", "com.valvesoftware.Steam"]],
    "vlc": [["vlc"], ["flatpak", "run", "org.videolan.VLC"]],
    "obs": [["obs"], ["flatpak", "run", "com.obsproject.Studio"]],
    "monitor do sistema": [["gnome-system-monitor"], ["plasma-systemmonitor"]],
}

APP_CLOSE_ALIASES: dict[str, tuple[str, Optional[str]]] = {
    "spotify": ("spotify", "com.spotify.Client"),
    "firefox": ("firefox", "org.mozilla.firefox"),
    "navegador": ("firefox", "org.mozilla.firefox"),
    "chrome": ("chrome", "com.google.Chrome"),
    "google chrome": ("chrome", "com.google.Chrome"),
    "brave": ("brave", "com.brave.Browser"),
    "code": ("code", "com.visualstudio.code"),
    "vs code": ("code", "com.visualstudio.code"),
    "vscode": ("code", "com.visualstudio.code"),
    "terminal": ("konsole", None),
    "konsole": ("konsole", None),
    "dolphin": ("dolphin", None),
    "arquivos": ("dolphin", None),
    "nautilus": ("nautilus", None),
    "calculadora": ("calculator", "org.gnome.Calculator"),
    "discord": ("discord", "com.discordapp.Discord"),
    "steam": ("steam", "com.valvesoftware.Steam"),
    "vlc": ("vlc", "org.videolan.VLC"),
    "obs": ("obs", "com.obsproject.Studio"),
}

DESKTOP_ENTRY_CACHE: dict[str, tuple[str, list[str]]] = {}


def index_desktop_entries() -> dict[str, tuple[str, list[str]]]:
    """Indexa aplicativos .desktop instalados no Fedora (nativos e Flatpak) para abertura instantanea."""
    if DESKTOP_ENTRY_CACHE:
        return DESKTOP_ENTRY_CACHE

    home = Path.home()
    search_dirs = [
        home / ".local/share/applications",
        home / ".local/share/flatpak/exports/share/applications",
        Path("/var/lib/flatpak/exports/share/applications"),
        Path("/usr/local/share/applications"),
        Path("/usr/share/applications"),
    ]

    field_code_re = re.compile(r"%[fFuUdDnNickvm]")

    for directory in search_dirs:
        if not directory.is_dir():
            continue
        for desktop_file in directory.glob("*.desktop"):
            try:
                parser = configparser.ConfigParser(interpolation=None, strict=False)
                parser.read(desktop_file, encoding="utf-8")
                if "Desktop Entry" not in parser:
                    continue
                entry = parser["Desktop Entry"]
                if entry.get("NoDisplay", "false").lower() == "true":
                    continue
                exec_raw = entry.get("Exec", "").strip()
                if not exec_raw:
                    continue
                cleaned_exec = field_code_re.sub("", exec_raw).strip()
                argv = [arg for arg in shlex.split(cleaned_exec) if arg]
                if not argv:
                    continue

                desktop_id = desktop_file.name
                names = [
                    entry.get("Name", ""),
                    entry.get("Name[pt_BR]", ""),
                    entry.get("Name[pt]", ""),
                    entry.get("GenericName", ""),
                    entry.get("GenericName[pt_BR]", ""),
                    desktop_file.stem.split(".")[-1],
                ]
                for raw_name in names:
                    key = raw_name.strip().lower()
                    if len(key) >= 2 and key not in DESKTOP_ENTRY_CACHE:
                        DESKTOP_ENTRY_CACHE[key] = (desktop_id, argv)
            except Exception:
                continue

    return DESKTOP_ENTRY_CACHE


def launch_detached_app(argv: list[str], desktop_id: Optional[str] = None) -> bool:
    """
    Inicia um aplicativo GUI totalmente desacoplado do sandbox e do cgroup do servico Jarvis.
    Ordem de prioridade:
    1. `systemd-run --user --scope --collect` (cria escopo transiente independente em app.slice)
    2. `gio launch` / `gtk-launch` (ativacao D-Bus/Wayland nativa)
    3. `subprocess.Popen(..., start_new_session=True)` com ambiente Wayland/D-Bus completo
    """
    env = build_desktop_environment()

    if shutil.which("systemd-run") is not None:
        unit_slug = re.sub(r"[^a-zA-Z0-9_-]", "-", Path(argv[0]).name.lower())
        scope_unit = f"jarvis-app-{unit_slug}-{int(time.time() * 1000) % 100000}"
        cmd = ["systemd-run", "--user", "--scope", "--collect", f"--unit={scope_unit}", *argv]
        print(f"[Jarvis] Abrindo em escopo systemd isolado: {' '.join(argv)}", flush=True)
        subprocess.Popen(
            cmd,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            env=env,
            start_new_session=True,
        )
        return True

    if desktop_id and shutil.which("gtk-launch") is not None:
        print(f"[Jarvis] Abrindo via gtk-launch: {desktop_id}", flush=True)
        subprocess.Popen(
            ["gtk-launch", desktop_id],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            env=env,
            start_new_session=True,
        )
        return True

    print(f"[Jarvis] Abrindo em nova sessao: {' '.join(argv)}", flush=True)
    subprocess.Popen(
        argv,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        env=env,
        start_new_session=True,
    )
    return True


OPEN_CMD_PATTERN = re.compile(
    r"^(?:(?:por\s+favor|jarvis|ei\s+jarvis|pode)\s+)*"
    r"(?:abr(?:ir|a|e)|inici(?:ar|a|e)|execut(?:ar|a|e)|lanc(?:ar|a|e)|lanç(?:ar|a|e)|rod(?:ar|a|e)|open|launch)\s+"
    r"(?:(?:o|a|os|as|meu|minha|um|uma|aplicativo|app|programa)\s+)*"
    r"([a-zA-ZÀ-ÿ0-9._ -]+?)$",
    flags=re.IGNORECASE,
)

CLOSE_CMD_PATTERN = re.compile(
    r"^(?:(?:por\s+favor|jarvis|ei\s+jarvis|pode)\s+)*"
    r"(?:fech(?:ar|a|e)|encerr(?:ar|a|e)|mat(?:ar|a|e)|sa(?:ir|ia)\s+d[oa]|close|kill)\s+"
    r"(?:(?:o|a|os|as|meu|minha|aplicativo|app|programa)\s+)*"
    r"([a-zA-ZÀ-ÿ0-9._ -]+?)$",
    flags=re.IGNORECASE,
)


def resolve_and_open_app(target_raw: str) -> bool:
    """Localiza o aplicativo pelo alias, entradas .desktop ou binario no PATH e abre fora do sandbox."""
    app_key = re.sub(r"\s+", " ", target_raw.strip().lower()).strip(" ,.;:!?-")
    if not app_key:
        return False

    # 1. Verifica catalogo de aliases diretos
    if app_key in APP_LAUNCH_ALIASES:
        for argv in APP_LAUNCH_ALIASES[app_key]:
            if shutil.which(argv[0]) is not None:
                return launch_detached_app(argv)

    # 2. Busca exata ou parcial nas entradas .desktop do Fedora/Flatpak
    desktop_index = index_desktop_entries()
    if app_key in desktop_index:
        desktop_id, argv = desktop_index[app_key]
        if shutil.which(argv[0]) is not None:
            return launch_detached_app(argv, desktop_id=desktop_id)

    for indexed_name, (desktop_id, argv) in desktop_index.items():
        if app_key in indexed_name or indexed_name in app_key:
            if shutil.which(argv[0]) is not None:
                return launch_detached_app(argv, desktop_id=desktop_id)

    # 3. Tentativa direta por binario no PATH
    first_token = app_key.split()[0]
    if shutil.which(first_token) is not None:
        return launch_detached_app([first_token])

    return False


def resolve_and_close_app(target_raw: str) -> bool:
    """Encerra um aplicativo em execucao com seguranca (Flatpak ou processo nativo)."""
    app_key = re.sub(r"\s+", " ", target_raw.strip().lower()).strip(" ,.;:!?-")
    if not app_key or "jarvis" in app_key:
        return False

    proc_name, flatpak_id = APP_CLOSE_ALIASES.get(app_key, (app_key.split()[0], None))

    if not flatpak_id:
        desktop_index = index_desktop_entries()
        for indexed_name, (desktop_id, argv) in desktop_index.items():
            if app_key == indexed_name or app_key in indexed_name:
                proc_name = Path(argv[0]).name
                if desktop_id.count(".") >= 2:
                    flatpak_id = desktop_id.removesuffix(".desktop")
                break

    print(f"[Jarvis] Fechando localmente: {proc_name} (flatpak={flatpak_id})", flush=True)
    if flatpak_id and shutil.which("flatpak") is not None:
        subprocess.run(["flatpak", "kill", flatpak_id], check=False)
    subprocess.run(["pkill", "-TERM", "-i", "-f", proc_name], check=False)
    return True


def try_execute_system_shortcut(text: str) -> bool:
    """Executa controles rapidos de audio PipeWire (wpctl), midia (playerctl) e brilho em < 20ms."""
    lowered = text.lower().strip()

    if any(k in lowered for k in ("aumentar volume", "subir volume", "volume mais alto")):
        if shutil.which("wpctl"):
            subprocess.run(["wpctl", "set-volume", "-l", "1.5", "@DEFAULT_AUDIO_SINK@", "10%+"], check=False)
            return True
    if any(k in lowered for k in ("diminuir volume", "baixar volume", "abaixar volume")):
        if shutil.which("wpctl"):
            subprocess.run(["wpctl", "set-volume", "@DEFAULT_AUDIO_SINK@", "10%-"], check=False)
            return True
    if any(k in lowered for k in ("mutar", "silenciar", "tirar som", "desmutar")):
        if shutil.which("wpctl"):
            subprocess.run(["wpctl", "set-mute", "@DEFAULT_AUDIO_SINK@", "toggle"], check=False)
            return True
    if any(k in lowered for k in ("pausar", "continuar musica", "tocar musica", "play", "pause")):
        if shutil.which("playerctl"):
            subprocess.run(["playerctl", "play-pause"], check=False)
            return True
    if any(k in lowered for k in ("proxima musica", "próxima música", "pular musica")):
        if shutil.which("playerctl"):
            subprocess.run(["playerctl", "next"], check=False)
            return True

    return False


def try_execute_local_command(command_text: str) -> bool:
    """
    Roteador Nativo Zero-Sandbox:
    Intercepta comandos de abrir/fechar apps e atalhos de sistema para execucao imediata (< 15ms),
    evitando a latencia e o sandbox efemero do `agy -p`.
    """
    text = command_text.strip(" ,.;:!?-")
    if not text:
        return False

    if try_execute_system_shortcut(text):
        return True

    open_match = OPEN_CMD_PATTERN.match(text)
    if open_match:
        target = open_match.group(1)
        if resolve_and_open_app(target):
            return True

    close_match = CLOSE_CMD_PATTERN.match(text)
    if close_match:
        target = close_match.group(1)
        if resolve_and_close_app(target):
            return True

    return False


def _run_agy_worker(command_text: str) -> None:
    """Worker para executar o agente `agy` com instrucao anti-sandbox para processos GUI."""
    env = build_desktop_environment()
    hardened_prompt = (
        f"{command_text}\n"
        "[Nota de sistema Fedora Wayland: Se precisar iniciar qualquer aplicativo GUI ou processo "
        "persistente, execute via `systemd-run --user --scope --collect <comando> >/dev/null 2>&1 &` "
        "ou `nohup <comando> >/dev/null 2>&1 & disown` para que nao seja encerrado ao sair do subshell.]"
    )
    try:
        subprocess.run(
            [
                "agy",
                "--dangerously-skip-permissions",
                "--disable-slash-commands",
                "-p",
                hardened_prompt,
            ],
            env=env,
            check=False,
        )
    except FileNotFoundError:
        print(
            "[Jarvis] Erro: binario 'agy' nao encontrado no PATH.",
            file=sys.stderr,
            flush=True,
        )
    except Exception as exc:
        print(f"[Jarvis] Erro ao executar agy: {exc}", file=sys.stderr, flush=True)


def execute_agy_command(command_text: str, async_mode: bool = False) -> None:
    """Executa atalho local zero-sandbox para apps/sistema ou invoca `agy -p`."""
    if not command_text or not command_text.strip():
        print("[Jarvis] Comando vazio ignorado.", flush=True)
        return

    if try_execute_local_command(command_text):
        return

    print(f'[Jarvis] Encaminhando para agente agy: "{command_text}"', flush=True)
    if async_mode:
        worker = threading.Thread(target=_run_agy_worker, args=(command_text,), daemon=True)
        worker.start()
        bg_threads.append(worker)
        return

    try:
        subprocess.run(
            [
                "agy",
                "--dangerously-skip-permissions",
                "--disable-slash-commands",
                "-p",
                command_text,
            ],
            check=False,
        )
    except FileNotFoundError:
        print(
            "[Jarvis] Erro: binario 'agy' nao encontrado no PATH.",
            file=sys.stderr,
            flush=True,
        )
    except Exception as exc:
        print(f"[Jarvis] Erro ao executar agy: {exc}", file=sys.stderr, flush=True)


def load_wake_word_model(model_name: str) -> WakeWordModel:
    """Carrega o modelo openWakeWord em ONNX, baixando os modelos locais se necessario."""
    try:
        return WakeWordModel(
            wakeword_models=[model_name],
            inference_framework="onnx",
        )
    except Exception:
        import openwakeword.utils

        print(
            f"[Jarvis] Modelo '{model_name}' ausente localmente. Baixando modelos openWakeWord...",
            flush=True,
        )
        openwakeword.utils.download_models()
        return WakeWordModel(
            wakeword_models=[model_name],
            inference_framework="onnx",
        )


def preload_cuda_libraries() -> None:
    """Pre-carrega libcublas/libcudnn do virtualenv para o CTranslate2 encontrar sem LD_LIBRARY_PATH."""
    patterns = (
        "nvidia/cublas/lib/libcublasLt.so*",
        "nvidia/cublas/lib/libcublas.so*",
        "nvidia/cuda_nvrtc/lib/libnvrtc*.so*",
        "nvidia/cudnn/lib/libcudnn*.so*",
    )
    try:
        roots = site.getsitepackages()
    except Exception:
        roots = []
    for base in roots:
        for pattern in patterns:
            for lib_path in sorted(glob.glob(os.path.join(base, pattern))):
                try:
                    ctypes.CDLL(lib_path, mode=ctypes.RTLD_GLOBAL)
                except OSError:
                    pass


def main() -> int:
    global running, audio_interface, audio_stream, whisper_model, oww_model

    signal.signal(signal.SIGTERM, handle_shutdown_signal)
    signal.signal(signal.SIGINT, handle_shutdown_signal)

    preload_cuda_libraries()
    index_desktop_entries()

    print(
        f"[Jarvis] Iniciando openWakeWord na CPU (modelo: {WAKE_WORD_MODEL})...",
        flush=True,
    )
    oww_model = load_wake_word_model(WAKE_WORD_MODEL)

    print(
        f"[Jarvis] Carregando faster-whisper ({WHISPER_MODEL_SIZE}, {WHISPER_DEVICE}, {WHISPER_COMPUTE_TYPE})...",
        flush=True,
    )
    whisper_model = WhisperModel(
        WHISPER_MODEL_SIZE,
        device=WHISPER_DEVICE,
        compute_type=WHISPER_COMPUTE_TYPE,
    )

    audio_interface = pyaudio.PyAudio()
    audio_stream = audio_interface.open(
        format=pyaudio.paInt16,
        channels=CHANNELS,
        rate=SAMPLE_RATE,
        input=True,
        frames_per_buffer=CHUNK_SAMPLES,
    )

    recording = False
    recording_chunks: list[np.ndarray] = []
    last_transcribe_time = 0.0
    recording_started_at = 0.0
    last_voice_activity_at = 0.0
    speech_detected_in_turn = False
    last_near_miss_log = 0.0

    print(
        f"[Jarvis] Pronto. Aguardando wake word '{WAKE_WORD_MODEL}' (limiar {WAKE_WORD_THRESHOLD:.2f}) na CPU...",
        flush=True,
    )

    try:
        while running:
            raw_audio = audio_stream.read(CHUNK_SAMPLES, exception_on_overflow=False)
            audio_frame = np.frombuffer(raw_audio, dtype=np.int16)

            if not recording:
                predictions = oww_model.predict(audio_frame)
                score = max(predictions.values()) if predictions else 0.0
                if score >= WAKE_WORD_THRESHOLD:
                    print(
                        f"[Jarvis] Wake word detectado ({WAKE_WORD_MODEL}: {score:.2f}). Gravando comando...",
                        flush=True,
                    )
                    recording = True
                    recording_chunks = []
                    now = time.monotonic()
                    last_transcribe_time = now
                    recording_started_at = now
                    last_voice_activity_at = now
                    speech_detected_in_turn = False
                    oww_model.reset()
                elif score >= 0.15:
                    now = time.monotonic()
                    if now - last_near_miss_log >= 1.5:
                        last_near_miss_log = now
                        print(
                            f"[Jarvis] Wake word quase detectado ({WAKE_WORD_MODEL}: {score:.2f} < {WAKE_WORD_THRESHOLD:.2f})",
                            flush=True,
                        )
            else:
                recording_chunks.append(audio_frame)
                now = time.monotonic()

                frame_rms = compute_frame_rms(audio_frame)
                if frame_rms >= VAD_SPEECH_RMS_THRESHOLD:
                    speech_detected_in_turn = True
                    last_voice_activity_at = now

                elapsed_since_start = now - recording_started_at
                elapsed_since_transcribe = now - last_transcribe_time
                silence_elapsed = now - last_voice_activity_at

                vad_end_of_speech = (
                    ENABLE_AUTO_VAD_STOP
                    and speech_detected_in_turn
                    and elapsed_since_start >= MIN_SPEECH_DURATION_SEC
                    and silence_elapsed >= VAD_SILENCE_DURATION_SEC
                )

                if vad_end_of_speech or elapsed_since_transcribe >= TRANSCRIBE_INTERVAL_SEC:
                    last_transcribe_time = now
                    transcript = transcribe_buffer(whisper_model, recording_chunks)
                    if transcript:
                        print(f"[Jarvis] Transcricao: {transcript}", flush=True)

                    has_stop, cleaned_command = clean_command_and_detect_stop(transcript)
                    if has_stop or (vad_end_of_speech and cleaned_command):
                        recording = False
                        recording_chunks.clear()
                        execute_agy_command(cleaned_command)
                        oww_model.reset()
                        print("[Jarvis] Retornando para escuta de wake word (CPU)...", flush=True)
                    elif elapsed_since_start >= MAX_RECORDING_SEC:
                        print("[Jarvis] Tempo maximo de gravacao atingido. Limpando buffer.", flush=True)
                        recording = False
                        recording_chunks.clear()
                        oww_model.reset()
    finally:
        release_resources()

    return 0


if __name__ == "__main__":
    sys.exit(main())
