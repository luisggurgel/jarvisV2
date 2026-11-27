import { useState } from 'react';
import { Mic, MicOff, Play, Power, RotateCcw, Send, Trash2 } from 'lucide-react';
import {
  estimateWhisperVramMb,
  PipelineAction,
  PipelineState,
  PythonConfig,
} from '../lib/jarvisGenerator';

interface PipelineSimulatorViewProps {
  pythonConfig: PythonConfig;
  state: PipelineState;
  dispatch: (action: PipelineAction) => void;
}

const SAMPLE_CHUNKS = [
  {
    label: 'Sem stop word (continua gravando)',
    text: 'verificar uso de vram na rtx 4060',
  },
  {
    label: 'Encerra com "okay"',
    text: 'e listar processos cuda ativos okay',
  },
  {
    label: 'Comando completo com "ok"',
    text: 'ativar modo silencioso no acer nitro ok',
  },
];

function nowTimeString(): string {
  const d = new Date();
  return d.toTimeString().slice(0, 8);
}

export function PipelineSimulatorView({
  pythonConfig,
  state,
  dispatch,
}: PipelineSimulatorViewProps) {
  const [chunkInput, setChunkInput] = useState('verificar uso de vram na rtx 4060 okay');
  const estimatedVramMb = estimateWhisperVramMb(
    pythonConfig.whisperModel,
    pythonConfig.computeType
  );

  const phaseMeta: Record<PipelineState['phase'], { label: string; tone: string }> = {
    IDLE_CPU_WAKEWORD: {
      label: 'Escuta Silenciosa (CPU)',
      tone: 'text-teal-800',
    },
    RECORDING_BUFFER: {
      label: 'Gravando Buffer Numpy',
      tone: 'text-amber-800',
    },
    EXECUTED_COOLDOWN: {
      label: 'Executando agy',
      tone: 'text-teal-800',
    },
    STOPPED_SIGTERM: {
      label: 'Encerrado (SIGTERM)',
      tone: 'text-red-800',
    },
  };

  function handlePushChunk() {
    dispatch({
      type: 'PUSH_AUDIO_CHUNK',
      chunkSec: pythonConfig.bufferIntervalSec,
      chunkTranscript: chunkInput,
      stopWords: pythonConfig.stopWords,
      commandBinary: pythonConfig.commandBinary,
      commandSubcommand: pythonConfig.commandSubcommand,
      maxRecordingSec: pythonConfig.maxRecordingSec,
      timestamp: nowTimeString(),
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Simulador de Pipeline e Stop-Word
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Valide o ciclo exato da Etapa 1: wake word na CPU, buffer numpy a cada {pythonConfig.bufferIntervalSec.toFixed(1)}s, limpeza de &quot;okay/ok&quot;, disparo do comando agy e liberação de VRAM via SIGTERM.
          </p>
        </div>
        <div className="text-sm text-slate-600">
          <span>Wake word: </span>
          <code className="font-mono text-xs font-medium text-slate-900">
            {pythonConfig.wakeWordModel}
          </code>
        </div>
      </div>

      <section
        aria-label="Estado em tempo real dos recursos"
        className="grid grid-cols-1 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white sm:grid-cols-2 sm:divide-y-0 sm:divide-x lg:grid-cols-4"
      >
        <div className="p-4">
          <p className="text-xs text-slate-500">Estado do Loop</p>
          <p
            data-testid="sim-phase"
            className={`mt-1 text-sm font-semibold ${phaseMeta[state.phase].tone}`}
          >
            {phaseMeta[state.phase].label}
          </p>
        </div>

        <div className="p-4">
          <p className="text-xs text-slate-500">Microfone PipeWire</p>
          <p
            data-testid="sim-mic"
            className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-slate-900"
          >
            {state.micHeld ? (
              <>
                <Mic className="h-4 w-4 text-teal-700" aria-hidden="true" />
                <span>Aberto (16 kHz)</span>
              </>
            ) : (
              <>
                <MicOff className="h-4 w-4 text-slate-500" aria-hidden="true" />
                <span>Liberado</span>
              </>
            )}
          </p>
        </div>

        <div className="p-4">
          <p className="text-xs text-slate-500">VRAM Whisper (RTX 4060)</p>
          <p
            data-testid="sim-vram"
            className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums"
          >
            {state.whisperVramMb} MB
          </p>
        </div>

        <div className="p-4">
          <p className="text-xs text-slate-500">Buffer Acumulado</p>
          <p
            data-testid="sim-buffer"
            className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums"
          >
            {state.bufferDurationSec.toFixed(1)} s
          </p>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <section
          aria-label="Controles de simulação do loop"
          className="rounded-lg border border-slate-200 bg-white p-5 xl:col-span-5 space-y-5"
        >
          <h2 className="text-base font-semibold text-slate-900">Eventos do Ciclo de Execução</h2>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={state.phase !== 'IDLE_CPU_WAKEWORD'}
              onClick={() =>
                dispatch({
                  type: 'TRIGGER_WAKE_WORD',
                  score: 0.89,
                  model: pythonConfig.wakeWordModel,
                  timestamp: nowTimeString(),
                })
              }
              className="inline-flex min-h-[40px] items-center gap-2 rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Detectar Wake Word</span>
            </button>

            {state.phase === 'STOPPED_SIGTERM' ? (
              <button
                key="btn-restart-service"
                type="button"
                onClick={() =>
                  dispatch({
                    type: 'RESTART_SERVICE',
                    whisperVramMb: estimatedVramMb,
                    model: pythonConfig.wakeWordModel,
                    timestamp: nowTimeString(),
                  })
                }
                className="inline-flex min-h-[40px] items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-900 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reiniciar Serviço</span>
              </button>
            ) : (
              <button
                key="btn-send-sigterm"
                type="button"
                onClick={() =>
                  dispatch({
                    type: 'SEND_SIGTERM',
                    timestamp: nowTimeString(),
                  })
                }
                className="inline-flex min-h-[40px] items-center gap-2 rounded-md border border-red-200 bg-red-50 px-4 py-2 text-xs font-medium text-red-800 hover:bg-red-100 whitespace-nowrap shrink-0"
              >
                <Power className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Enviar SIGTERM</span>
              </button>
            )}
          </div>

          <div className="space-y-3 border-t border-slate-100 pt-4">
            <label
              htmlFor="chunk-transcript-input"
              className="block text-xs font-medium text-slate-700"
            >
              Transcrição simulada do próximo chunk ({pythonConfig.bufferIntervalSec.toFixed(1)}s)
            </label>
            <input
              id="chunk-transcript-input"
              type="text"
              value={chunkInput}
              onChange={(e) => setChunkInput(e.target.value)}
              disabled={state.phase !== 'RECORDING_BUFFER'}
              placeholder="Ex: abrir o navegador firefox okay"
              className="block min-h-[40px] w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:bg-slate-50 disabled:text-slate-400 focus:border-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-700/20"
            />

            <div className="flex flex-wrap gap-1.5">
              {SAMPLE_CHUNKS.map((sample) => (
                <button
                  key={sample.label}
                  type="button"
                  disabled={state.phase !== 'RECORDING_BUFFER'}
                  onClick={() => setChunkInput(sample.text)}
                  className="min-h-[32px] rounded border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
                >
                  {sample.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={state.phase !== 'RECORDING_BUFFER'}
              onClick={handlePushChunk}
              className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Acumular Chunk ({pythonConfig.bufferIntervalSec.toFixed(1)}s) e Transcrever</span>
            </button>

            {state.accumulatedTranscript && (
              <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <span className="font-medium">Buffer parcial aguardando stop word: </span>
                <span className="font-mono">&quot;{state.accumulatedTranscript}&quot;</span>
              </div>
            )}
          </div>
        </section>

        <div className="space-y-6 xl:col-span-7">
          <section
            aria-label="Comandos agy disparados"
            className="rounded-lg border border-slate-200 bg-white p-5"
          >
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900">
                Comandos Executados via subprocess.run
              </h2>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                {state.commandHistory.length} executados
              </span>
            </div>

            {state.commandHistory.length === 0 ? (
              <p className="mt-4 rounded-md border border-dashed border-slate-200 bg-slate-50 px-4 py-6 text-center text-xs text-slate-500">
                Nenhum comando disparado ainda. Clique em &quot;Detectar Wake Word&quot; e envie um chunk contendo &quot;okay&quot; ou &quot;ok&quot;.
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3 font-medium">Hora</th>
                      <th className="py-2 pr-3 font-medium">Chamada subprocess</th>
                      <th className="py-2 text-right font-medium">Duração</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {state.commandHistory.map((item) => (
                      <tr key={item.id} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-3 font-mono text-slate-500 tabular-nums whitespace-nowrap">
                          {item.timestamp}
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-slate-900">
                          subprocess.run({JSON.stringify(item.argv)})
                        </td>
                        <td className="py-2.5 text-right font-mono text-slate-600 tabular-nums whitespace-nowrap">
                          {item.durationSec.toFixed(1)} s
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section
            aria-label="Log de eventos do daemon Jarvis"
            className="overflow-hidden rounded-lg border border-slate-200 bg-[#0F172A] text-slate-100"
          >
            <div className="flex items-center justify-between border-b border-slate-800 bg-[#0B1120] px-4 py-2.5">
              <h2 className="text-xs font-medium text-slate-200">
                Registro de Execução (journalctl -u assistente-jarvis.service)
              </h2>
              <button
                type="button"
                onClick={() => dispatch({ type: 'CLEAR_LOGS' })}
                className="inline-flex min-h-[30px] items-center gap-1 rounded px-2 py-1 text-xs text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100 whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Limpar</span>
              </button>
            </div>
            <div className="max-h-60 overflow-y-auto p-4 font-mono text-xs leading-relaxed">
              {state.logs.length === 0 ? (
                <p className="text-slate-500">Sem eventos no registro.</p>
              ) : (
                <ul className="space-y-1.5">
                  {state.logs.map((entry) => {
                    const colorClass =
                      entry.level === 'signal'
                        ? 'text-red-300'
                        : entry.level === 'agy'
                          ? 'text-emerald-300'
                          : entry.level === 'wake'
                            ? 'text-amber-300'
                            : 'text-slate-300';
                    return (
                      <li key={entry.id} className="flex gap-3">
                        <span className="shrink-0 text-slate-500 tabular-nums">
                          {entry.timestamp}
                        </span>
                        <span className={colorClass}>{entry.message}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
