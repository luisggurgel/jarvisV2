import { useState } from 'react';
import { Check, Copy, Download, FileCode2 } from 'lucide-react';

interface CodeArtifactPanelProps {
  filename: string;
  targetPath: string;
  languageLabel: string;
  code: string;
  downloadDisabled?: boolean;
}

export function triggerTextDownload(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function CodeArtifactPanel({
  filename,
  targetPath,
  languageLabel,
  code,
  downloadDisabled = false,
}: CodeArtifactPanelProps) {
  const [copied, setCopied] = useState(false);
  const lines = code.split('\n');

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = code;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  }

  return (
    <section
      aria-label={`Arquivo ${filename}`}
      className="flex flex-col overflow-hidden rounded-lg border border-slate-200 bg-[#0F172A] text-slate-100"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-[#0B1120] px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-medium text-slate-100">
            <FileCode2 className="h-4 w-4 shrink-0 text-teal-400" aria-hidden="true" />
            <span className="truncate font-mono">{filename}</span>
          </div>
          <p className="mt-0.5 truncate text-xs text-slate-400">
            <span>{targetPath}</span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span>{languageLabel}</span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span className="tabular-nums">{lines.length} linhas</span>
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-100 transition-colors hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-400 whitespace-nowrap shrink-0"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                <span>Copiado</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-slate-300" aria-hidden="true" />
                <span>Copiar Código</span>
              </>
            )}
          </button>

          <button
            type="button"
            disabled={downloadDisabled}
            onClick={() => triggerTextDownload(filename, code)}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-teal-600 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-400 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Baixar {filename}</span>
          </button>
        </div>
      </div>

      <div className="max-h-[640px] overflow-auto p-4 text-[13px] leading-relaxed">
        <pre className="font-mono text-slate-100">
          <code>
            {lines.map((line, index) => (
              <div key={index} className="flex hover:bg-slate-800/45">
                <span
                  aria-hidden="true"
                  className="mr-4 inline-block w-8 select-none text-right text-slate-500 tabular-nums shrink-0"
                >
                  {index + 1}
                </span>
                <span className="whitespace-pre">{line || ' '}</span>
              </div>
            ))}
          </code>
        </pre>
      </div>
    </section>
  );
}
