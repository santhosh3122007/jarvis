import React, { useEffect, useState } from 'react';
import { ArrowLeft, SlidersHorizontal } from 'lucide-react';
import type { JarvisSettings } from '../shared/types';
import { inspectMessage, type ClassifierInspection } from '../services/brain';

interface ClassifierLabViewProps {
  settings: JarvisSettings;
  onUpdateSettings: (patch: Partial<JarvisSettings>) => void;
  onBack: () => void;
}

const SAMPLE_PROMPTS = [
  'set alarm for 6 am',
  'set alarm',
  'open Spotify',
  'call mom',
  'en peru enna',
  'mani enna',
  'timer 2 minutes',
  'weather in Chennai',
  'morning briefing',
  'vanakkam',
  'random gibberish xyz',
];

export const ClassifierLabView: React.FC<ClassifierLabViewProps> = ({
  settings,
  onUpdateSettings,
  onBack,
}) => {
  const [probe, setProbe] = useState('weather in Chennai');
  const [result, setResult] = useState<ClassifierInspection | null>(null);

  useEffect(() => {
    let active = true;
    inspectMessage(probe, settings.intentConfidence).then((res) => {
      if (active) setResult(res);
    });
    return () => {
      active = false;
    };
  }, [probe, settings.intentConfidence]);

  const routeLabel = !result || !probe.trim()
    ? 'IDLE'
    : result.ruleMatched
    ? `RULE // ${result.ruleMatched.toUpperCase()}`
    : result.predictedIntent !== 'unknown'
    ? `CLASSIFIER // ${result.predictedIntent.toUpperCase()}`
    : settings.llmEnabled
    ? 'FALLBACK // LLM'
    : 'FALLBACK // UNKNOWN';

  const routeTone = !result || !probe.trim()
    ? 'border-[#1F1F1F] text-[#6B6B6B]'
    : result.ruleMatched || result.predictedIntent !== 'unknown'
    ? 'border-[#00E5FF] text-[#00E5FF]'
    : 'border-[#FF4D4D] text-[#FF4D4D]';

  const thresholdPct = Math.round(settings.intentConfidence * 100);

  return (
    <div className="flex flex-col h-full bg-black text-[#E6E6E6]">
      <header className="h-14 px-3 sm:px-4 border-b border-[#1F1F1F] bg-black flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className="p-1.5 text-[#E6E6E6] hover:text-[#00E5FF] cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" strokeWidth={1.75} />
          </button>
          <span className="font-mono-jarvis text-[13px] tracking-wider">
            CLASSIFIER LAB
          </span>
        </div>
        <span className="font-mono-jarvis text-[10px] text-[#6B6B6B] inline-flex items-center gap-1.5">
          <SlidersHorizontal className="w-3.5 h-3.5 text-[#00E5FF]" />
          TF-IDF + LOGREG
        </span>
      </header>

      <main className="flex-1 overflow-y-auto px-4 py-4">
        <div className="max-w-3xl mx-auto flex flex-col gap-5 pb-8">
          {/* Probe Input */}
          <section className="flex flex-col gap-2.5">
            <label className="font-mono-jarvis text-[10px] text-[#00E5FF] tracking-wider">
              TEST UTTERANCE
            </label>
            <input
              type="text"
              value={probe}
              onChange={(e) => setProbe(e.target.value)}
              placeholder="TYPE AN ENGLISH OR TANGLISH COMMAND..."
              className="w-full h-10 px-3 bg-[#0A0A0A] border border-[#1F1F1F] focus:border-[#00E5FF] focus:outline-none rounded-[2px] text-[14px] text-[#E6E6E6] placeholder:font-mono-jarvis placeholder:text-[10px] placeholder:text-[#6B6B6B]"
            />
            <div className="flex flex-wrap gap-1.5">
              {SAMPLE_PROMPTS.map((sample) => (
                <button
                  key={sample}
                  type="button"
                  onClick={() => setProbe(sample)}
                  className={`px-2 py-1 border rounded-[2px] font-mono-jarvis text-[9px] transition-colors cursor-pointer ${
                    probe === sample
                      ? 'border-[#00E5FF] text-[#00E5FF] bg-[#00E5FF]/5'
                      : 'border-[#1F1F1F] text-[#6B6B6B] hover:border-[#333333] hover:text-[#E6E6E6]'
                  }`}
                >
                  {sample}
                </button>
              ))}
            </div>
          </section>

          {/* Routing Decision Summary */}
          <section className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="bg-[#0A0A0A] border border-[#1F1F1F] rounded-[2px] p-3">
              <div className="font-mono-jarvis text-[9px] text-[#6B6B6B] mb-1">
                ROUTING PATH
              </div>
              <div className={`inline-block px-2 py-0.5 border rounded-[2px] font-mono-jarvis text-[10px] ${routeTone}`}>
                {routeLabel}
              </div>
            </div>

            <div className="bg-[#0A0A0A] border border-[#1F1F1F] rounded-[2px] p-3">
              <div className="font-mono-jarvis text-[9px] text-[#6B6B6B] mb-1">
                TOP ML SCORE
              </div>
              <div className="font-mono-jarvis text-[16px] text-[#E6E6E6]">
                {result ? `${(result.topConfidence * 100).toFixed(1)}%` : '--'}
              </div>
            </div>

            <div className="bg-[#0A0A0A] border border-[#1F1F1F] rounded-[2px] p-3">
              <div className="font-mono-jarvis text-[9px] text-[#6B6B6B] mb-1">
                THRESHOLD
              </div>
              <div className="font-mono-jarvis text-[16px] text-[#00E5FF]">
                {thresholdPct}%
              </div>
            </div>
          </section>

          {/* Rule preview when deterministic rule matches */}
          {result?.ruleMatched && (
            <section className="bg-[#0A0A0A] border-l-2 border-[#00E5FF] border-y border-r border-y-[#1F1F1F] border-r-[#1F1F1F] rounded-[2px] p-3">
              <div className="font-mono-jarvis text-[9px] text-[#00E5FF] mb-1">
                DETERMINISTIC RULE INTERCEPT (RUNS BEFORE ML)
              </div>
              <div className="text-[13px] text-[#E6E6E6]">{result.ruleReply}</div>
            </section>
          )}

          {/* Threshold Tuner */}
          <section className="bg-[#0A0A0A] border border-[#1F1F1F] rounded-[2px] p-3.5">
            <div className="flex items-center justify-between mb-2">
              <span className="font-mono-jarvis text-[10px] text-[#00E5FF]">
                CONFIDENCE THRESHOLD TUNER
              </span>
              <span className="font-mono-jarvis text-[10px] text-[#E6E6E6]">
                {settings.intentConfidence.toFixed(2)}
              </span>
            </div>
            <input
              type="range"
              min={0.25}
              max={0.95}
              step={0.01}
              value={settings.intentConfidence}
              onChange={(e) =>
                onUpdateSettings({ intentConfidence: Number(e.target.value) })
              }
              className="w-full accent-[#00E5FF] cursor-pointer"
            />
            <div className="flex justify-between font-mono-jarvis text-[9px] text-[#6B6B6B] mt-1">
              <span>0.25 (PERMISSIVE)</span>
              <span>SAVES AUTOMATICALLY</span>
              <span>0.95 (STRICT)</span>
            </div>
          </section>

          {/* Probability Bars */}
          <section className="bg-[#0A0A0A] border border-[#1F1F1F] rounded-[2px] p-3.5">
            <div className="flex items-center justify-between mb-3">
              <span className="font-mono-jarvis text-[10px] text-[#00E5FF]">
                INTENT PROBABILITIES
              </span>
              <span className="font-mono-jarvis text-[9px] text-[#6B6B6B]">
                CUTOFF {thresholdPct}%
              </span>
            </div>

            <div className="flex flex-col gap-2.5">
              {(result?.scores ?? []).map((item) => {
                const pct = Math.max(0, Math.min(100, item.confidence * 100));
                const passes = item.confidence >= settings.intentConfidence;
                return (
                  <div key={item.intent} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between font-mono-jarvis text-[10px]">
                      <span className={passes ? 'text-[#00E5FF]' : 'text-[#E6E6E6]'}>
                        {item.intent}
                      </span>
                      <span className={passes ? 'text-[#00E5FF]' : 'text-[#6B6B6B]'}>
                        {pct.toFixed(1)}%
                      </span>
                    </div>
                    <div className="relative h-2 bg-black border border-[#1F1F1F] rounded-[1px] overflow-hidden">
                      <div
                        className={`h-full transition-all duration-150 ${
                          passes ? 'bg-[#00E5FF]' : 'bg-[#333333]'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                      <div
                        className="absolute top-0 bottom-0 w-px bg-[#00E5FF]/60"
                        style={{ left: `${thresholdPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Extracted Slots */}
          <section className="bg-[#0A0A0A] border border-[#1F1F1F] rounded-[2px] p-3.5">
            <div className="flex items-center justify-between mb-2.5">
              <span className="font-mono-jarvis text-[10px] text-[#00E5FF]">
                EXTRACTED SLOTS
              </span>
              {result?.missingSlot && (
                <span className="font-mono-jarvis text-[9px] text-[#FF4D4D]">
                  MISSING: {result.missingSlot.toUpperCase()}
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {result &&
                (['time', 'app', 'contact', 'name', 'note'] as const).map((slotKey) => {
                  const val = result.slots[slotKey];
                  return (
                    <div
                      key={slotKey}
                      className="border border-[#1F1F1F] bg-black rounded-[2px] p-2"
                    >
                      <div className="font-mono-jarvis text-[9px] text-[#6B6B6B]">
                        {slotKey.toUpperCase()}
                      </div>
                      <div
                        className={`font-mono-jarvis text-[11px] mt-0.5 truncate ${
                          val ? 'text-[#00E5FF]' : 'text-[#3A3A3A]'
                        }`}
                      >
                        {val || 'null'}
                      </div>
                    </div>
                  );
                })}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
};
