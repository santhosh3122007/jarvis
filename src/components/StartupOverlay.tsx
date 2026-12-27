import React, { useEffect, useState } from 'react';

interface StartupOverlayProps {
  onFinished: () => void;
}

/**
 * Lightweight, non-blocking futuristic opening animation using the exact supplied logo.
 * - Click anywhere to skip immediately.
 * - Respects prefers-reduced-motion.
 * - Fades smoothly into the existing untouched HUD.
 */
export const StartupOverlay: React.FC<StartupOverlayProps> = ({ onFinished }) => {
  const [fading, setFading] = useState(false);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      const quick = window.setTimeout(onFinished, 350);
      return () => window.clearTimeout(quick);
    }

    const fadeTimer = window.setTimeout(() => setFading(true), 1250);
    const doneTimer = window.setTimeout(onFinished, 1580);
    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(doneTimer);
    };
  }, [onFinished]);

  return (
    <div
      onClick={onFinished}
      role="button"
      tabIndex={0}
      aria-label="Skip startup animation"
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') onFinished();
      }}
      className={`fixed inset-0 z-[200] bg-black flex flex-col items-center justify-center transition-opacity duration-300 cursor-pointer select-none ${
        fading ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      <div className="relative flex items-center justify-center w-64 h-64">
        {/* Subtle orbital ring */}
        <div
          className="absolute inset-0 rounded-full border border-[#00E5FF]/15"
          aria-hidden="true"
        />
        <div
          className="absolute inset-2 rounded-full border-t-2 border-r border-transparent border-t-[#00E5FF]/70 animate-spin"
          style={{ animationDuration: '2.2s' }}
          aria-hidden="true"
        />
        {/* Exact supplied logo (unmodified, aspect-preserved) */}
        <div className="relative w-40 h-40 bg-black border border-[#00E5FF]/40 rounded-[4px] p-1.5 overflow-hidden">
          <img
            src="/assets/kira-logo.jpg"
            alt="Kira"
            className="w-full h-full object-contain"
          />
          <div
            className="pointer-events-none absolute inset-x-0 h-[2px] bg-gradient-to-r from-transparent via-[#00E5FF]/60 to-transparent animate-pulse"
            style={{ top: '50%' }}
            aria-hidden="true"
          />
        </div>
      </div>

      <div className="mt-5 text-center font-mono-jarvis">
        <div className="text-[12px] tracking-[2.4px] text-[#E6E6E6]">KIRA // INITIALIZING</div>
        <div className="text-[9px] tracking-[1.2px] text-[#6B6B6B] mt-1">
          NEURAL INTERFACE · TAP TO SKIP
        </div>
      </div>
    </div>
  );
};
