/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useReducer, useState } from 'react';
import { Activity, Cpu, Download, FileCode2, Server, ShieldAlert } from 'lucide-react';
import { triggerTextDownload } from './components/CodeArtifactPanel';
import { PipelineSimulatorView } from './components/PipelineSimulatorView';
import { RepoAuditAndPlanView } from './components/RepoAuditAndPlanView';
import { StageOnePythonView } from './components/StageOnePythonView';
import { StageThreeThermalView } from './components/StageThreeThermalView';
import { StageTwoSystemdView } from './components/StageTwoSystemdView';
import {
  createInitialPipelineState,
  DEFAULT_PYTHON_CONFIG,
  DEFAULT_SYSTEMD_CONFIG,
  DEFAULT_THERMAL_CONFIG,
  estimateWhisperVramMb,
  generateFedoraInstallBundle,
  pipelineReducer,
  PythonConfig,
  SystemdConfig,
  ThermalGuardConfig,
} from './lib/jarvisGenerator';

type TabId = 'audit' | 'stage1' | 'stage2' | 'stage3' | 'simulator';

interface NavItem {
  id: TabId;
  label: string;
  shortLabel: string;
  breadcrumb: string;
  fileHint: string;
  icon: typeof FileCode2;
}

const NAV_ITEMS: NavItem[] = [
  {
    id: 'audit',
    label: 'Auditoria & Plano v2.0',
    shortLabel: 'Auditoria v2',
    breadcrumb: 'Auditoria · Correção de Sandbox & Latência',
    fileHint: 'luisggurgel/jarvis',
    icon: ShieldAlert,
  },
  {
    id: 'stage1',
    label: 'Etapa 1 · Script Python',
    shortLabel: 'Etapa 1',
    breadcrumb: 'Etapa 1 · assistente_jarvis.py',
    fileHint: 'assistente_jarvis.py',
    icon: FileCode2,
  },
  {
    id: 'stage2',
    label: 'Etapa 2 · Systemd',
    shortLabel: 'Etapa 2',
    breadcrumb: 'Etapa 2 · assistente-jarvis.service',
    fileHint: 'assistente-jarvis.service',
    icon: Server,
  },
  {
    id: 'stage3',
    label: 'Etapa 3 · Térmica & VRAM',
    shortLabel: 'Etapa 3',
    breadcrumb: 'Etapa 3 · Nitro V15 RTX 4060',
    fileHint: 'jarvis-thermal-guard.sh',
    icon: Cpu,
  },
  {
    id: 'simulator',
    label: 'Simulador de Pipeline',
    shortLabel: 'Simulador',
    breadcrumb: 'Simulador · Loop e SIGTERM',
    fileHint: 'Teste de stop-word',
    icon: Activity,
  },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('stage1');
  const [pythonConfig, setPythonConfig] = useState<PythonConfig>(DEFAULT_PYTHON_CONFIG);
  const [systemdConfig, setSystemdConfig] = useState<SystemdConfig>(DEFAULT_SYSTEMD_CONFIG);
  const [thermalConfig, setThermalConfig] = useState<ThermalGuardConfig>(DEFAULT_THERMAL_CONFIG);

  const [pipelineState, dispatchPipeline] = useReducer(
    pipelineReducer,
    undefined,
    () =>
      createInitialPipelineState(
        estimateWhisperVramMb(DEFAULT_PYTHON_CONFIG.whisperModel, DEFAULT_PYTHON_CONFIG.computeType),
        DEFAULT_PYTHON_CONFIG.wakeWordModel
      )
  );

  function handlePythonConfigChange(next: PythonConfig) {
    setPythonConfig(next);
    setThermalConfig((prev) => ({
      ...prev,
      whisperModel: next.whisperModel,
      computeType: next.computeType,
    }));
    dispatchPipeline({
      type: 'SYNC_VRAM',
      whisperVramMb: estimateWhisperVramMb(next.whisperModel, next.computeType),
    });
  }

  function handleDownloadBundle() {
    const bundle = generateFedoraInstallBundle(pythonConfig, systemdConfig, thermalConfig);
    triggerTextDownload('install_jarvis.sh', bundle);
  }

  const currentNav = NAV_ITEMS.find((item) => item.id === activeTab) ?? NAV_ITEMS[0];

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 lg:flex">
      <aside
        aria-label="Navegação do projeto Jarvis"
        className="hidden w-[256px] shrink-0 flex-col justify-between border-r border-slate-200 bg-white lg:sticky lg:top-0 lg:flex lg:h-screen"
      >
        <div>
          <div className="flex h-16 items-center border-b border-slate-200 px-6">
            <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
              Jarvis · Nitro V15
            </span>
          </div>

          <nav className="space-y-1 p-3" aria-label="Etapas do projeto">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex min-h-[44px] w-full items-start gap-3 rounded-md px-3 py-2.5 text-left transition-colors ${
                    isActive
                      ? 'bg-teal-50 text-teal-900'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <Icon
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      isActive ? 'text-teal-700' : 'text-slate-400'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{item.label}</span>
                    <span className="mt-0.5 block truncate font-mono text-[11px] text-slate-500">
                      {item.fileHint}
                    </span>
                  </span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="border-t border-slate-200 px-5 py-4 text-xs text-slate-500">
          <p className="font-medium text-slate-700">Alvo de Hardware</p>
          <p className="mt-1 leading-relaxed">
            Acer Nitro V15 · Fedora Wayland · PipeWire · RTX 4060 (8 GB)
          </p>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-2 text-sm">
            <span className="font-display font-bold text-slate-900 whitespace-nowrap lg:hidden">
              Jarvis
            </span>
            <span className="text-slate-300 lg:hidden" aria-hidden="true">
              /
            </span>
            <span className="hidden text-slate-500 whitespace-nowrap lg:inline">
              Projeto Jarvis
            </span>
            <span className="hidden text-slate-300 lg:inline" aria-hidden="true">
              /
            </span>
            <span className="truncate font-medium text-slate-900">{currentNav.breadcrumb}</span>
          </div>

          <button
            type="button"
            onClick={handleDownloadBundle}
            className="inline-flex min-h-[38px] items-center gap-2 rounded-md bg-teal-700 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-teal-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Baixar Instalador (.sh)</span>
          </button>
        </header>

        <nav
          aria-label="Navegação móvel"
          className="flex gap-1 overflow-x-auto border-b border-slate-200 bg-white px-4 py-2 lg:hidden"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`min-h-[38px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-teal-700 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {item.shortLabel}
              </button>
            );
          })}
        </nav>

        <main className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {activeTab === 'audit' && <RepoAuditAndPlanView />}
          {activeTab === 'stage1' && (
            <StageOnePythonView config={pythonConfig} onChange={handlePythonConfigChange} />
          )}
          {activeTab === 'stage2' && (
            <StageTwoSystemdView config={systemdConfig} onChange={setSystemdConfig} />
          )}
          {activeTab === 'stage3' && (
            <StageThreeThermalView config={thermalConfig} onChange={setThermalConfig} />
          )}
          {activeTab === 'simulator' && (
            <PipelineSimulatorView
              pythonConfig={pythonConfig}
              state={pipelineState}
              dispatch={dispatchPipeline}
            />
          )}
        </main>
      </div>
    </div>
  );
}
