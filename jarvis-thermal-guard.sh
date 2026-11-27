#!/usr/bin/env bash
# Etapa 3: Integracao Termica & Gerenciamento de VRAM (Acer Nitro V15 - Fedora Linux)
# Monitora temperatura da RTX 4060, uso de VRAM (8GB) e perfil de energia (powerprofilesctl / tuned-ppd).
# Quando o notebook entra em modo Desempenho/Jogo ou a GPU supera os limites seguros,
# envia SIGTERM limpo ao servico assistente-jarvis.service para liberar 100% da VRAM.

set -euo pipefail

SERVICE_NAME="assistente-jarvis.service"
MAX_TEMP_C="${JARVIS_MAX_TEMP_C:-78}"
MAX_EXTERNAL_VRAM_MB="${JARVIS_MAX_VRAM_MB:-5800}"
CHECK_INTERVAL_SEC="${JARVIS_CHECK_INTERVAL:-5}"

get_power_profile() {
  if command -v powerprofilesctl >/dev/null 2>&1; then
    powerprofilesctl get 2>/dev/null || echo "balanced"
    return
  fi
  if command -v gdbus >/dev/null 2>&1; then
    local dbus_out
    dbus_out="$(gdbus call --system \
      --dest net.hadess.PowerProfiles \
      --object-path /net/hadess/PowerProfiles \
      --method org.freedesktop.DBus.Properties.Get \
      net.hadess.PowerProfiles ActiveProfile 2>/dev/null || true)"
    if [[ "$dbus_out" =~ \'([a-zA-Z0-9_-]+)\' ]]; then
      echo "${BASH_REMATCH[1]}"
      return
    fi
  fi
  if command -v tuned-adm >/dev/null 2>&1; then
    local tuned_out
    tuned_out="$(tuned-adm active 2>/dev/null || true)"
    if [[ "$tuned_out" == *"performance"* ]]; then
      echo "performance"
      return
    fi
  fi
  echo "balanced"
}

get_gpu_metrics() {
  if command -v nvidia-smi >/dev/null 2>&1; then
    nvidia-smi --query-gpu=temperature.gpu,memory.used --format=csv,noheader,nounits 2>/dev/null | head -n 1 || echo "45, 0"
  else
    echo "45, 0"
  fi
}

echo "[Jarvis-Thermal] Monitorando Acer Nitro V15 (RTX 4060 8GB) a cada ${CHECK_INTERVAL_SEC}s..."

while true; do
  PROFILE="$(get_power_profile)"
  METRICS="$(get_gpu_metrics)"
  GPU_TEMP="$(echo "$METRICS" | awk -F',' '{gsub(/[^0-9]/,"",$1); print $1}')"
  VRAM_USED="$(echo "$METRICS" | awk -F',' '{gsub(/[^0-9]/,"",$2); print $2}')"
  GPU_TEMP="${GPU_TEMP:-45}"
  VRAM_USED="${VRAM_USED:-0}"

  SERVICE_SCOPE=""
  if systemctl --user is-active --quiet "$SERVICE_NAME" 2>/dev/null; then
    SERVICE_SCOPE="user"
  elif systemctl is-active --quiet "$SERVICE_NAME" 2>/dev/null; then
    SERVICE_SCOPE="system"
  fi

  SHOULD_STOP="no"
  REASON=""

  if [[ "$PROFILE" == "performance" ]]; then
    SHOULD_STOP="yes"
    REASON="Perfil termico em modo performance (Acer Nitro V15)"
  elif [[ "$GPU_TEMP" -ge "$MAX_TEMP_C" ]]; then
    SHOULD_STOP="yes"
    REASON="Temperatura GPU RTX 4060 (${GPU_TEMP}C) >= limite (${MAX_TEMP_C}C)"
  elif [[ "$VRAM_USED" -ge "$MAX_EXTERNAL_VRAM_MB" ]]; then
    SHOULD_STOP="yes"
    REASON="Pressao de VRAM (${VRAM_USED}MB / 8192MB)"
  fi

  if [[ "$SHOULD_STOP" == "yes" && -n "$SERVICE_SCOPE" ]]; then
    echo "[Jarvis-Thermal] ${REASON}. Enviando SIGTERM para ${SERVICE_NAME} (${SERVICE_SCOPE})..."
    if [[ "$SERVICE_SCOPE" == "user" ]]; then
      systemctl --user stop "$SERVICE_NAME"
    else
      systemctl stop "$SERVICE_NAME"
    fi
  fi

  sleep "$CHECK_INTERVAL_SEC"
done
