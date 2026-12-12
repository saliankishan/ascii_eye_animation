import React, { useEffect, useState } from 'react';
import { IMPROVED_PYTHON_SOURCE } from '../data/improvedPython';

interface PythonDrawerProps {
  open: boolean;
  onClose: () => void;
}

const IMPROVEMENTS = [
  'Fixed tomoe angle bug (a - ang was constant) with teardrop SDF heads + tails',
  'Circular foreshortened iris using uniform viewport scale instead of oval stretch',
  'True 3-blade spiraling Itachi Mangekyo SDF with central crimson pinhole',
  '3D sclera shading, upper lid shadow, lacrimal tear duct, crease fold & waterline',
  '68-char ASCII ramp + pooled canvas text items (itemconfigure) for smooth FPS',
];

export const PythonDrawer: React.FC<PythonDrawerProps> = ({ open, onClose }) => {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) {
      setCopied(false);
    }
  }, [open]);

  if (!open) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(IMPROVED_PYTHON_SOURCE);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = IMPROVED_PYTHON_SOURCE;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleDownload = () => {
    const blob = new Blob([IMPROVED_PYTHON_SOURCE], { type: 'text/x-python;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'crimson_eye.py';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-end bg-black/72 backdrop-blur-[3px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Upgraded Python crimson_eye.py source"
    >
      <div
        className="relative flex h-full w-full max-w-2xl flex-col border-l border-[#6b1929]/45 bg-[#080305]/96 text-[#e8d6d8] shadow-[-24px_0_72px_rgba(0,0,0,0.85)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#5b1523]/40 px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs font-semibold tracking-[0.2em] text-[#df3451]">
              <span>crimson_eye.py</span>
              <span className="text-[#69424b]">//</span>
              <span className="font-normal text-[#967078]">UPGRADED TKINTER</span>
            </div>
            <p className="mt-1 text-[11px] text-[#7a5a61]">
              Standalone Python 3 script — zero external packages required.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className="cursor-pointer border border-[#731c2d]/55 bg-[#1a070c]/80 px-3 py-1.5 text-[10px] font-medium tracking-[0.16em] text-[#ecd5d8] transition hover:border-[#d92644] hover:bg-[#2a0a12]"
            >
              {copied ? 'COPIED' : 'COPY'}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="cursor-pointer border border-[#a81d36]/75 bg-[#630c1c]/65 px-3 py-1.5 text-[10px] font-semibold tracking-[0.16em] text-white transition hover:border-[#f02d4e] hover:bg-[#8a1228]"
            >
              DOWNLOAD .PY
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close panel"
              className="ml-1 cursor-pointer px-2 py-1.5 text-xs text-[#8b666e] transition hover:text-[#f2dfe2]"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Concise changelog strip */}
        <div className="border-b border-[#4c121e]/35 bg-[#0d0407]/80 px-5 py-3">
          <ul className="space-y-1 text-[11px] leading-relaxed text-[#a8868d]">
            {IMPROVEMENTS.map((item) => (
              <li key={item} className="flex items-start gap-2">
                <span className="mt-[2px] text-[#cf2b47]">›</span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* Source viewer */}
        <pre className="code-scroll flex-1 overflow-auto bg-[#050204] px-5 py-4 text-[11px] leading-[1.58] text-[#d9c3c7] select-text">
          <code>{IMPROVED_PYTHON_SOURCE}</code>
        </pre>
      </div>
    </div>
  );
};
