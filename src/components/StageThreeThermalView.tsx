import { CheckCircle2, ShieldAlert } from 'lucide-react';
import {
  evaluateThermalVramState,
  generateThermalGuardScript,
  NitroThermalProfile,
  ThermalGuardConfig,
} from '../lib/jarvisGenerator';
import { CodeArtifactPanel } from './CodeArtifactPanel';

interface StageThreeThermalViewProps {
  config: ThermalGuardConfig;
  onChange: (next: ThermalGuardConfig) => void;
}

const PROFILES: { id: NitroThermalProfile; label: string; hint: string }[] = [
  { id: 'quiet', label: 'Silencioso', hint: 'Ventoinhas baixas · Jarvis permitido' },
  { id: 'balanced', label: 'Equilibrado', hint: 'Uso diário Fedora · Jarvis permitido' },
  { id: 'performance', label: 'Desempenho', hint: 'Jogos / 3D · Dispara SIGTERM' },
];

export function StageThreeThermalView({ config, onChange }: StageThreeThermalViewProps) {
  const budget = evaluateThermalVramState(config);
  const guardScript = generateThermalGuardScript(config);

  const waylandPct = (budget.waylandBaseMb / budget.totalVramMb) * 100;
  const externalPct = Math.min(
    100 - waylandPct,
    (budget.externalVramMb / budget.totalVramMb) * 100
  );
  const whisperPct = Math.min(
    Math.max(0, 100 - waylandPct - externalPct),
    (budget.whisperVramMb / budget.totalVramMb) * 100
  );

  const activeTotalMb = budget.waylandBaseMb + budget.externalVramMb + budget.whisperVramMb;
  const freeVramMb = Math.max(0, budget.totalVramMb - activeTotalMb);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Etapa 3 · Gestão Térmica e Orçamento de VRAM
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Integração com o perfil térmico do Acer Nitro V15 (powerprofilesctl) e telemetria nvidia-smi para proteger os 8 GB da RTX 4060.
          </p>
        </div>
        <div className="text-sm text-slate-600 tabular-nums">
          <span>RTX 4060 Laptop · </span>
          <strong className="font-mono font-semibold text-slate-900">8192 MB VRAM</strong>
        </div>
      </div>

      <section
        aria-label="Decisão do guarda térmico e orçamento de VRAM"
        className="rounded-lg border border-slate-200 bg-white p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            {budget.shouldStopService ? (
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-700" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" aria-hidden="true" />
            )}
            <div>
              <p
                className={`text-sm font-semibold ${
                  budget.shouldStopService ? 'text-red-800' : 'text-emerald-800'
                }`}
              >
                {budget.decisionLabel}
              </p>
              <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-600">
                {budget.decisionDetail}
              </p>
            </div>
          </div>

          <div className="text-right font-mono tabular-nums">
            <p className="text-xs text-slate-500">VRAM do Jarvis agora</p>
            <p
              data-testid="thermal-jarvis-vram"
              className={`text-xl font-semibold ${
                budget.shouldStopService ? 'text-red-700' : 'text-teal-700'
              }`}
            >
              {budget.whisperVramMb} MB
            </p>
          </div>
        </div>

        <div className="mt-5">
          <div className="flex items-center justify-between text-xs text-slate-600 tabular-nums">
            <span>Distribuição de memória da RTX 4060</span>
            <span className="font-mono">
              {activeTotalMb} MB em uso / {freeVramMb} MB livres
            </span>
          </div>
          <div
            role="img"
            aria-label={`Uso de VRAM: Wayland ${budget.waylandBaseMb} MB, Externo ${budget.externalVramMb} MB, Jarvis Whisper ${budget.whisperVramMb} MB, Livre ${freeVramMb} MB`}
            className="mt-2 flex h-4 w-full overflow-hidden rounded bg-slate-100"
          >
            <div
              style={{ width: `${waylandPct}%` }}
              className="bg-slate-500"
              title={`Wayland: ${budget.waylandBaseMb} MB`}
            />
            <div
              style={{ width: `${externalPct}%` }}
              className="bg-amber-600"
              title={`Apps / Jogos externos: ${budget.externalVramMb} MB`}
            />
            {whisperPct > 0 && (
              <div
                style={{ width: `${whisperPct}%` }}
                className="bg-teal-700"
                title={`Jarvis faster-whisper: ${budget.whisperVramMb} MB`}
              />
            )}
          </div>

          <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-xs text-slate-600 tabular-nums">
            <span className="inline-flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-xs bg-slate-500" aria-hidden="true" />
              <span>Wayland Compositor: {budget.waylandBaseMb} MB</span>
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-xs bg-amber-600" aria-hidden="true" />
              <span>Jogos / Apps GPU: {budget.externalVramMb} MB</span>
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-xs bg-teal-700" aria-hidden="true" />
              <span>Jarvis Whisper ({config.whisperModel} {config.computeType}): {budget.whisperVramMb} MB</span>
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-xs bg-slate-200" aria-hidden="true" />
              <span>Livre: {freeVramMb} MB</span>
            </span>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <section
          aria-label="Simulação de sensores e limites Acer Nitro V15"
          className="rounded-lg border border-slate-200 bg-white p-5 xl:col-span-5 space-y-5"
        >
          <div>
            <h2 className="text-base font-semibold text-slate-900">Condições do Acer Nitro V15</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Simule o perfil térmico e a carga da RTX 4060 para verificar quando o guarda emite SIGTERM.
            </p>
          </div>

          <div>
            <span className="block text-xs font-medium text-slate-700">
              Perfil de Energia (powerprofilesctl)
            </span>
            <div className="mt-2 grid grid-cols-3 gap-1.5 rounded-lg bg-slate-100 p-1">
              {PROFILES.map((item) => {
                const active = config.profile === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChange({ ...config, profile: item.id })}
                    className={`min-h-[38px] rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-slate-700 hover:bg-white/70 hover:text-slate-900'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-xs text-slate-500">
              {PROFILES.find((p) => p.id === config.profile)?.hint}
            </p>
          </div>

          <div className="space-y-4 border-t border-slate-100 pt-4">
            <div>
              <label
                htmlFor="gpu-temp-slider"
                className="flex items-center justify-between text-xs font-medium text-slate-700"
              >
                <span>Temperatura Atual RTX 4060</span>
                <span className="font-mono text-slate-900 tabular-nums">{config.gpuTempC} °C</span>
              </label>
              <input
                id="gpu-temp-slider"
                type="range"
                min={40}
                max={90}
                step={1}
                value={config.gpuTempC}
                onChange={(e) => onChange({ ...config, gpuTempC: Number(e.target.value) })}
                className="mt-2 h-2 w-full cursor-pointer accent-teal-700"
              />
            </div>

            <div>
              <label
                htmlFor="external-vram-slider"
                className="flex items-center justify-between text-xs font-medium text-slate-700"
              >
                <span>VRAM de Jogos / Apps Externos</span>
                <span className="font-mono text-slate-900 tabular-nums">
                  {config.externalVramMb} MB
                </span>
              </label>
              <input
                id="external-vram-slider"
                type="range"
                min={0}
                max={7000}
                step={100}
                value={config.externalVramMb}
                onChange={(e) => onChange({ ...config, externalVramMb: Number(e.target.value) })}
                className="mt-2 h-2 w-full cursor-pointer accent-teal-700"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2">
            <div>
              <label htmlFor="max-temp-input" className="block text-xs font-medium text-slate-700">
                Limite Térmico SIGTERM (°C)
              </label>
              <input
                id="max-temp-input"
                type="number"
                min={60}
                max={88}
                value={config.maxTempC}
                onChange={(e) =>
                  onChange({
                    ...config,
                    maxTempC: Math.max(60, Math.min(88, Number(e.target.value) || 78)),
                  })
                }
                className="mt-1.5 block min-h-[40px] w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 tabular-nums focus:border-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-700/20"
              />
            </div>

            <div>
              <label htmlFor="max-vram-input" className="block text-xs font-medium text-slate-700">
                Limite de VRAM Externa (MB)
              </label>
              <input
                id="max-vram-input"
                type="number"
                min={3000}
                max={7200}
                step={100}
                value={config.maxVramMb}
                onChange={(e) =>
                  onChange({
                    ...config,
                    maxVramMb: Math.max(3000, Math.min(7200, Number(e.target.value) || 5800)),
                  })
                }
                className="mt-1.5 block min-h-[40px] w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 tabular-nums focus:border-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-700/20"
              />
            </div>
          </div>
        </section>

        <div className="xl:col-span-7">
          <CodeArtifactPanel
            filename="jarvis-thermal-guard.sh"
            targetPath="~/.local/bin/jarvis-thermal-guard.sh"
            languageLabel="Bash · powerprofilesctl + nvidia-smi"
            code={guardScript}
          />
        </div>
      </div>
    </div>
  );
}
