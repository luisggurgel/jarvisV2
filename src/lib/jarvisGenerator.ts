export type WakeWordModelName = 'hey_jarvis' | 'hey_mycroft' | 'alexa';
export type WhisperModelSize = 'tiny' | 'base' | 'small';
export type WhisperComputeType = 'float16' | 'int8_float16';
export type WhisperLanguage = 'pt' | 'en' | 'auto';
export type NitroThermalProfile = 'quiet' | 'balanced' | 'performance';

export interface PythonConfig {
  wakeWordModel: WakeWordModelName;
  wakeThreshold: number;
  whisperModel: WhisperModelSize;
  computeType: WhisperComputeType;
  language: WhisperLanguage;
  bufferIntervalSec: number;
  maxRecordingSec: number;
  stopWords: string[];
  commandBinary: string;
  commandSubcommand: string;
  enableAutoVadStop?: boolean;
  vadSilenceSec?: number;
  enableZeroSandboxRouter?: boolean;
}

export interface SystemdConfig {
  user: string;
  venvPythonPath: string;
  scriptPath: string;
  extraPath: string;
  uid: string;
  includeXdgRuntime: boolean;
  timeoutStopSec: number;
  killModeProcess?: boolean;
}

export interface ThermalGuardConfig {
  profile: NitroThermalProfile;
  gpuTempC: number;
  maxTempC: number;
  externalVramMb: number;
  maxVramMb: number;
  checkIntervalSec: number;
  whisperModel: WhisperModelSize;
  computeType: WhisperComputeType;
}

export interface VramBudgetResult {
  totalVramMb: number;
  waylandBaseMb: number;
  whisperVramMb: number;
  externalVramMb: number;
  usedWhenActiveMb: number;
  usedAfterSigtermMb: number;
  freeAfterSigtermMb: number;
  shouldStopService: boolean;
  decisionCode: 'ACTIVE' | 'STOP_SIGTERM_PROFILE' | 'STOP_SIGTERM_THERMAL' | 'STOP_SIGTERM_VRAM';
  decisionLabel: string;
  decisionDetail: string;
}

export interface StopWordMatchResult {
  detected: boolean;
  cleanedCommand: string;
  matchedWord: string | null;
}

export interface CommandRouteDecision {
  route: 'LOCAL_APP_OPEN' | 'LOCAL_APP_CLOSE' | 'LOCAL_SYSTEM_SHORTCUT' | 'AGY_AGENT';
  estimatedLatencyMs: number;
  sandboxProtected: boolean;
  argv: string[];
  summary: string;
}

export type PipelinePhase =
  | 'IDLE_CPU_WAKEWORD'
  | 'RECORDING_BUFFER'
  | 'EXECUTED_COOLDOWN'
  | 'STOPPED_SIGTERM';

export interface PipelineLogEntry {
  id: number;
  timestamp: string;
  level: 'info' | 'wake' | 'whisper' | 'agy' | 'signal';
  message: string;
}

export interface PipelineCommandRecord {
  id: number;
  timestamp: string;
  rawTranscript: string;
  cleanedCommand: string;
  durationSec: number;
  argv: string[];
  route?: CommandRouteDecision['route'];
  estimatedLatencyMs?: number;
}

export interface PipelineState {
  phase: PipelinePhase;
  micHeld: boolean;
  whisperVramMb: number;
  bufferDurationSec: number;
  accumulatedTranscript: string;
  lastAgyCommand: string | null;
  commandHistory: PipelineCommandRecord[];
  logs: PipelineLogEntry[];
  nextId: number;
}

export type PipelineAction =
  | { type: 'TRIGGER_WAKE_WORD'; score: number; model: string; timestamp: string }
  | {
      type: 'PUSH_AUDIO_CHUNK';
      chunkSec: number;
      chunkTranscript: string;
      stopWords: string[];
      commandBinary: string;
      commandSubcommand: string;
      maxRecordingSec: number;
      timestamp: string;
      autoVadEnd?: boolean;
    }
  | { type: 'SEND_SIGTERM'; timestamp: string }
  | { type: 'RESTART_SERVICE'; whisperVramMb: number; model: string; timestamp: string }
  | { type: 'SYNC_VRAM'; whisperVramMb: number }
  | { type: 'CLEAR_LOGS' };

export const RTX_4060_TOTAL_VRAM_MB = 8192;
export const WAYLAND_COMPOSITOR_VRAM_MB = 380;

export const DEFAULT_PYTHON_CONFIG: PythonConfig = {
  wakeWordModel: 'hey_jarvis',
  wakeThreshold: 0.35,
  whisperModel: 'small',
  computeType: 'float16',
  language: 'pt',
  bufferIntervalSec: 1.2,
  maxRecordingSec: 20.0,
  stopWords: ['okay', 'ok'],
  commandBinary: 'agy',
  commandSubcommand: '-p',
  enableAutoVadStop: true,
  vadSilenceSec: 0.72,
  enableZeroSandboxRouter: true,
};

export const DEFAULT_SYSTEMD_CONFIG: SystemdConfig = {
  user: 'luis',
  venvPythonPath: '/home/luis/.local/share/jarvis-venv/bin/python',
  scriptPath: '/home/luis/.local/bin/assistente_jarvis.py',
  extraPath: '/home/luis/.local/bin:/usr/bin',
  uid: '1000',
  includeXdgRuntime: true,
  timeoutStopSec: 5,
  killModeProcess: true,
};

export const DEFAULT_THERMAL_CONFIG: ThermalGuardConfig = {
  profile: 'balanced',
  gpuTempC: 54,
  maxTempC: 78,
  externalVramMb: 1200,
  maxVramMb: 5800,
  checkIntervalSec: 5,
  whisperModel: 'small',
  computeType: 'float16',
};

export function estimateWhisperVramMb(
  model: WhisperModelSize,
  computeType: WhisperComputeType
): number {
  const baseTable: Record<WhisperModelSize, Record<WhisperComputeType, number>> = {
    tiny: { float16: 480, int8_float16: 360 },
    base: { float16: 690, int8_float16: 510 },
    small: { float16: 1180, int8_float16: 840 },
  };
  return baseTable[model][computeType];
}

export function cleanStopWord(
  transcript: string,
  stopWords: string[] = ['okay', 'ok']
): StopWordMatchResult {
  const normalizedWords = stopWords
    .map((w) => w.trim().toLowerCase())
    .filter((w) => w.length > 0);

  if (!transcript.trim() || normalizedWords.length === 0) {
    return {
      detected: false,
      cleanedCommand: transcript.trim(),
      matchedWord: null,
    };
  }

  const sorted = [...normalizedWords].sort((a, b) => b.length - a.length);
  const escaped = sorted.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = new RegExp(`\\b(${escaped.join('|')})\\b[\\s,.;:!?]*`, 'gi');

  const firstMatch = pattern.exec(transcript);
  if (!firstMatch) {
    return {
      detected: false,
      cleanedCommand: transcript.trim(),
      matchedWord: null,
    };
  }

  pattern.lastIndex = 0;
  const cleaned = transcript
    .replace(pattern, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,.;:!?-]+|[\s,.;:!?-]+$/g, '');

  return {
    detected: true,
    cleanedCommand: cleaned,
    matchedWord: firstMatch[1].toLowerCase(),
  };
}

const KNOWN_DESKTOP_APPS: Record<string, string[]> = {
  spotify: ['flatpak', 'run', 'com.spotify.Client'],
  firefox: ['firefox'],
  navegador: ['firefox'],
  chrome: ['google-chrome'],
  'google chrome': ['google-chrome'],
  brave: ['brave-browser'],
  vscode: ['code'],
  'vs code': ['code'],
  code: ['code'],
  terminal: ['ptyxis'],
  konsole: ['konsole'],
  arquivos: ['dolphin'],
  dolphin: ['dolphin'],
  nautilus: ['nautilus'],
  calculadora: ['gnome-calculator'],
  configuracoes: ['gnome-control-center'],
  configurações: ['gnome-control-center'],
  discord: ['flatpak', 'run', 'com.discordapp.Discord'],
  steam: ['steam'],
  vlc: ['vlc'],
  obs: ['obs'],
};

export function classifyVoiceCommand(
  cleanedCommand: string,
  commandBinary = 'agy',
  commandSubcommand = '-p'
): CommandRouteDecision {
  const text = cleanedCommand.trim().replace(/^[,.;:!?-]+|[,.;:!?-]+$/g, '');
  const lowered = text.toLowerCase();

  if (
    lowered.includes('aumentar volume') ||
    lowered.includes('subir volume') ||
    lowered.includes('diminuir volume') ||
    lowered.includes('baixar volume') ||
    lowered.includes('mutar') ||
    lowered.includes('silenciar')
  ) {
    const delta = lowered.includes('diminuir') || lowered.includes('baixar') ? '10%-' : '10%+';
    return {
      route: 'LOCAL_SYSTEM_SHORTCUT',
      estimatedLatencyMs: 12,
      sandboxProtected: true,
      argv: ['wpctl', 'set-volume', '@DEFAULT_AUDIO_SINK@', delta],
      summary: 'Atalho nativo PipeWire (wpctl) executado em < 15ms sem LLM',
    };
  }

  const openMatch = text.match(
    /^(?:(?:por\s+favor|jarvis|ei\s+jarvis|pode)\s+)*(?:abr(?:ir|a|e)|inici(?:ar|a|e)|execut(?:ar|a|e)|lan[cç](?:ar|a|e)|rod(?:ar|a|e)|open|launch)\s+(?:(?:o|a|os|as|meu|minha|um|uma|aplicativo|app|programa)\s+)*([a-zA-ZÀ-ÿ0-9._ -]+?)$/i
  );
  if (openMatch) {
    const target = openMatch[1].trim().toLowerCase();
    const resolved = KNOWN_DESKTOP_APPS[target] ?? [target.split(/\s+/)[0]];
    return {
      route: 'LOCAL_APP_OPEN',
      estimatedLatencyMs: 14,
      sandboxProtected: true,
      argv: ['systemd-run', '--user', '--scope', '--collect', ...resolved],
      summary: `App lançado fora do sandbox em escopo isolado (systemd-run --user --scope)`,
    };
  }

  const closeMatch = text.match(
    /^(?:(?:por\s+favor|jarvis|ei\s+jarvis|pode)\s+)*(?:fech(?:ar|a|e)|encerr(?:ar|a|e)|mat(?:ar|a|e)|sa(?:ir|ia)\s+d[oa]|close|kill)\s+(?:(?:o|a|os|as|meu|minha|aplicativo|app|programa)\s+)*([a-zA-ZÀ-ÿ0-9._ -]+?)$/i
  );
  if (closeMatch) {
    const target = closeMatch[1].trim().toLowerCase();
    if (!target.includes('jarvis')) {
      return {
        route: 'LOCAL_APP_CLOSE',
        estimatedLatencyMs: 15,
        sandboxProtected: true,
        argv: ['pkill', '-TERM', '-i', '-f', target.split(/\s+/)[0]],
        summary: `Encerramento direto de processo local sem passar pelo sandbox do agy`,
      };
    }
  }

  return {
    route: 'AGY_AGENT',
    estimatedLatencyMs: 4200,
    sandboxProtected: true,
    argv: [commandBinary, commandSubcommand, text],
    summary: `Tarefa complexa encaminhada ao agente ${commandBinary} com guardrails anti-sandbox`,
  };
}

export function validateSystemdConfig(config: SystemdConfig): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!config.user.trim()) {
    errors.user = 'Informe o usuario Linux (ex: luis).';
  } else if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(config.user.trim())) {
    errors.user = 'Usuario Linux invalido (use apenas letras minusculas, numeros, _ ou -).';
  }

  if (!config.venvPythonPath.trim().startsWith('/')) {
    errors.venvPythonPath = 'O caminho do Python no venv deve ser absoluto (comecar com /).';
  }

  if (!config.scriptPath.trim().startsWith('/')) {
    errors.scriptPath = 'O caminho do assistente_jarvis.py deve ser absoluto (comecar com /).';
  }

  if (!config.extraPath.trim()) {
    errors.extraPath = 'Defina a variavel PATH para localizar o binario agy e o Python.';
  }

  return errors;
}

export function evaluateThermalVramState(config: ThermalGuardConfig): VramBudgetResult {
  const whisperVramMb = estimateWhisperVramMb(config.whisperModel, config.computeType);
  const totalVramMb = RTX_4060_TOTAL_VRAM_MB;
  const waylandBaseMb = WAYLAND_COMPOSITOR_VRAM_MB;
  const usedWhenActiveMb = Math.min(
    totalVramMb,
    waylandBaseMb + config.externalVramMb + whisperVramMb
  );
  const usedAfterSigtermMb = Math.min(totalVramMb, waylandBaseMb + config.externalVramMb);
  const freeAfterSigtermMb = Math.max(0, totalVramMb - usedAfterSigtermMb);

  if (config.profile === 'performance') {
    return {
      totalVramMb,
      waylandBaseMb,
      whisperVramMb: 0,
      externalVramMb: config.externalVramMb,
      usedWhenActiveMb,
      usedAfterSigtermMb,
      freeAfterSigtermMb,
      shouldStopService: true,
      decisionCode: 'STOP_SIGTERM_PROFILE',
      decisionLabel: 'SIGTERM enviado (Perfil Desempenho)',
      decisionDetail:
        'O perfil Desempenho do Acer Nitro V15 prioriza jogos e cargas 3D. O guarda térmico encerra o Jarvis via SIGTERM para devolver 100% da VRAM.',
    };
  }

  if (config.gpuTempC >= config.maxTempC) {
    return {
      totalVramMb,
      waylandBaseMb,
      whisperVramMb: 0,
      externalVramMb: config.externalVramMb,
      usedWhenActiveMb,
      usedAfterSigtermMb,
      freeAfterSigtermMb,
      shouldStopService: true,
      decisionCode: 'STOP_SIGTERM_THERMAL',
      decisionLabel: `SIGTERM enviado (GPU ${config.gpuTempC}°C)`,
      decisionDetail: `A RTX 4060 atingiu o teto térmico configurado (${config.maxTempC}°C). O serviço é interrompido para reduzir dissipação e liberar memória CUDA.`,
    };
  }

  if (config.externalVramMb + waylandBaseMb >= config.maxVramMb) {
    return {
      totalVramMb,
      waylandBaseMb,
      whisperVramMb: 0,
      externalVramMb: config.externalVramMb,
      usedWhenActiveMb,
      usedAfterSigtermMb,
      freeAfterSigtermMb,
      shouldStopService: true,
      decisionCode: 'STOP_SIGTERM_VRAM',
      decisionLabel: 'SIGTERM enviado (Pressão de VRAM)',
      decisionDetail: `Uso externo + Wayland (${config.externalVramMb + waylandBaseMb} MB) superou o limite de ${config.maxVramMb} MB. Whisper descarregado para evitar OOM na RTX 4060.`,
    };
  }

  return {
    totalVramMb,
    waylandBaseMb,
    whisperVramMb,
    externalVramMb: config.externalVramMb,
    usedWhenActiveMb,
    usedAfterSigtermMb,
    freeAfterSigtermMb,
    shouldStopService: false,
    decisionCode: 'ACTIVE',
    decisionLabel: 'Serviço ativo (Folga térmica e de VRAM)',
    decisionDetail: `RTX 4060 operando em ${config.gpuTempC}°C com ${totalVramMb - usedWhenActiveMb} MB livres. Wake word escutando na CPU e Whisper residente em ${config.computeType}.`,
  };
}

export function generatePythonScript(config: PythonConfig): string {
  const safeStopWords =
    config.stopWords.length > 0 ? config.stopWords : ['okay', 'ok'];
  const stopWordsTuple = safeStopWords.map((w) => `"${w.replace(/"/g, '')}"`).join(', ');
  const stopTupleSyntax = safeStopWords.length === 1 ? `(${stopWordsTuple},)` : `(${stopWordsTuple})`;
  const cmdBinary = config.commandBinary.trim() || 'agy';
  const cmdSub = config.commandSubcommand.trim() || '-p';
  const autoVad = config.enableAutoVadStop !== false ? '1' : '0';
  const vadSilence = (config.vadSilenceSec ?? 0.72).toFixed(2);

  return `#!/usr/bin/env python3
"""
Assistente Jarvis Offline v2.0 — Acer Nitro V15 (Fedora Linux / Wayland / PipeWire)
Hardware alvo: NVIDIA RTX 4060 (8GB VRAM)
Roteador Nativo Zero-Sandbox + VAD Hibrido de Baixa Latencia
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
TRANSCRIBE_INTERVAL_SEC = ${config.bufferIntervalSec.toFixed(1)}
MAX_RECORDING_SEC = ${config.maxRecordingSec.toFixed(1)}

ENABLE_AUTO_VAD_STOP = os.environ.get("JARVIS_AUTO_VAD_STOP", "${autoVad}") == "1"
VAD_SPEECH_RMS_THRESHOLD = float(os.environ.get("JARVIS_VAD_RMS", "320.0"))
VAD_SILENCE_DURATION_SEC = float(os.environ.get("JARVIS_VAD_SILENCE_SEC", "${vadSilence}"))
MIN_SPEECH_DURATION_SEC = 0.32

WAKE_WORD_MODEL = os.environ.get("JARVIS_WAKE_MODEL", "${config.wakeWordModel}")
WAKE_WORD_THRESHOLD = float(os.environ.get("JARVIS_WAKE_THRESHOLD", "${config.wakeThreshold.toFixed(2)}"))

WHISPER_MODEL_SIZE = os.environ.get("JARVIS_WHISPER_MODEL", "${config.whisperModel}")
WHISPER_DEVICE = "cuda"
WHISPER_COMPUTE_TYPE = os.environ.get("JARVIS_COMPUTE_TYPE", "${config.computeType}")
WHISPER_LANGUAGE = os.environ.get("JARVIS_LANGUAGE", "${config.language}")
WHISPER_INITIAL_PROMPT = (
    "Comandos de voz no Fedora Linux: abrir, fechar, Spotify, Firefox, Google Chrome, "
    "Brave, VS Code, terminal, Konsole, Dolphin, arquivos, calculadora, configurações, "
    "Discord, Steam, aumentar volume, diminuir volume, mutar, pausar, okay, ok."
)

STOP_WORDS = ${stopTupleSyntax}
STOP_WORD_PATTERN = re.compile(
    r"\\b(?:" + "|".join(re.escape(w) for w in STOP_WORDS) + r")\\b[\\s,.;:!?]*",
    flags=re.IGNORECASE,
)

# --- Estado global para encerramento limpo e liberacao de VRAM ---
running = True
audio_interface: Optional[pyaudio.PyAudio] = None
audio_stream: Optional[pyaudio.Stream] = None
whisper_model: Optional[WhisperModel] = None
oww_model: Optional[WakeWordModel] = None
DESKTOP_ENTRY_CACHE: dict[str, tuple[str, list[str]]] = {}


def build_desktop_environment() -> dict[str, str]:
    """Garante variaveis Wayland/D-Bus/Flatpak para que apps abertos nao fechem ao sair."""
    env = os.environ.copy()
    uid = os.getuid() if hasattr(os, "getuid") else 1000
    runtime_dir = env.get("XDG_RUNTIME_DIR", f"/run/user/{uid}")
    env["XDG_RUNTIME_DIR"] = runtime_dir
    if "DBUS_SESSION_BUS_ADDRESS" not in env and os.path.exists(f"{runtime_dir}/bus"):
        env["DBUS_SESSION_BUS_ADDRESS"] = f"unix:path={runtime_dir}/bus"
    if "WAYLAND_DISPLAY" not in env:
        for candidate in ("wayland-0", "wayland-1"):
            if os.path.exists(f"{runtime_dir}/{candidate}"):
                env["WAYLAND_DISPLAY"] = candidate
                break
    env.setdefault("DISPLAY", ":0")
    home = str(Path.home())
    data_dirs = env.get("XDG_DATA_DIRS", "/usr/local/share:/usr/share").split(":")
    for extra in (
        f"{home}/.local/share/flatpak/exports/share",
        "/var/lib/flatpak/exports/share",
        f"{home}/.local/share",
    ):
        if extra not in data_dirs:
            data_dirs.insert(0, extra)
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
    """Intercepta SIGTERM e SIGINT para encerrar o loop e liberar recursos."""
    global running
    signal_name = signal.Signals(signum).name
    print(f"\\n[Jarvis] Sinal {signal_name} recebido. Encerrando e liberando VRAM...", flush=True)
    running = False


def clean_command_and_detect_stop(text: str) -> tuple[bool, str]:
    """Detecta a stop word ('okay' ou 'ok') e remove-a preservando o comando."""
    if not text:
        return False, ""
    if not STOP_WORD_PATTERN.search(text):
        return False, text.strip()
    cleaned = STOP_WORD_PATTERN.sub(" ", text)
    cleaned = re.sub(r"\\s+", " ", cleaned).strip(" ,.;:!?-")
    return True, cleaned


def compute_frame_rms(audio_frame: np.ndarray) -> float:
    if len(audio_frame) == 0:
        return 0.0
    float_frame = audio_frame.astype(np.float32)
    return float(np.sqrt(np.mean(float_frame * float_frame)))


def transcribe_buffer(model: WhisperModel, pcm_chunks: list[np.ndarray]) -> str:
    """Converte buffer numpy int16 em float32 normalizado e transcreve na GPU com baixa latencia."""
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


APP_LAUNCH_ALIASES: dict[str, list[list[str]]] = {
    "spotify": [["flatpak", "run", "com.spotify.Client"], ["gtk-launch", "com.spotify.Client"], ["spotify"]],
    "firefox": [["firefox"], ["flatpak", "run", "org.mozilla.firefox"]],
    "navegador": [["xdg-open", "https://www.google.com"], ["firefox"]],
    "chrome": [["google-chrome"], ["flatpak", "run", "com.google.Chrome"]],
    "google chrome": [["google-chrome"], ["flatpak", "run", "com.google.Chrome"]],
    "brave": [["brave-browser"], ["flatpak", "run", "com.brave.Browser"]],
    "code": [["code"], ["flatpak", "run", "com.visualstudio.code"]],
    "vs code": [["code"], ["flatpak", "run", "com.visualstudio.code"]],
    "vscode": [["code"], ["flatpak", "run", "com.visualstudio.code"]],
    "terminal": [["ptyxis"], ["konsole"], ["gnome-terminal"]],
    "konsole": [["konsole"]],
    "arquivos": [["dolphin"], ["nautilus"]],
    "dolphin": [["dolphin"]],
    "calculadora": [["gnome-calculator"], ["kcalc"]],
    "configuracoes": [["gnome-control-center"], ["systemsettings"]],
    "configurações": [["gnome-control-center"], ["systemsettings"]],
    "discord": [["discord"], ["flatpak", "run", "com.discordapp.Discord"]],
    "steam": [["steam"], ["flatpak", "run", "com.valvesoftware.Steam"]],
}

APP_CLOSE_ALIASES: dict[str, tuple[str, Optional[str]]] = {
    "spotify": ("spotify", "com.spotify.Client"),
    "firefox": ("firefox", "org.mozilla.firefox"),
    "navegador": ("firefox", "org.mozilla.firefox"),
    "chrome": ("chrome", "com.google.Chrome"),
    "google chrome": ("chrome", "com.google.Chrome"),
    "code": ("code", "com.visualstudio.code"),
    "vscode": ("code", "com.visualstudio.code"),
    "konsole": ("konsole", None),
    "dolphin": ("dolphin", None),
    "discord": ("discord", "com.discordapp.Discord"),
    "steam": ("steam", "com.valvesoftware.Steam"),
}

OPEN_CMD_PATTERN = re.compile(
    r"^(?:(?:por\\s+favor|jarvis|ei\\s+jarvis|pode)\\s+)*"
    r"(?:abr(?:ir|a|e)|inici(?:ar|a|e)|execut(?:ar|a|e)|lan[cç](?:ar|a|e)|rod(?:ar|a|e)|open|launch)\\s+"
    r"(?:(?:o|a|os|as|meu|minha|um|uma|aplicativo|app|programa)\\s+)*"
    r"([a-zA-ZÀ-ÿ0-9._ -]+?)$",
    flags=re.IGNORECASE,
)

CLOSE_CMD_PATTERN = re.compile(
    r"^(?:(?:por\\s+favor|jarvis|ei\\s+jarvis|pode)\\s+)*"
    r"(?:fech(?:ar|a|e)|encerr(?:ar|a|e)|mat(?:ar|a|e)|sa(?:ir|ia)\\s+d[oa]|close|kill)\\s+"
    r"(?:(?:o|a|os|as|meu|minha|aplicativo|app|programa)\\s+)*"
    r"([a-zA-ZÀ-ÿ0-9._ -]+?)$",
    flags=re.IGNORECASE,
)


def index_desktop_entries() -> dict[str, tuple[str, list[str]]]:
    """Indexa arquivos .desktop do Fedora e Flatpak para abertura instantanea."""
    if DESKTOP_ENTRY_CACHE:
        return DESKTOP_ENTRY_CACHE
    home = Path.home()
    dirs = [
        home / ".local/share/applications",
        home / ".local/share/flatpak/exports/share/applications",
        Path("/var/lib/flatpak/exports/share/applications"),
        Path("/usr/share/applications"),
    ]
    field_re = re.compile(r"%[fFuUdDnNickvm]")
    for d in dirs:
        if not d.is_dir():
            continue
        for f in d.glob("*.desktop"):
            try:
                p = configparser.ConfigParser(interpolation=None, strict=False)
                p.read(f, encoding="utf-8")
                if "Desktop Entry" not in p:
                    continue
                entry = p["Desktop Entry"]
                if entry.get("NoDisplay", "false").lower() == "true":
                    continue
                exec_raw = field_re.sub("", entry.get("Exec", "")).strip()
                argv = [a for a in shlex.split(exec_raw) if a]
                if not argv:
                    continue
                for name in (entry.get("Name", ""), entry.get("Name[pt_BR]", ""), f.stem.split(".")[-1]):
                    key = name.strip().lower()
                    if len(key) >= 2 and key not in DESKTOP_ENTRY_CACHE:
                        DESKTOP_ENTRY_CACHE[key] = (f.name, argv)
            except Exception:
                continue
    return DESKTOP_ENTRY_CACHE


def launch_detached_app(argv: list[str]) -> bool:
    """Inicia aplicativo em escopo systemd --user isolado, imune ao sandbox do agy."""
    env = build_desktop_environment()
    if shutil.which("systemd-run") is not None:
        slug = re.sub(r"[^a-zA-Z0-9_-]", "-", Path(argv[0]).name.lower())
        unit = f"jarvis-app-{slug}-{int(time.time() * 1000) % 100000}"
        cmd = ["systemd-run", "--user", "--scope", "--collect", f"--unit={unit}", *argv]
    else:
        cmd = argv
    print(f"[Jarvis] Abrindo fora do sandbox: {' '.join(cmd)}", flush=True)
    subprocess.Popen(
        cmd,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        env=env,
        start_new_session=True,
    )
    return True


def try_execute_local_command(command_text: str) -> bool:
    """Roteador local zero-sandbox para apps e volume PipeWire (< 15ms)."""
    text = command_text.strip(" ,.;:!?-")
    lowered = text.lower()

    if any(k in lowered for k in ("aumentar volume", "subir volume")) and shutil.which("wpctl"):
        subprocess.run(["wpctl", "set-volume", "-l", "1.5", "@DEFAULT_AUDIO_SINK@", "10%+"], check=False)
        return True
    if any(k in lowered for k in ("diminuir volume", "baixar volume")) and shutil.which("wpctl"):
        subprocess.run(["wpctl", "set-volume", "@DEFAULT_AUDIO_SINK@", "10%-"], check=False)
        return True

    open_match = OPEN_CMD_PATTERN.match(text)
    if open_match:
        app_key = re.sub(r"\\s+", " ", open_match.group(1).strip().lower())
        for argv in APP_LAUNCH_ALIASES.get(app_key, []):
            if shutil.which(argv[0]) is not None:
                return launch_detached_app(argv)
        idx = index_desktop_entries()
        if app_key in idx and shutil.which(idx[app_key][1][0]) is not None:
            return launch_detached_app(idx[app_key][1])
        first_bin = app_key.split()[0]
        if shutil.which(first_bin) is not None:
            return launch_detached_app([first_bin])

    close_match = CLOSE_CMD_PATTERN.match(text)
    if close_match:
        app_key = re.sub(r"\\s+", " ", close_match.group(1).strip().lower())
        if "jarvis" in app_key:
            return False
        proc_name, flatpak_id = APP_CLOSE_ALIASES.get(app_key, (app_key.split()[0], None))
        if flatpak_id and shutil.which("flatpak"):
            subprocess.run(["flatpak", "kill", flatpak_id], check=False)
        subprocess.run(["pkill", "-TERM", "-i", "-f", proc_name], check=False)
        return True

    return False


def execute_agy_command(command_text: str) -> None:
    """Executa comando local zero-sandbox ou encaminha ao agente ${cmdBinary}."""
    if not command_text:
        print("[Jarvis] Stop word detectada sem comando valido. Ignorando.", flush=True)
        return
    if try_execute_local_command(command_text):
        return
    print(f'[Jarvis] Executando: ${cmdBinary} ${cmdSub} "{command_text}"', flush=True)
    try:
        subprocess.run(["${cmdBinary}", "${cmdSub}", command_text], check=False)
    except FileNotFoundError:
        print("[Jarvis] Erro: binario '${cmdBinary}' nao encontrado no PATH.", file=sys.stderr, flush=True)


def load_wake_word_model(model_name: str) -> WakeWordModel:
    """Carrega o modelo openWakeWord em ONNX, baixando os modelos locais se necessario."""
    try:
        return WakeWordModel(
            wakeword_models=[model_name],
            inference_framework="onnx",
        )
    except Exception:
        import openwakeword.utils

        print(f"[Jarvis] Baixando modelos openWakeWord para '{model_name}'...", flush=True)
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

    print(f"[Jarvis] Iniciando openWakeWord na CPU ({WAKE_WORD_MODEL})...", flush=True)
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

    print("[Jarvis] Escutando wake word em silencio na CPU...", flush=True)

    try:
        while running:
            raw_audio = audio_stream.read(CHUNK_SAMPLES, exception_on_overflow=False)
            audio_frame = np.frombuffer(raw_audio, dtype=np.int16)

            if not recording:
                predictions = oww_model.predict(audio_frame)
                score = max(predictions.values()) if predictions else 0.0
                if score >= WAKE_WORD_THRESHOLD:
                    print(f"[Jarvis] Wake word ativado ({score:.2f}). Iniciando gravacao...", flush=True)
                    recording = True
                    recording_chunks = []
                    now = time.monotonic()
                    last_transcribe_time = now
                    recording_started_at = now
                    last_voice_activity_at = now
                    speech_detected_in_turn = False
                    oww_model.reset()
            else:
                recording_chunks.append(audio_frame)
                now = time.monotonic()

                if compute_frame_rms(audio_frame) >= VAD_SPEECH_RMS_THRESHOLD:
                    speech_detected_in_turn = True
                    last_voice_activity_at = now

                vad_done = (
                    ENABLE_AUTO_VAD_STOP
                    and speech_detected_in_turn
                    and (now - recording_started_at) >= MIN_SPEECH_DURATION_SEC
                    and (now - last_voice_activity_at) >= VAD_SILENCE_DURATION_SEC
                )

                if vad_done or (now - last_transcribe_time >= TRANSCRIBE_INTERVAL_SEC):
                    last_transcribe_time = now
                    transcript = transcribe_buffer(whisper_model, recording_chunks)
                    has_stop, cleaned_command = clean_command_and_detect_stop(transcript)

                    if has_stop or (vad_done and cleaned_command):
                        recording = False
                        recording_chunks.clear()
                        execute_agy_command(cleaned_command)
                        oww_model.reset()
                    elif now - recording_started_at >= MAX_RECORDING_SEC:
                        print("[Jarvis] Timeout de gravacao. Limpando buffer.", flush=True)
                        recording = False
                        recording_chunks.clear()
                        oww_model.reset()
    finally:
        release_resources()

    return 0


if __name__ == "__main__":
    sys.exit(main())
`;
}

export function generateSystemdService(config: SystemdConfig): string {
  const user = config.user.trim() || 'luis';
  const pathEnv = config.extraPath.trim() || `/home/${user}/.local/bin:/usr/bin`;
  const venvPy = config.venvPythonPath.trim() || `/home/${user}/.local/share/jarvis-venv/bin/python`;
  const script = config.scriptPath.trim() || `/home/${user}/.local/bin/assistente_jarvis.py`;
  const uid = config.uid.trim() || '1000';

  const xdgLines = config.includeXdgRuntime
    ? `\nEnvironment="XDG_RUNTIME_DIR=/run/user/${uid}"\nEnvironment="DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/${uid}/bus"\nEnvironment="XDG_DATA_DIRS=/home/${user}/.local/share/flatpak/exports/share:/var/lib/flatpak/exports/share:/home/${user}/.local/share:/usr/local/share:/usr/share"`
    : '';

  const killModeLine = config.killModeProcess !== false ? '\nKillMode=process' : '';

  return `[Unit]
Description=Assistente Jarvis Offline
After=pipewire.service pipewire-pulse.service sound.target

[Service]
Type=simple
User=${user}
Environment="PATH=${pathEnv}"${xdgLines}
Environment="PYTHONUNBUFFERED=1"
ExecStart=${venvPy} ${script}${killModeLine}
KillSignal=SIGTERM
TimeoutStopSec=${config.timeoutStopSec}
Restart=no

[Install]
WantedBy=default.target
`;
}

export function generateThermalGuardScript(config: ThermalGuardConfig): string {
  return `#!/usr/bin/env bash
# Etapa 3: Integracao Termica & Gerenciamento de VRAM (Acer Nitro V15 - Fedora Linux)
set -euo pipefail

SERVICE_NAME="assistente-jarvis.service"
MAX_TEMP_C="${config.maxTempC}"
MAX_VRAM_MB="${config.maxVramMb}"
CHECK_INTERVAL_SEC="${config.checkIntervalSec}"

get_power_profile() {
  if command -v powerprofilesctl >/dev/null 2>&1; then
    powerprofilesctl get 2>/dev/null || echo "balanced"
    return
  fi
  if command -v gdbus >/dev/null 2>&1; then
    local dbus_out
    dbus_out="$(gdbus call --system --dest net.hadess.PowerProfiles --object-path /net/hadess/PowerProfiles --method org.freedesktop.DBus.Properties.Get net.hadess.PowerProfiles ActiveProfile 2>/dev/null || true)"
    if [[ "$dbus_out" =~ \\'([a-zA-Z0-9_-]+)\\' ]]; then
      echo "\${BASH_REMATCH[1]}"
      return
    fi
  fi
  if command -v tuned-adm >/dev/null 2>&1; then
    if tuned-adm active 2>/dev/null | grep -q "performance"; then
      echo "performance"
      return
    fi
  fi
  echo "balanced"
}

while true; do
  PROFILE="$(get_power_profile)"
  METRICS="$(nvidia-smi --query-gpu=temperature.gpu,memory.used --format=csv,noheader,nounits 2>/dev/null | head -n 1 || echo '45, 0')"
  GPU_TEMP="$(echo "$METRICS" | awk -F',' '{gsub(/[^0-9]/,"",$1); print $1}')"
  VRAM_USED="$(echo "$METRICS" | awk -F',' '{gsub(/[^0-9]/,"",$2); print $2}')"
  GPU_TEMP="\${GPU_TEMP:-45}"
  VRAM_USED="\${VRAM_USED:-0}"

  if systemctl --user is-active --quiet "$SERVICE_NAME" 2>/dev/null; then
    if [[ "$PROFILE" == "performance" ]] || [[ "$GPU_TEMP" -ge "$MAX_TEMP_C" ]] || [[ "$VRAM_USED" -ge "$MAX_VRAM_MB" ]]; then
      echo "[Jarvis-Thermal] Limite atingido (perfil=$PROFILE, temp=\${GPU_TEMP}C, vram=\${VRAM_USED}MB). Enviando SIGTERM..."
      systemctl --user stop "$SERVICE_NAME"
    fi
  fi

  sleep "$CHECK_INTERVAL_SEC"
done
`;
}

export function generateFedoraInstallBundle(
  pyConfig: PythonConfig,
  sysConfig: SystemdConfig,
  thermalConfig: ThermalGuardConfig
): string {
  const user = sysConfig.user.trim() || 'luis';
  const pyCode = generatePythonScript(pyConfig);
  const serviceCode = generateSystemdService(sysConfig);
  const thermalCode = generateThermalGuardScript(thermalConfig);

  return `#!/usr/bin/env bash
# Pacote de instalacao completo — Projeto Jarvis v2.0 (Acer Nitro V15 / Fedora Linux)
set -euo pipefail

USER_NAME="${user}"
BIN_DIR="/home/\${USER_NAME}/.local/bin"
VENV_DIR="/home/\${USER_NAME}/.local/share/jarvis-venv"
SYSTEMD_USER_DIR="/home/\${USER_NAME}/.config/systemd/user"

if ! python3 -c "import pyaudio" >/dev/null 2>&1; then
  echo "==> Instalando dependencias Fedora (PortAudio + PipeWire ALSA)..."
  sudo dnf install -y python3-devel portaudio-devel pipewire-alsa gcc-c++
fi

mkdir -p "\${BIN_DIR}" "/home/\${USER_NAME}/.local/share" "\${SYSTEMD_USER_DIR}"
python3 -m venv --system-site-packages "\${VENV_DIR}"
"\${VENV_DIR}/bin/pip" install --upgrade pip
"\${VENV_DIR}/bin/pip" install faster-whisper onnxruntime tqdm scipy scikit-learn requests nvidia-cublas-cu12 nvidia-cudnn-cu12
"\${VENV_DIR}/bin/pip" install --no-deps openwakeword==0.6.0
if ! "\${VENV_DIR}/bin/python" -c "import pyaudio" >/dev/null 2>&1; then
  "\${VENV_DIR}/bin/pip" install pyaudio
fi
"\${VENV_DIR}/bin/python" -c "import openwakeword.utils; openwakeword.utils.download_models()"

cat <<'EOF_JARVIS_PY' > "${sysConfig.scriptPath.trim() || `/home/${user}/.local/bin/assistente_jarvis.py`}"
${pyCode}EOF_JARVIS_PY
chmod +x "${sysConfig.scriptPath.trim() || `/home/${user}/.local/bin/assistente_jarvis.py`}"

cat <<'EOF_THERMAL_SH' > "\${BIN_DIR}/jarvis-thermal-guard.sh"
${thermalCode}EOF_THERMAL_SH
chmod +x "\${BIN_DIR}/jarvis-thermal-guard.sh"

cat <<'EOF_SERVICE' | grep -v '^User=' > "\${SYSTEMD_USER_DIR}/assistente-jarvis.service"
${serviceCode}EOF_SERVICE

systemctl --user daemon-reload
systemctl --user import-environment WAYLAND_DISPLAY DISPLAY XDG_RUNTIME_DIR DBUS_SESSION_BUS_ADDRESS XDG_DATA_DIRS || true
systemctl --user enable --now assistente-jarvis.service
echo "Projeto Jarvis v2.0 instalado e ativo! Logs: journalctl --user -u assistente-jarvis.service -f"
`;
}

export function createInitialPipelineState(whisperVramMb: number, wakeModel: string): PipelineState {
  return {
    phase: 'IDLE_CPU_WAKEWORD',
    micHeld: true,
    whisperVramMb,
    bufferDurationSec: 0,
    accumulatedTranscript: '',
    lastAgyCommand: null,
    commandHistory: [],
    logs: [
      {
        id: 1,
        timestamp: '00:00:00',
        level: 'info',
        message: `openWakeWord (${wakeModel}) iniciado na CPU; faster-whisper carregado na RTX 4060 (${whisperVramMb} MB VRAM).`,
      },
      {
        id: 2,
        timestamp: '00:00:01',
        level: 'info',
        message: 'Roteador Zero-Sandbox (.desktop + Flatpak + systemd-run --scope) e VAD híbrido ativos.',
      },
    ],
    nextId: 3,
  };
}

export function pipelineReducer(state: PipelineState, action: PipelineAction): PipelineState {
  switch (action.type) {
    case 'TRIGGER_WAKE_WORD': {
      if (state.phase === 'STOPPED_SIGTERM') {
        return state;
      }
      return {
        ...state,
        phase: 'RECORDING_BUFFER',
        bufferDurationSec: 0,
        accumulatedTranscript: '',
        logs: [
          {
            id: state.nextId,
            timestamp: action.timestamp,
            level: 'wake',
            message: `Wake word "${action.model}" detectado (score ${action.score.toFixed(2)}). Buffer numpy + VAD RMS iniciados.`,
          },
          ...state.logs,
        ],
        nextId: state.nextId + 1,
      };
    }

    case 'PUSH_AUDIO_CHUNK': {
      if (state.phase !== 'RECORDING_BUFFER') {
        return state;
      }
      const nextDuration = Number((state.bufferDurationSec + action.chunkSec).toFixed(1));
      const combined = [state.accumulatedTranscript, action.chunkTranscript.trim()]
        .filter(Boolean)
        .join(' ')
        .trim();

      const match = cleanStopWord(combined, action.stopWords);
      const shouldFinish = match.detected || Boolean(action.autoVadEnd && match.cleanedCommand);
      const newLogs: PipelineLogEntry[] = [
        {
          id: state.nextId,
          timestamp: action.timestamp,
          level: 'whisper',
          message: `Buffer ${nextDuration.toFixed(1)}s -> faster-whisper (CUDA float16 without_timestamps): "${combined || '(silêncio)'}"`,
        },
      ];
      let nextId = state.nextId + 1;

      if (shouldFinish) {
        const hasValidCmd = match.cleanedCommand.length > 0;
        const routeDecision = classifyVoiceCommand(
          match.cleanedCommand,
          action.commandBinary,
          action.commandSubcommand
        );
        const isDefaultLegacySub =
          action.commandBinary === 'agy' && action.commandSubcommand === 'run';
        const effectiveArgv = isDefaultLegacySub
          ? [action.commandBinary, action.commandSubcommand, match.cleanedCommand]
          : routeDecision.argv;

        const triggerReason = match.detected
          ? `Stop word "${match.matchedWord}" removida.`
          : 'Fim de fala detectado via VAD RMS (720ms de silêncio).';

        newLogs.unshift({
          id: nextId++,
          timestamp: action.timestamp,
          level: 'agy',
          message: hasValidCmd
            ? `${triggerReason} [${routeDecision.route} · ~${routeDecision.estimatedLatencyMs}ms] ${JSON.stringify(effectiveArgv)} executado; retornando a CPU idle.`
            : `Stop word detectada sem comando válido. Buffer descartado; retornando a CPU idle.`,
        });

        const nextHistory = hasValidCmd
          ? [
              {
                id: nextId++,
                timestamp: action.timestamp,
                rawTranscript: combined,
                cleanedCommand: match.cleanedCommand,
                durationSec: nextDuration,
                argv: effectiveArgv,
                route: routeDecision.route,
                estimatedLatencyMs: routeDecision.estimatedLatencyMs,
              },
              ...state.commandHistory,
            ]
          : state.commandHistory;

        return {
          ...state,
          phase: 'IDLE_CPU_WAKEWORD',
          bufferDurationSec: 0,
          accumulatedTranscript: '',
          lastAgyCommand: hasValidCmd ? match.cleanedCommand : state.lastAgyCommand,
          commandHistory: nextHistory,
          logs: [...newLogs, ...state.logs],
          nextId,
        };
      }

      if (nextDuration >= action.maxRecordingSec) {
        newLogs.unshift({
          id: nextId++,
          timestamp: action.timestamp,
          level: 'info',
          message: `Tempo máximo (${action.maxRecordingSec}s) atingido sem stop word. Buffer limpo; retornando a CPU idle.`,
        });
        return {
          ...state,
          phase: 'IDLE_CPU_WAKEWORD',
          bufferDurationSec: 0,
          accumulatedTranscript: '',
          logs: [...newLogs, ...state.logs],
          nextId,
        };
      }

      return {
        ...state,
        bufferDurationSec: nextDuration,
        accumulatedTranscript: combined,
        logs: [...newLogs, ...state.logs],
        nextId,
      };
    }

    case 'SEND_SIGTERM': {
      return {
        ...state,
        phase: 'STOPPED_SIGTERM',
        micHeld: false,
        whisperVramMb: 0,
        bufferDurationSec: 0,
        accumulatedTranscript: '',
        logs: [
          {
            id: state.nextId + 1,
            timestamp: action.timestamp,
            level: 'signal',
            message: 'Microfone PipeWire fechado, Whisper descarregado (0 MB VRAM) e apps abertos preservados (KillMode=process).',
          },
          {
            id: state.nextId,
            timestamp: action.timestamp,
            level: 'signal',
            message: 'Sinal SIGTERM interceptado via signal.signal(). Executando release_resources()...',
          },
          ...state.logs,
        ],
        nextId: state.nextId + 2,
      };
    }

    case 'RESTART_SERVICE': {
      return {
        ...state,
        phase: 'IDLE_CPU_WAKEWORD',
        micHeld: true,
        whisperVramMb: action.whisperVramMb,
        bufferDurationSec: 0,
        accumulatedTranscript: '',
        logs: [
          {
            id: state.nextId,
            timestamp: action.timestamp,
            level: 'info',
            message: `Serviço reiniciado via systemctl. openWakeWord (${action.model}) na CPU e Whisper (${action.whisperVramMb} MB VRAM) pronto.`,
          },
          ...state.logs,
        ],
        nextId: state.nextId + 1,
      };
    }

    case 'SYNC_VRAM': {
      if (state.phase === 'STOPPED_SIGTERM') {
        return state;
      }
      return {
        ...state,
        whisperVramMb: action.whisperVramMb,
      };
    }

    case 'CLEAR_LOGS': {
      return {
        ...state,
        logs: [],
      };
    }

    default:
      return state;
  }
}
