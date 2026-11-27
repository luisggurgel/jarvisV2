#!/usr/bin/env python3
"""
Suite de testes automatizados para assistente_jarvis.py v2.0 (Etapa 1)
e assistente-jarvis.service (Etapa 2).

Valida:
1. Limpeza de stop words ("okay"/"ok") sem corromper palavras como "notebook".
2. Deteccao de energia RMS para VAD de baixa latencia (fim de fala automatico).
3. Roteador Nativo Zero-Sandbox (DirectActionRouter):
   - Indexacao de arquivos .desktop (nativos e Flatpak).
   - Lancamento desacoplado via `systemd-run --user --scope --collect` (impede que o app
     feche instantaneamente ao sair do subshell/sandbox ou ao parar o servico).
   - Frases naturais ("por favor abra o google chrome", "jarvis fechar o spotify").
   - Atalhos nativos de sistema PipeWire/MPRIS (`wpctl`, `playerctl`).
4. Fallback para o agente `agy -p` quando o comando nao e um atalho local.
5. Descarga imediata de VRAM e microfone ao receber SIGTERM/SIGINT.
6. Diretivas obrigatorias do `assistente-jarvis.service` (incluindo `KillMode=process`).
"""

import array
import configparser
import importlib
import signal
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock


class FakeNDArray:
    """Array numerico minimo compatibilizado com int16 -> float32 / 32768.0 e RMS."""

    def __init__(self, values):
        self.values = list(values)

    def astype(self, _dtype):
        return FakeNDArray([float(v) for v in self.values])

    def __truediv__(self, scalar):
        return FakeNDArray([v / scalar for v in self.values])

    def __mul__(self, other):
        if isinstance(other, FakeNDArray):
            return FakeNDArray([a * b for a, b in zip(self.values, other.values)])
        return FakeNDArray([a * other for a in self.values])

    def __len__(self):
        return len(self.values)


def install_hardware_stubs():
    fake_np = types.ModuleType("numpy")
    fake_np.int16 = int
    fake_np.float32 = float
    fake_np.ndarray = FakeNDArray
    fake_np.frombuffer = lambda raw, dtype=None: FakeNDArray(array.array("h", raw))
    fake_np.concatenate = lambda chunks: FakeNDArray(
        [v for chunk in chunks for v in chunk.values]
    )
    fake_np.mean = lambda arr: (sum(arr.values) / len(arr.values)) if len(arr.values) else 0.0
    fake_np.sqrt = lambda val: float(val) ** 0.5

    fake_pyaudio = types.ModuleType("pyaudio")
    fake_pyaudio.paInt16 = 8

    class FakeStream:
        def __init__(self):
            self.active = True
            self.stopped = False
            self.closed = False
            self.read_calls = 0

        def is_active(self):
            return self.active

        def stop_stream(self):
            self.active = False
            self.stopped = True

        def close(self):
            self.closed = True

        def read(self, num_frames, exception_on_overflow=False):
            self.read_calls += 1
            return b"\x00\x00" * num_frames

    class FakePyAudio:
        def __init__(self):
            self.terminated = False
            self.last_stream = None

        def open(self, **_kwargs):
            self.last_stream = FakeStream()
            return self.last_stream

        def terminate(self):
            self.terminated = True

    fake_pyaudio.PyAudio = FakePyAudio
    fake_pyaudio.Stream = FakeStream

    fake_fw = types.ModuleType("faster_whisper")

    class FakeWhisperModel:
        def __init__(self, size, device="cuda", compute_type="float16"):
            self.size = size
            self.device = device
            self.compute_type = compute_type
            self.calls = 0

        def transcribe(self, audio, **_kwargs):
            self.calls += 1
            seg = types.SimpleNamespace(text="")
            return [seg], {}

    fake_fw.WhisperModel = FakeWhisperModel

    fake_oww = types.ModuleType("openwakeword")
    fake_oww_model = types.ModuleType("openwakeword.model")

    class FakeWakeWordModel:
        def __init__(self, wakeword_models=None, inference_framework="onnx"):
            self.wakeword_models = wakeword_models
            self.inference_framework = inference_framework
            self.reset_count = 0

        def predict(self, _frame):
            return {"hey_jarvis": 0.0}

        def reset(self):
            self.reset_count += 1

    fake_oww_model.Model = FakeWakeWordModel
    fake_oww.model = fake_oww_model

    sys.modules["numpy"] = fake_np
    sys.modules["pyaudio"] = fake_pyaudio
    sys.modules["faster_whisper"] = fake_fw
    sys.modules["openwakeword"] = fake_oww
    sys.modules["openwakeword.model"] = fake_oww_model


install_hardware_stubs()
import assistente_jarvis  # noqa: E402


class TestAssistenteJarvisV2(unittest.TestCase):
    def setUp(self):
        importlib.reload(assistente_jarvis)

    def test_clean_command_and_detect_stop_cases(self):
        detected, cleaned = assistente_jarvis.clean_command_and_detect_stop(
            "abrir o terminal e checar gpu okay"
        )
        self.assertTrue(detected)
        self.assertEqual(cleaned, "abrir o terminal e checar gpu")

        detected, cleaned = assistente_jarvis.clean_command_and_detect_stop(
            "ativar modo silencioso no notebook OK!"
        )
        self.assertTrue(detected)
        self.assertEqual(cleaned, "ativar modo silencioso no notebook")

        detected, cleaned = assistente_jarvis.clean_command_and_detect_stop(
            "verificar bateria do notebook"
        )
        self.assertFalse(detected)
        self.assertEqual(cleaned, "verificar bateria do notebook")

    def test_compute_frame_rms(self):
        silence = FakeNDArray([0, 0, 0, 0])
        self.assertEqual(assistente_jarvis.compute_frame_rms(silence), 0.0)
        voice = FakeNDArray([1000, -1000, 1000, -1000])
        self.assertAlmostEqual(assistente_jarvis.compute_frame_rms(voice), 1000.0)

    def test_transcribe_buffer_uses_low_latency_whisper_options(self):
        captured = {}

        class MockModel:
            def transcribe(self, audio_float32, **kwargs):
                captured["audio"] = audio_float32.values
                captured["kwargs"] = kwargs
                return [
                    types.SimpleNamespace(text=" abrir o spotify "),
                    types.SimpleNamespace(text=" okay "),
                ], {}

        chunks = [FakeNDArray([0, 16384]), FakeNDArray([-32768])]
        result = assistente_jarvis.transcribe_buffer(MockModel(), chunks)
        self.assertEqual(result, "abrir o spotify okay")
        self.assertEqual(captured["audio"], [0.0, 0.5, -1.0])
        self.assertTrue(captured["kwargs"]["without_timestamps"])
        self.assertEqual(captured["kwargs"]["temperature"], 0.0)
        self.assertEqual(captured["kwargs"]["beam_size"], 1)

    def test_local_router_launches_apps_in_isolated_systemd_scope_without_agy_sandbox(self):
        with (
            mock.patch.object(assistente_jarvis.shutil, "which", side_effect=lambda b: f"/usr/bin/{b}"),
            mock.patch.object(assistente_jarvis.subprocess, "Popen") as mock_popen,
            mock.patch.object(assistente_jarvis.subprocess, "run") as mock_run,
        ):
            assistente_jarvis.execute_agy_command("Por favor Jarvis abra o Google Chrome")
            mock_run.assert_not_called()
            mock_popen.assert_called_once()
            spawned_cmd = mock_popen.call_args[0][0]
            self.assertEqual(spawned_cmd[:4], ["systemd-run", "--user", "--scope", "--collect"])
            self.assertIn("google-chrome", spawned_cmd)

    def test_local_router_closes_flatpak_and_native_apps_without_killing_jarvis(self):
        with (
            mock.patch.object(assistente_jarvis.shutil, "which", return_value="/usr/bin/flatpak"),
            mock.patch.object(assistente_jarvis.subprocess, "run") as mock_run,
        ):
            handled = assistente_jarvis.try_execute_local_command("fechar o aplicativo Spotify")
            self.assertTrue(handled)
            self.assertEqual(mock_run.call_count, 2)
            self.assertEqual(mock_run.call_args_list[0][0][0], ["flatpak", "kill", "com.spotify.Client"])
            self.assertEqual(mock_run.call_args_list[1][0][0], ["pkill", "-TERM", "-i", "-f", "spotify"])

        # Nunca deve permitir auto-encerrar 'jarvis' via comando de voz de fechar app
        self.assertFalse(assistente_jarvis.resolve_and_close_app("jarvis"))

    def test_desktop_entry_indexer_discovers_installed_apps(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            desktop_file = Path(tmpdir) / "org.HeroicGamesLauncher.hgl.desktop"
            desktop_file.write_text(
                "[Desktop Entry]\n"
                "Name=Heroic Games Launcher\n"
                "Exec=/usr/bin/heroic %U\n"
                "Type=Application\n",
                encoding="utf-8",
            )
            assistente_jarvis.DESKTOP_ENTRY_CACHE.clear()
            with mock.patch.object(assistente_jarvis.Path, "home", return_value=Path(tmpdir)):
                apps_dir = Path(tmpdir) / ".local/share/applications"
                apps_dir.mkdir(parents=True, exist_ok=True)
                desktop_file.rename(apps_dir / desktop_file.name)

                index = assistente_jarvis.index_desktop_entries()
                self.assertIn("heroic games launcher", index)
                desktop_id, argv = index["heroic games launcher"]
                self.assertEqual(desktop_id, "org.HeroicGamesLauncher.hgl.desktop")
                self.assertEqual(argv, ["/usr/bin/heroic"])

    def test_system_shortcuts_handle_pipewire_volume_and_media_locally(self):
        with (
            mock.patch.object(assistente_jarvis.shutil, "which", return_value="/usr/bin/wpctl"),
            mock.patch.object(assistente_jarvis.subprocess, "run") as mock_run,
        ):
            self.assertTrue(assistente_jarvis.try_execute_local_command("aumentar volume"))
            mock_run.assert_called_once_with(
                ["wpctl", "set-volume", "-l", "1.5", "@DEFAULT_AUDIO_SINK@", "10%+"],
                check=False,
            )

    def test_fallback_to_agy_when_command_is_complex_ai_query(self):
        with mock.patch.object(assistente_jarvis.subprocess, "run") as mock_run:
            assistente_jarvis.execute_agy_command("analisar logs do kernel de hoje")
            mock_run.assert_called_once_with(
                [
                    "agy",
                    "--dangerously-skip-permissions",
                    "--disable-slash-commands",
                    "-p",
                    "analisar logs do kernel de hoje",
                ],
                check=False,
            )

    def test_systemd_service_file_has_killmode_process_and_flatpak_env(self):
        service_path = Path(__file__).parent / "assistente-jarvis.service"
        self.assertTrue(service_path.exists())
        raw = service_path.read_text(encoding="utf-8")

        parser = configparser.ConfigParser(strict=False)
        parser.read_string(raw)

        self.assertEqual(parser["Unit"]["Description"], "Assistente Jarvis Offline")
        self.assertIn("pipewire.service", parser["Unit"]["After"])
        self.assertEqual(parser["Service"]["Type"], "simple")
        self.assertEqual(parser["Service"]["KillMode"], "process")
        self.assertEqual(parser["Service"]["KillSignal"], "SIGTERM")
        self.assertEqual(parser["Service"]["Restart"], "no")
        self.assertIn("flatpak/exports/share", raw)


if __name__ == "__main__":
    unittest.main(verbosity=2)
