import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyVoiceCommand,
  cleanStopWord,
  createInitialPipelineState,
  DEFAULT_PYTHON_CONFIG,
  DEFAULT_SYSTEMD_CONFIG,
  DEFAULT_THERMAL_CONFIG,
  estimateWhisperVramMb,
  evaluateThermalVramState,
  generateFedoraInstallBundle,
  generatePythonScript,
  generateSystemdService,
  generateThermalGuardScript,
  pipelineReducer,
  validateSystemdConfig,
} from './jarvisGenerator';

test('cleanStopWord detects and strips "okay" and "ok" without corrupting words like notebook', () => {
  const res1 = cleanStopWord('abrir o terminal e verificar a gpu okay');
  assert.equal(res1.detected, true);
  assert.equal(res1.matchedWord, 'okay');
  assert.equal(res1.cleanedCommand, 'abrir o terminal e verificar a gpu');

  const res2 = cleanStopWord('checar temperatura do notebook ok!');
  assert.equal(res2.detected, true);
  assert.equal(res2.matchedWord, 'ok');
  assert.equal(res2.cleanedCommand, 'checar temperatura do notebook');

  const res3 = cleanStopWord('verificar bateria do notebook');
  assert.equal(res3.detected, false);
  assert.equal(res3.cleanedCommand, 'verificar bateria do notebook');

  const res4 = cleanStopWord('abrir configuração do áudio OKAY.');
  assert.equal(res4.detected, true);
  assert.equal(res4.cleanedCommand, 'abrir configuração do áudio');

  const res5 = cleanStopWord('ok.');
  assert.equal(res5.detected, true);
  assert.equal(res5.cleanedCommand, '');
});

test('classifyVoiceCommand routes open/close apps and volume shortcuts outside agy sandbox', () => {
  const openChrome = classifyVoiceCommand('Por favor Jarvis abra o Google Chrome');
  assert.equal(openChrome.route, 'LOCAL_APP_OPEN');
  assert.equal(openChrome.sandboxProtected, true);
  assert.ok(openChrome.estimatedLatencyMs < 50);
  assert.deepEqual(openChrome.argv, [
    'systemd-run',
    '--user',
    '--scope',
    '--collect',
    'google-chrome',
  ]);

  const closeSpotify = classifyVoiceCommand('Fechar o aplicativo Spotify');
  assert.equal(closeSpotify.route, 'LOCAL_APP_CLOSE');
  assert.deepEqual(closeSpotify.argv, ['pkill', '-TERM', '-i', '-f', 'spotify']);

  const vol = classifyVoiceCommand('Aumentar volume');
  assert.equal(vol.route, 'LOCAL_SYSTEM_SHORTCUT');
  assert.equal(vol.argv[0], 'wpctl');

  const agyTask = classifyVoiceCommand('Analisar uso de CPU e gerar resumo');
  assert.equal(agyTask.route, 'AGY_AGENT');
  assert.deepEqual(agyTask.argv, ['agy', '-p', 'Analisar uso de CPU e gerar resumo']);
});

test('generatePythonScript includes v2.0 zero-sandbox launcher, .desktop indexer, VAD RMS, and SIGTERM/SIGINT', () => {
  const code = generatePythonScript({
    ...DEFAULT_PYTHON_CONFIG,
    wakeWordModel: 'alexa',
    bufferIntervalSec: 1.5,
  });

  for (const required of [
    'import pyaudio',
    'import numpy as np',
    'from faster_whisper import WhisperModel',
    'from openwakeword.model import Model',
    'import subprocess',
    'import signal',
    'import time',
    'signal.SIGTERM',
    'signal.SIGINT',
    'WHISPER_DEVICE = "cuda"',
    'without_timestamps=True',
    'index_desktop_entries()',
    'systemd-run',
    'WAKE_WORD_MODEL = os.environ.get("JARVIS_WAKE_MODEL", "alexa")',
    'TRANSCRIBE_INTERVAL_SEC = 1.5',
    'subprocess.run(["agy", "-p", command_text]',
  ]) {
    assert.ok(code.includes(required), `Expected generated python code to include: ${required}`);
  }
});

test('generatePythonScript handles single stop word tuple syntax cleanly', () => {
  const code = generatePythonScript({
    ...DEFAULT_PYTHON_CONFIG,
    stopWords: ['encerrar'],
  });
  assert.ok(code.includes('STOP_WORDS = ("encerrar",)'));
});

test('generateSystemdService emits KillMode=process, Flatpak XDG_DATA_DIRS, and required Stage 2 unit directives', () => {
  const unit = generateSystemdService(DEFAULT_SYSTEMD_CONFIG);

  for (const required of [
    '[Unit]',
    'Description=Assistente Jarvis Offline',
    'After=pipewire.service pipewire-pulse.service sound.target',
    '[Service]',
    'Type=simple',
    'User=luis',
    'Environment="PATH=/home/luis/.local/bin:/usr/bin"',
    'Environment="XDG_RUNTIME_DIR=/run/user/1000"',
    'Environment="DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus"',
    'flatpak/exports/share',
    'ExecStart=/home/luis/.local/share/jarvis-venv/bin/python /home/luis/.local/bin/assistente_jarvis.py',
    'KillMode=process',
    'KillSignal=SIGTERM',
    'Restart=no',
    '[Install]',
    'WantedBy=default.target',
  ]) {
    assert.ok(unit.includes(required), `Expected systemd unit to include: ${required}`);
  }

  const withoutXdg = generateSystemdService({
    ...DEFAULT_SYSTEMD_CONFIG,
    includeXdgRuntime: false,
  });
  assert.equal(withoutXdg.includes('XDG_RUNTIME_DIR'), false);
});

test('validateSystemdConfig catches invalid username, relative paths, and empty PATH', () => {
  const errors = validateSystemdConfig({
    ...DEFAULT_SYSTEMD_CONFIG,
    user: 'Invalid User',
    venvPythonPath: 'venv/bin/python',
    scriptPath: 'assistente_jarvis.py',
    extraPath: '',
  });
  assert.ok(errors.user);
  assert.ok(errors.venvPythonPath);
  assert.ok(errors.scriptPath);
  assert.ok(errors.extraPath);

  const valid = validateSystemdConfig(DEFAULT_SYSTEMD_CONFIG);
  assert.equal(Object.keys(valid).length, 0);
});

test('evaluateThermalVramState triggers SIGTERM on performance profile, high temp, or VRAM pressure', () => {
  const nominal = evaluateThermalVramState(DEFAULT_THERMAL_CONFIG);
  assert.equal(nominal.shouldStopService, false);
  assert.equal(nominal.decisionCode, 'ACTIVE');
  assert.equal(nominal.whisperVramMb, estimateWhisperVramMb('small', 'float16'));

  const perf = evaluateThermalVramState({ ...DEFAULT_THERMAL_CONFIG, profile: 'performance' });
  assert.equal(perf.shouldStopService, true);
  assert.equal(perf.decisionCode, 'STOP_SIGTERM_PROFILE');
  assert.equal(perf.whisperVramMb, 0);

  const hot = evaluateThermalVramState({ ...DEFAULT_THERMAL_CONFIG, gpuTempC: 82 });
  assert.equal(hot.shouldStopService, true);
  assert.equal(hot.decisionCode, 'STOP_SIGTERM_THERMAL');
  assert.equal(hot.whisperVramMb, 0);

  const vramPressure = evaluateThermalVramState({ ...DEFAULT_THERMAL_CONFIG, externalVramMb: 5600 });
  assert.equal(vramPressure.shouldStopService, true);
  assert.equal(vramPressure.decisionCode, 'STOP_SIGTERM_VRAM');
  assert.equal(vramPressure.whisperVramMb, 0);
});

test('generateThermalGuardScript and generateFedoraInstallBundle embed configured thresholds and all artifacts', () => {
  const guard = generateThermalGuardScript({
    ...DEFAULT_THERMAL_CONFIG,
    maxTempC: 75,
    maxVramMb: 5200,
  });
  assert.ok(guard.includes('MAX_TEMP_C="75"'));
  assert.ok(guard.includes('MAX_VRAM_MB="5200"'));
  assert.ok(guard.includes('systemctl --user stop "$SERVICE_NAME"'));

  const bundle = generateFedoraInstallBundle(
    DEFAULT_PYTHON_CONFIG,
    DEFAULT_SYSTEMD_CONFIG,
    DEFAULT_THERMAL_CONFIG
  );
  assert.ok(bundle.includes('#!/usr/bin/env bash'));
  assert.ok(bundle.includes('EOF_JARVIS_PY'));
  assert.ok(bundle.includes('EOF_THERMAL_SH'));
  assert.ok(bundle.includes('EOF_SERVICE'));
  assert.ok(bundle.includes('systemctl --user enable --now assistente-jarvis.service'));
});

test('pipelineReducer executes full wake -> buffer -> stop word -> agy/local route -> SIGTERM -> restart lifecycle', () => {
  let state = createInitialPipelineState(1180, 'hey_jarvis');
  assert.equal(state.phase, 'IDLE_CPU_WAKEWORD');
  assert.equal(state.whisperVramMb, 1180);

  state = pipelineReducer(state, { type: 'SYNC_VRAM', whisperVramMb: 480 });
  assert.equal(state.whisperVramMb, 480);

  state = pipelineReducer(state, {
    type: 'TRIGGER_WAKE_WORD',
    score: 0.87,
    model: 'hey_jarvis',
    timestamp: '10:00:02',
  });
  assert.equal(state.phase, 'RECORDING_BUFFER');

  state = pipelineReducer(state, {
    type: 'PUSH_AUDIO_CHUNK',
    chunkSec: 2.0,
    chunkTranscript: 'abrir monitor de sistema',
    stopWords: ['okay', 'ok'],
    commandBinary: 'agy',
    commandSubcommand: 'run',
    maxRecordingSec: 30,
    timestamp: '10:00:04',
  });
  assert.equal(state.phase, 'RECORDING_BUFFER');
  assert.equal(state.bufferDurationSec, 2.0);
  assert.equal(state.commandHistory.length, 0);

  state = pipelineReducer(state, {
    type: 'PUSH_AUDIO_CHUNK',
    chunkSec: 2.0,
    chunkTranscript: 'e checar temperatura okay',
    stopWords: ['okay', 'ok'],
    commandBinary: 'agy',
    commandSubcommand: 'run',
    maxRecordingSec: 30,
    timestamp: '10:00:06',
  });
  assert.equal(state.phase, 'IDLE_CPU_WAKEWORD');
  assert.equal(state.bufferDurationSec, 0);
  assert.equal(state.commandHistory.length, 1);
  assert.deepEqual(state.commandHistory[0].argv, [
    'agy',
    'run',
    'abrir monitor de sistema e checar temperatura',
  ]);

  state = pipelineReducer(state, {
    type: 'SEND_SIGTERM',
    timestamp: '10:00:40',
  });
  assert.equal(state.phase, 'STOPPED_SIGTERM');
  assert.equal(state.micHeld, false);
  assert.equal(state.whisperVramMb, 0);

  state = pipelineReducer(state, {
    type: 'RESTART_SERVICE',
    whisperVramMb: 1180,
    model: 'hey_jarvis',
    timestamp: '10:00:45',
  });
  assert.equal(state.phase, 'IDLE_CPU_WAKEWORD');
  assert.equal(state.micHeld, true);
  assert.equal(state.whisperVramMb, 1180);

  state = pipelineReducer(state, { type: 'CLEAR_LOGS' });
  assert.equal(state.logs.length, 0);
});
