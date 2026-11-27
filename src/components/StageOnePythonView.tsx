import {
  estimateWhisperVramMb,
  generatePythonScript,
  PythonConfig,
  WakeWordModelName,
  WhisperComputeType,
  WhisperLanguage,
  WhisperModelSize,
} from '../lib/jarvisGenerator';
import { CodeArtifactPanel } from './CodeArtifactPanel';

interface StageOnePythonViewProps {
  config: PythonConfig;
  onChange: (next: PythonConfig) => void;
}

const EXECUTION_STEPS = [
  {
    index: '01',
    title: 'Wake word na CPU',
    detail: 'openWakeWord roda em ONNX apenas na CPU, mantendo a RTX 4060 ociosa durante a escuta.',
  },
  {
    index: '02',
    title: 'Whisper CUDA float16',
    detail: 'faster-whisper (small) pré-carregado na GPU com VAD ativado para resposta imediata.',
  },
  {
    index: '03',
    title: 'Buffer numpy a cada 2s',
    detail: 'Ao detectar a palavra-chave, acumula frames PCM int16 (16kHz) e transcreve em janelas.',
  },
  {
    index: '04',
    title: 'Stop word e execução agy',
    detail: 'Remove "okay" ou "ok" por limite de palavra, chama subprocess.run(["agy", "run", comando]) e limpa o buffer.',
  },
  {
    index: '05',
    title: 'Interceptação SIGTERM/SIGINT',
    detail: 'Fecha o stream PyAudio/PipeWire, destrói WhisperModel e executa gc.collect() + limpeza CUDA.',
  },
];

export function StageOnePythonView({ config, onChange }: StageOnePythonViewProps) {
  const generatedCode = generatePythonScript(config);
  const estimatedVramMb = estimateWhisperVramMb(config.whisperModel, config.computeType);

  function handleStopWordsInput(value: string) {
    const parsed = value
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
    onChange({
      ...config,
      stopWords: parsed.length > 0 ? parsed : ['okay', 'ok'],
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Etapa 1 · Script Principal do Assistente
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Configuração de escuta offline na CPU, transcrição CUDA na RTX 4060 e descarga imediata de VRAM via SIGTERM/SIGINT.
          </p>
        </div>
        <div className="text-sm text-slate-600 tabular-nums">
          <span>VRAM estimada: </span>
          <strong className="font-mono font-semibold text-slate-900">{estimatedVramMb} MB</strong>
          <span className="mx-1.5 text-slate-400" aria-hidden="true">·</span>
          <span>16 kHz mono</span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="space-y-6 xl:col-span-5">
          <section
            aria-label="Parâmetros do assistente Python"
            className="rounded-lg border border-slate-200 bg-white p-5"
          >
            <h2 className="text-base font-semibold text-slate-900">Parâmetros de Execução</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Ajuste o modelo de wake word, quantização do Whisper e janela de buffer. O script é regenerado em tempo real.
            </p>

            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="wake-model"
                  className="block text-xs font-medium text-slate-700"
                >
                  Modelo openWakeWord (CPU)
                </label>
                <select
                  id="wake-model"
                  value={config.wakeWordModel}
                  onChange={(e) =>
                    onChange({ ...config, wakeWordModel: e.target.value as WakeWordModelName })
                  }
                  className="mt-1.5 block min-h-[40px] w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-700/20"
                >
                  <option value="hey_mycroft">hey_mycroft</option>
                  <option value="alexa">alexa</option>
                  <option value="hey_jarvis">hey_jarvis</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="whisper-model"
                  className="block text-xs font-medium text-slate-700"
                >
                  Modelo faster-whisper (CUDA)
                </label>
                <select
                  id="whisper-model"
                  value={config.whisperModel}
                  onChange={(e) =>
                    onChange({ ...config, whisperModel: e.target.value as WhisperModelSize })
                  }
                  className="mt-1.5 block min-h-[40px] w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-700/20"
                >
                  <option value="small">small (padrão)</option>
                  <option value="base">base (leve)</option>
                  <option value="tiny">tiny (mínima VRAM)</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="compute-type"
                  className="block text-xs font-medium text-slate-700"
                >
                  Tipo de Cálculo GPU
                </label>
                <select
                  id="compute-type"
                  value={config.computeType}
                  onChange={(e) =>
                    onChange({ ...config, computeType: e.target.value as WhisperComputeType })
                  }
                  className="mt-1.5 block min-h-[40px] w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-700/20"
                >
                  <option value="float16">float16 (CUDA)</option>
                  <option value="int8_float16">int8_float16</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="whisper-lang"
                  className="block text-xs font-medium text-slate-700"
                >
                  Idioma da Transcrição
                </label>
                <select
                  id="whisper-lang"
                  value={config.language}
                  onChange={(e) =>
                    onChange({ ...config, language: e.target.value as WhisperLanguage })
                  }
                  className="mt-1.5 block min-h-[40px] w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-700/20"
                >
                  <option value="pt">Português (pt)</option>
                  <option value="en">Inglês (en)</option>
                  <option value="auto">Automático</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="buffer-interval"
                  className="block text-xs font-medium text-slate-700"
                >
                  Intervalo do Buffer (segundos)
                </label>
                <select
                  id="buffer-interval"
                  value={config.bufferIntervalSec.toFixed(1)}
                  onChange={(e) =>
                    onChange({ ...config, bufferIntervalSec: Number(e.target.value) })
                  }
                  className="mt-1.5 block min-h-[40px] w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 tabular-nums focus:border-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-700/20"
                >
                  <option value="1.2">1.2 s (v2.0 rápido)</option>
                  <option value="1.5">1.5 s</option>
                  <option value="2.0">2.0 s (padrão)</option>
                  <option value="2.5">2.5 s</option>
                  <option value="3.0">3.0 s</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="wake-threshold"
                  className="flex items-center justify-between text-xs font-medium text-slate-700"
                >
                  <span>Limiar Wake Word</span>
                  <span className="font-mono text-slate-900 tabular-nums">
                    {config.wakeThreshold.toFixed(2)}
                  </span>
                </label>
                <input
                  id="wake-threshold"
                  type="range"
                  min={0.25}
                  max={0.85}
                  step={0.05}
                  value={config.wakeThreshold}
                  onChange={(e) =>
                    onChange({ ...config, wakeThreshold: Number(e.target.value) })
                  }
                  className="mt-3 h-2 w-full cursor-pointer accent-teal-700"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="stop-words"
                  className="block text-xs font-medium text-slate-700"
                >
                  Stop Words (separadas por vírgula)
                </label>
                <input
                  id="stop-words"
                  type="text"
                  defaultValue={config.stopWords.join(', ')}
                  onChange={(e) => handleStopWordsInput(e.target.value)}
                  className="mt-1.5 block min-h-[40px] w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-700/20"
                />
              </div>

              <div className="sm:col-span-2 flex items-start gap-3 pt-1">
                <input
                  id="enable-auto-vad"
                  type="checkbox"
                  checked={config.enableAutoVadStop !== false}
                  onChange={(e) =>
                    onChange({ ...config, enableAutoVadStop: e.target.checked })
                  }
                  className="mt-1 h-4 w-4 rounded border-slate-300 accent-teal-700"
                />
                <label htmlFor="enable-auto-vad" className="text-xs leading-relaxed text-slate-700">
                  Ativar fim de fala automático via VAD RMS (720 ms de silêncio) + Roteador Nativo Zero-Sandbox (<code className="font-mono text-slate-900">systemd-run --user --scope</code>).
                </label>
              </div>
            </div>
          </section>

          <section
            aria-label="Fluxo de execução e segurança de VRAM"
            className="rounded-lg border border-slate-200 bg-white p-5"
          >
            <h2 className="text-base font-semibold text-slate-900">Fluxo de Execução e Sinais</h2>
            <ol className="mt-4 divide-y divide-slate-100">
              {EXECUTION_STEPS.map((step) => (
                <li key={step.index} className="flex gap-3 py-3 first:pt-0 last:pb-0">
                  <span className="font-mono text-xs font-semibold text-teal-700 tabular-nums pt-0.5">
                    {step.index}
                  </span>
                  <div>
                    <p className="text-sm font-medium text-slate-900">{step.title}</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-slate-600">{step.detail}</p>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        </div>

        <div className="xl:col-span-7">
          <CodeArtifactPanel
            filename="assistente_jarvis.py"
            targetPath="~/.local/bin/assistente_jarvis.py"
            languageLabel="Python 3 · PipeWire / CUDA"
            code={generatedCode}
          />
        </div>
      </div>
    </div>
  );
}
