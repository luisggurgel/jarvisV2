import { useState } from 'react';
import { AlertTriangle, Check, Copy, Terminal } from 'lucide-react';
import {
  generateSystemdService,
  SystemdConfig,
  validateSystemdConfig,
} from '../lib/jarvisGenerator';
import { CodeArtifactPanel } from './CodeArtifactPanel';

interface StageTwoSystemdViewProps {
  config: SystemdConfig;
  onChange: (next: SystemdConfig) => void;
}

export function StageTwoSystemdView({ config, onChange }: StageTwoSystemdViewProps) {
  const [copiedCmds, setCopiedCmds] = useState(false);
  const errors = validateSystemdConfig(config);
  const hasErrors = Object.keys(errors).length > 0;
  const generatedUnit = generateSystemdService(config);

  const deployCommands = `sudo install -m 644 assistente-jarvis.service /etc/systemd/system/assistente-jarvis.service
sudo systemctl daemon-reload
sudo systemctl enable --now assistente-jarvis.service
systemctl status assistente-jarvis.service
# Testar descarga limpa de VRAM via SIGTERM:
sudo systemctl stop assistente-jarvis.service && nvidia-smi`;

  function handleUserChange(nextUser: string) {
    const cleanPrev = config.user.trim() || 'luis';
    const cleanNext = nextUser.trim();
    const shouldSyncPaths = cleanNext.length > 0 && /^[a-z_][a-z0-9_-]*$/.test(cleanNext);

    onChange({
      ...config,
      user: nextUser,
      extraPath: shouldSyncPaths
        ? config.extraPath.replace(`/home/${cleanPrev}`, `/home/${cleanNext}`)
        : config.extraPath,
      venvPythonPath: shouldSyncPaths
        ? config.venvPythonPath.replace(`/home/${cleanPrev}`, `/home/${cleanNext}`)
        : config.venvPythonPath,
      scriptPath: shouldSyncPaths
        ? config.scriptPath.replace(`/home/${cleanPrev}`, `/home/${cleanNext}`)
        : config.scriptPath,
    });
  }

  async function handleCopyCommands() {
    try {
      await navigator.clipboard.writeText(deployCommands);
      setCopiedCmds(true);
      window.setTimeout(() => setCopiedCmds(false), 2000);
    } catch {
      setCopiedCmds(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Etapa 2 · Serviço Systemd
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Unidade em segundo plano ordenada após PipeWire e configurada com KillSignal=SIGTERM e Restart=no para desligamento determinístico.
          </p>
        </div>
        <div className="text-sm text-slate-600">
          <span>Destino: </span>
          <code className="font-mono text-xs text-slate-900">/etc/systemd/system/assistente-jarvis.service</code>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="space-y-6 xl:col-span-5">
          <section
            aria-label="Configuração da unidade Systemd"
            className="rounded-lg border border-slate-200 bg-white p-5"
          >
            <h2 className="text-base font-semibold text-slate-900">Diretivas de Serviço</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Ajuste o usuário e caminhos do ambiente virtual Fedora. Campos obrigatórios são validados antes do download.
            </p>

            {hasErrors && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2.5 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
                <span>Corrija os campos destacados abaixo antes de baixar a unidade systemd.</span>
              </div>
            )}

            <div className="mt-5 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="systemd-user" className="block text-xs font-medium text-slate-700">
                    Usuário Linux (User)
                  </label>
                  <input
                    id="systemd-user"
                    type="text"
                    value={config.user}
                    onChange={(e) => handleUserChange(e.target.value)}
                    aria-invalid={Boolean(errors.user)}
                    className={`mt-1.5 block min-h-[40px] w-full rounded-md border bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:outline-none focus:ring-2 ${
                      errors.user
                        ? 'border-red-400 focus:border-red-600 focus:ring-red-600/20'
                        : 'border-slate-300 focus:border-teal-700 focus:ring-teal-700/20'
                    }`}
                  />
                  {errors.user && (
                    <p className="mt-1 text-xs text-red-700">{errors.user}</p>
                  )}
                </div>

                <div>
                  <label htmlFor="systemd-timeout" className="block text-xs font-medium text-slate-700">
                    TimeoutStopSec (segundos)
                  </label>
                  <input
                    id="systemd-timeout"
                    type="number"
                    min={2}
                    max={30}
                    value={config.timeoutStopSec}
                    onChange={(e) =>
                      onChange({
                        ...config,
                        timeoutStopSec: Math.max(2, Math.min(30, Number(e.target.value) || 5)),
                      })
                    }
                    className="mt-1.5 block min-h-[40px] w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 tabular-nums focus:border-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-700/20"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="systemd-venv" className="block text-xs font-medium text-slate-700">
                  Binário Python no Virtualenv
                </label>
                <input
                  id="systemd-venv"
                  type="text"
                  value={config.venvPythonPath}
                  onChange={(e) => onChange({ ...config, venvPythonPath: e.target.value })}
                  aria-invalid={Boolean(errors.venvPythonPath)}
                  className={`mt-1.5 block min-h-[40px] w-full rounded-md border bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:outline-none focus:ring-2 ${
                    errors.venvPythonPath
                      ? 'border-red-400 focus:border-red-600 focus:ring-red-600/20'
                      : 'border-slate-300 focus:border-teal-700 focus:ring-teal-700/20'
                  }`}
                />
                {errors.venvPythonPath && (
                  <p className="mt-1 text-xs text-red-700">{errors.venvPythonPath}</p>
                )}
              </div>

              <div>
                <label htmlFor="systemd-script" className="block text-xs font-medium text-slate-700">
                  Caminho do assistente_jarvis.py
                </label>
                <input
                  id="systemd-script"
                  type="text"
                  value={config.scriptPath}
                  onChange={(e) => onChange({ ...config, scriptPath: e.target.value })}
                  aria-invalid={Boolean(errors.scriptPath)}
                  className={`mt-1.5 block min-h-[40px] w-full rounded-md border bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:outline-none focus:ring-2 ${
                    errors.scriptPath
                      ? 'border-red-400 focus:border-red-600 focus:ring-red-600/20'
                      : 'border-slate-300 focus:border-teal-700 focus:ring-teal-700/20'
                  }`}
                />
                {errors.scriptPath && (
                  <p className="mt-1 text-xs text-red-700">{errors.scriptPath}</p>
                )}
              </div>

              <div>
                <label htmlFor="systemd-path" className="block text-xs font-medium text-slate-700">
                  Environment PATH (localiza agy e python)
                </label>
                <input
                  id="systemd-path"
                  type="text"
                  value={config.extraPath}
                  onChange={(e) => onChange({ ...config, extraPath: e.target.value })}
                  aria-invalid={Boolean(errors.extraPath)}
                  className={`mt-1.5 block min-h-[40px] w-full rounded-md border bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:outline-none focus:ring-2 ${
                    errors.extraPath
                      ? 'border-red-400 focus:border-red-600 focus:ring-red-600/20'
                      : 'border-slate-300 focus:border-teal-700 focus:ring-teal-700/20'
                  }`}
                />
                {errors.extraPath && (
                  <p className="mt-1 text-xs text-red-700">{errors.extraPath}</p>
                )}
              </div>

              <div className="flex items-start gap-3 pt-1">
                <input
                  id="include-xdg"
                  type="checkbox"
                  checked={config.includeXdgRuntime}
                  onChange={(e) =>
                    onChange({ ...config, includeXdgRuntime: e.target.checked })
                  }
                  className="mt-1 h-4 w-4 rounded border-slate-300 accent-teal-700"
                />
                <label htmlFor="include-xdg" className="text-xs leading-relaxed text-slate-700">
                  Incluir <code className="font-mono text-slate-900">XDG_RUNTIME_DIR</code>, <code className="font-mono text-slate-900">DBUS_SESSION_BUS_ADDRESS</code> e <code className="font-mono text-slate-900">XDG_DATA_DIRS</code> (Flatpak + Wayland).
                </label>
              </div>

              <div className="flex items-start gap-3 pt-1">
                <input
                  id="killmode-process"
                  type="checkbox"
                  checked={config.killModeProcess !== false}
                  onChange={(e) =>
                    onChange({ ...config, killModeProcess: e.target.checked })
                  }
                  className="mt-1 h-4 w-4 rounded border-slate-300 accent-teal-700"
                />
                <label htmlFor="killmode-process" className="text-xs leading-relaxed text-slate-700">
                  Usar <code className="font-mono text-slate-900">KillMode=process</code> para que o systemd encerre apenas o daemon Python e nunca feche aplicativos abertos pelo Jarvis.
                </label>
              </div>
            </div>
          </section>

          <section
            aria-label="Comandos de implantação no Fedora"
            className="rounded-lg border border-slate-200 bg-white p-5"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900 whitespace-nowrap">
                <Terminal className="h-4 w-4 shrink-0 text-teal-700" aria-hidden="true" />
                <span>Comandos systemctl</span>
              </h2>
              <button
                type="button"
                onClick={handleCopyCommands}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                {copiedCmds ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                    <span>Copiado</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Copiar Comandos</span>
                  </>
                )}
              </button>
            </div>
            <pre className="mt-3 overflow-x-auto rounded-md bg-[#0F172A] p-3.5 font-mono text-xs leading-relaxed text-slate-200">
              <code>{deployCommands}</code>
            </pre>
          </section>
        </div>

        <div className="xl:col-span-7 space-y-6">
          <CodeArtifactPanel
            filename="assistente-jarvis.service"
            targetPath="/etc/systemd/system/assistente-jarvis.service"
            languageLabel="Systemd Unit · KillSignal=SIGTERM"
            code={generatedUnit}
            downloadDisabled={hasErrors}
          />

          <section
            aria-label="Requisitos obrigatórios verificados"
            className="rounded-lg border border-slate-200 bg-white p-5"
          >
            <h2 className="text-base font-semibold text-slate-900">Garantias da Unidade Systemd</h2>
            <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="border-t border-slate-100 pt-3">
                <dt className="text-xs text-slate-500">Ordenação de Áudio</dt>
                <dd className="mt-1 font-mono text-xs font-medium text-slate-900">
                  After=pipewire.service sound.target
                </dd>
              </div>
              <div className="border-t border-slate-100 pt-3">
                <dt className="text-xs text-slate-500">Sinal de Desligamento</dt>
                <dd className="mt-1 font-mono text-xs font-medium text-slate-900">
                  KillSignal=SIGTERM
                </dd>
              </div>
              <div className="border-t border-slate-100 pt-3">
                <dt className="text-xs text-slate-500">Política de Reinício</dt>
                <dd className="mt-1 font-mono text-xs font-medium text-slate-900">
                  Restart=no
                </dd>
              </div>
            </dl>
          </section>
        </div>
      </div>
    </div>
  );
}
