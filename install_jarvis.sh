#!/usr/bin/env bash
# Instalador automatizado do Projeto Jarvis v2.0 para Fedora Linux (Wayland / PipeWire)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
USER_NAME="${USER:-luis}"
USER_HOME="${HOME:-/home/${USER_NAME}}"
VENV_DIR="${USER_HOME}/.local/share/jarvis-venv"
BIN_DIR="${USER_HOME}/.local/bin"
SYSTEMD_USER_DIR="${USER_HOME}/.config/systemd/user"

echo "==> [1/5] Verificando dependencias do sistema (PortAudio / PipeWire ALSA)..."
if ! python3 -c "import pyaudio" >/dev/null 2>&1; then
  echo "PyAudio nao encontrado no Python do sistema; instalando dependencias de compilacao..."
  sudo dnf install -y python3-devel portaudio-devel pipewire-alsa gcc-c++
fi

echo "==> [2/5] Criando virtualenv em ${VENV_DIR} e instalando pacotes Python + CUDA..."
mkdir -p "${BIN_DIR}" "${USER_HOME}/.local/share" "${SYSTEMD_USER_DIR}"
python3 -m venv --system-site-packages "${VENV_DIR}"
"${VENV_DIR}/bin/pip" install --upgrade pip
"${VENV_DIR}/bin/pip" install faster-whisper onnxruntime tqdm scipy scikit-learn requests nvidia-cublas-cu12 nvidia-cudnn-cu12
"${VENV_DIR}/bin/pip" install --no-deps openwakeword==0.6.0
if ! "${VENV_DIR}/bin/python" -c "import pyaudio" >/dev/null 2>&1; then
  "${VENV_DIR}/bin/pip" install pyaudio
fi

echo "==> [3/5] Baixando modelos locais do openWakeWord..."
"${VENV_DIR}/bin/python" -c "import openwakeword.utils; openwakeword.utils.download_models()"

echo "==> [4/5] Instalando assistente_jarvis.py e jarvis-thermal-guard.sh em ${BIN_DIR}..."
install -m 755 "${SCRIPT_DIR}/assistente_jarvis.py" "${BIN_DIR}/assistente_jarvis.py"
install -m 755 "${SCRIPT_DIR}/jarvis-thermal-guard.sh" "${BIN_DIR}/jarvis-thermal-guard.sh"

echo "==> [5/5] Registrando servicos systemd de usuario (com KillMode=process) em ${SYSTEMD_USER_DIR}..."
grep -v '^User=' "${SCRIPT_DIR}/assistente-jarvis.service" > "${SYSTEMD_USER_DIR}/assistente-jarvis.service"
install -m 644 "${SCRIPT_DIR}/jarvis-thermal-guard.service" "${SYSTEMD_USER_DIR}/jarvis-thermal-guard.service"
systemctl --user daemon-reload
systemctl --user import-environment WAYLAND_DISPLAY DISPLAY XDG_RUNTIME_DIR DBUS_SESSION_BUS_ADDRESS XDG_DATA_DIRS || true
systemctl --user enable --now assistente-jarvis.service jarvis-thermal-guard.service

echo "Concluido! Verifique os logs com: journalctl --user -u assistente-jarvis.service -f"
