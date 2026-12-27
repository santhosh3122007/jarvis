import React, { useEffect, useState } from 'react';
import { ArrowLeft, Check, Copy, Download, SlidersHorizontal } from 'lucide-react';
import type { JarvisMode, JarvisSettings } from '../shared/types';
import { alertService } from '../services/alerts';
import { checkBackendHealth } from '../services/brain';
import {
  chatRepo,
  memoryRepo,
  notesRepo,
  remindersRepo,
  settingsStorage,
  timersRepo,
  unknownRepo,
} from '../services/storage';
import { voiceService } from '../services/voice';

interface SettingsViewProps {
  settings: JarvisSettings;
  onUpdateSettings: (patch: Partial<JarvisSettings>) => void;
  onOpenLab: () => void;
  onBack: () => void;
}

const LOCALES = [
  { value: 'en-GB', label: 'English UK' },
  { value: 'en-US', label: 'English US' },
  { value: 'en-IN', label: 'English India' },
  { value: 'hi-IN', label: 'Hindi' },
  { value: 'ta-IN', label: 'Tamil' },
  { value: 'te-IN', label: 'Telugu' },
  { value: 'ml-IN', label: 'Malayalam' },
  { value: 'kn-IN', label: 'Kannada' },
  { value: 'bn-IN', label: 'Bengali' },
  { value: 'mr-IN', label: 'Marathi' },
  { value: 'gu-IN', label: 'Gujarati' },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onUpdateSettings,
  onOpenLab,
  onBack,
}) => {
  const [connStatus, setConnStatus] = useState('');
  const [notifStatus, setNotifStatus] = useState<string>(() =>
    alertService.getNotificationPermission()
  );
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [exportModalText, setExportModalText] = useState<string | null>(null);
  const [copiedExport, setCopiedExport] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExportModalText(null);
        setConfirmClearOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const dailyCalls = settingsStorage.getDailyLlmCalls();

  const handleTestConnection = async () => {
    setConnStatus('Testing...');
    const res = await checkBackendHealth();
    setConnStatus(
      res.ok
        ? `Connection successful${res.llmConfigured ? ' (Server LLM ready)' : ''}`
        : 'Backend unreachable / timeout'
    );
  };

  const handleExportHistory = () => {
    const payload = JSON.stringify(
      {
        chat: chatRepo.listAll(),
        unknownMessages: unknownRepo.listAll(),
      },
      null,
      2
    );
    setCopiedExport(false);
    setExportModalText(payload);
  };

  const handleCopyExport = async () => {
    if (!exportModalText) return;
    try {
      await navigator.clipboard.writeText(exportModalText);
      setCopiedExport(true);
      window.setTimeout(() => setCopiedExport(false), 1800);
    } catch {
      // Ignore clipboard restriction
    }
  };

  const handleDownloadExport = () => {
    if (!exportModalText) return;
    const blob = new Blob([exportModalText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'jarvis-history.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleClearAllData = () => {
    chatRepo.clear();
    notesRepo.clear();
    memoryRepo.clear();
    remindersRepo.clear();
    timersRepo.clear();
    unknownRepo.clear();
    setConfirmClearOpen(false);
  };

  const handleToggleBrowserNotifications = async (checked: boolean) => {
    if (!checked) {
      onUpdateSettings({ browserNotifications: false });
      return;
    }
    const perm = await alertService.requestNotificationPermission();
    setNotifStatus(perm);
    onUpdateSettings({ browserNotifications: perm === 'granted' });
  };

  return (
    <div className="flex flex-col h-full bg-black text-[#E6E6E6]">
      <header className="h-14 px-3 sm:px-4 border-b border-[#1F1F1F] bg-black flex items-center gap-3 shrink-0">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back"
          className="p-1.5 text-[#E6E6E6] hover:text-[#00E5FF] cursor-pointer"
        >
          <ArrowLeft className="w-5 h-5" strokeWidth={1.75} />
        </button>
        <span className="font-mono-jarvis text-[13px] tracking-wider">SETTINGS</span>
      </header>

      <main className="flex-1 overflow-y-auto px-4 py-4">
        <div className="max-w-2xl mx-auto flex flex-col gap-6 pb-8">
          {/* MODE */}
          <section className="flex flex-col gap-2">
            <h2 className="font-mono-jarvis text-[11px] text-[#00E5FF]">MODE</h2>
            <select
              value={settings.mode}
              onChange={(e) => onUpdateSettings({ mode: e.target.value as JarvisMode })}
              className="h-9 px-3 bg-[#0A0A0A] border border-[#1F1F1F] focus:border-[#00E5FF] focus:outline-none rounded-[2px] text-[13px]"
            >
              <option value="onDevice">ON-DEVICE</option>
              <option value="backend">BACKEND (SERVER)</option>
            </select>
          </section>

          {/* BACKEND */}
          <section className="flex flex-col gap-2">
            <h2 className="font-mono-jarvis text-[11px] text-[#00E5FF]">BACKEND</h2>
            <input
              type="password"
              value={settings.backendToken}
              onChange={(e) => onUpdateSettings({ backendToken: e.target.value })}
              placeholder="SHARED TOKEN (OPTIONAL)"
              className="h-9 px-3 bg-[#0A0A0A] border border-[#1F1F1F] focus:border-[#00E5FF] focus:outline-none rounded-[2px] text-[13px] placeholder:font-mono-jarvis placeholder:text-[10px] placeholder:text-[#6B6B6B]"
            />
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleTestConnection}
                className="px-3.5 py-2 border border-[#1F1F1F] hover:border-[#00E5FF] rounded-[2px] font-mono-jarvis text-[10px] cursor-pointer"
              >
                TEST CONNECTION
              </button>
              {connStatus && (
                <span className="font-mono-jarvis text-[10px] text-[#6B6B6B]">
                  {connStatus}
                </span>
              )}
            </div>
          </section>

          {/* VOICE + LANGUAGE */}
          <section className="flex flex-col gap-2.5">
            <h2 className="font-mono-jarvis text-[11px] text-[#00E5FF]">
              VOICE + LANGUAGE
            </h2>
            <select
              value={settings.inputLocale}
              onChange={(e) =>
                onUpdateSettings({
                  inputLocale: e.target.value,
                  ttsLocale: e.target.value,
                })
              }
              className="h-9 px-3 bg-[#0A0A0A] border border-[#1F1F1F] focus:border-[#00E5FF] focus:outline-none rounded-[2px] text-[13px]"
            >
              {LOCALES.map((loc) => (
                <option key={loc.value} value={loc.value}>
                  {loc.label}
                </option>
              ))}
            </select>

            <label className="flex items-center justify-between py-1 cursor-pointer">
              <span className="text-[13px]">Speak replies</span>
              <input
                type="checkbox"
                checked={settings.speakReplies}
                onChange={(e) => onUpdateSettings({ speakReplies: e.target.checked })}
                className="accent-[#00E5FF] w-4 h-4 cursor-pointer"
              />
            </label>

            <label className="flex items-center justify-between py-1 cursor-pointer">
              <span className="text-[13px]">Auto-send voice transcript</span>
              <input
                type="checkbox"
                checked={settings.autoSendVoice}
                onChange={(e) => onUpdateSettings({ autoSendVoice: e.target.checked })}
                className="accent-[#00E5FF] w-4 h-4 cursor-pointer"
              />
            </label>

            <div>
              <input
                type="range"
                min={0.1}
                max={1.0}
                step={0.05}
                value={settings.speechRate}
                onChange={(e) =>
                  onUpdateSettings({ speechRate: Number(e.target.value) })
                }
                className="w-full accent-[#00E5FF]"
              />
              <div className="font-mono-jarvis text-[9px] text-[#6B6B6B]">
                SPEECH RATE {settings.speechRate.toFixed(2)}
              </div>
            </div>

            <div>
              <input
                type="range"
                min={0.5}
                max={2.0}
                step={0.05}
                value={settings.pitch}
                onChange={(e) => onUpdateSettings({ pitch: Number(e.target.value) })}
                className="w-full accent-[#00E5FF]"
              />
              <div className="font-mono-jarvis text-[9px] text-[#6B6B6B]">
                PITCH {settings.pitch.toFixed(2)}
              </div>
            </div>

            <div>
              <button
                type="button"
                onClick={() => voiceService.speak('Jarvis voice test', settings)}
                className="px-3.5 py-2 border border-[#1F1F1F] hover:border-[#00E5FF] rounded-[2px] font-mono-jarvis text-[10px] cursor-pointer"
              >
                TEST VOICE
              </button>
            </div>

            <p className="text-[11px] text-[#6B6B6B]">
              English and simple Tanglish are understood locally. Other languages require LLM.
            </p>
          </section>

          {/* ALERTS */}
          <section className="flex flex-col gap-2">
            <h2 className="font-mono-jarvis text-[11px] text-[#00E5FF]">
              ALARMS + TIMERS
            </h2>
            <label className="flex items-center justify-between py-1 cursor-pointer">
              <span className="text-[13px]">Sound chime on alert</span>
              <input
                type="checkbox"
                checked={settings.soundAlerts}
                onChange={(e) => onUpdateSettings({ soundAlerts: e.target.checked })}
                className="accent-[#00E5FF] w-4 h-4 cursor-pointer"
              />
            </label>
            <label className="flex items-center justify-between py-1 cursor-pointer">
              <span className="text-[13px]">
                Browser notifications{' '}
                <span className="font-mono-jarvis text-[9px] text-[#6B6B6B]">
                  ({notifStatus.toUpperCase()})
                </span>
              </span>
              <input
                type="checkbox"
                checked={settings.browserNotifications}
                onChange={(e) => handleToggleBrowserNotifications(e.target.checked)}
                className="accent-[#00E5FF] w-4 h-4 cursor-pointer"
              />
            </label>
            <div>
              <button
                type="button"
                onClick={() => alertService.playChimeOnce()}
                className="px-3.5 py-2 border border-[#1F1F1F] hover:border-[#00E5FF] rounded-[2px] font-mono-jarvis text-[10px] cursor-pointer"
              >
                TEST CHIME
              </button>
            </div>
          </section>

          {/* MEMORY & CLASSIFIER */}
          <section className="flex flex-col gap-2.5">
            <h2 className="font-mono-jarvis text-[11px] text-[#00E5FF]">
              MEMORY + CLASSIFIER
            </h2>
            <label className="flex items-center justify-between py-1 cursor-pointer">
              <span className="text-[13px]">Memory</span>
              <input
                type="checkbox"
                checked={settings.memoryEnabled}
                onChange={(e) => onUpdateSettings({ memoryEnabled: e.target.checked })}
                className="accent-[#00E5FF] w-4 h-4 cursor-pointer"
              />
            </label>
            <input
              type="text"
              value={settings.defaultCity}
              onChange={(e) => onUpdateSettings({ defaultCity: e.target.value })}
              placeholder="DEFAULT CITY"
              className="h-9 px-3 bg-[#0A0A0A] border border-[#1F1F1F] focus:border-[#00E5FF] focus:outline-none rounded-[2px] text-[13px] placeholder:font-mono-jarvis placeholder:text-[10px] placeholder:text-[#6B6B6B]"
            />
            <div>
              <input
                type="range"
                min={0.25}
                max={0.95}
                step={0.01}
                value={settings.intentConfidence}
                onChange={(e) =>
                  onUpdateSettings({ intentConfidence: Number(e.target.value) })
                }
                className="w-full accent-[#00E5FF]"
              />
              <div className="font-mono-jarvis text-[9px] text-[#6B6B6B]">
                INTENT CONFIDENCE {settings.intentConfidence.toFixed(2)}
              </div>
            </div>
            <div>
              <button
                type="button"
                onClick={onOpenLab}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-[#1F1F1F] hover:border-[#00E5FF] rounded-[2px] font-mono-jarvis text-[10px] cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#00E5FF]" />
                OPEN CLASSIFIER LAB
              </button>
            </div>
          </section>

          {/* ACCESS */}
          <section className="flex flex-col gap-2">
            <h2 className="font-mono-jarvis text-[11px] text-[#00E5FF]">ACCESS</h2>
            <label className="flex items-center justify-between py-1 cursor-pointer">
              <span className="text-[13px]">Allow calls</span>
              <input
                type="checkbox"
                checked={settings.allowCalls}
                onChange={(e) => onUpdateSettings({ allowCalls: e.target.checked })}
                className="accent-[#00E5FF] w-4 h-4 cursor-pointer"
              />
            </label>
            <label className="flex items-center justify-between py-1 cursor-pointer">
              <span className="text-[13px]">Allow SMS</span>
              <input
                type="checkbox"
                checked={settings.allowSms}
                onChange={(e) => onUpdateSettings({ allowSms: e.target.checked })}
                className="accent-[#00E5FF] w-4 h-4 cursor-pointer"
              />
            </label>
          </section>

          {/* AI */}
          <section className="flex flex-col gap-2">
            <h2 className="font-mono-jarvis text-[11px] text-[#00E5FF]">AI</h2>
            <label className="flex items-center justify-between py-1 cursor-pointer">
              <span className="text-[13px]">LLM fallback</span>
              <input
                type="checkbox"
                checked={settings.llmEnabled}
                onChange={(e) => onUpdateSettings({ llmEnabled: e.target.checked })}
                className="accent-[#00E5FF] w-4 h-4 cursor-pointer"
              />
            </label>
            <label className="flex items-center justify-between py-1 cursor-pointer">
              <span className="text-[13px]">Use memory in AI replies</span>
              <input
                type="checkbox"
                checked={settings.useMemoryInAi}
                onChange={(e) => onUpdateSettings({ useMemoryInAi: e.target.checked })}
                className="accent-[#00E5FF] w-4 h-4 cursor-pointer"
              />
            </label>
            <div className="font-mono-jarvis text-[10px] text-[#6B6B6B]">
              TODAY {dailyCalls}/100
            </div>
          </section>

          {/* DATA */}
          <section className="flex flex-col gap-2">
            <h2 className="font-mono-jarvis text-[11px] text-[#00E5FF]">DATA</h2>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleExportHistory}
                className="px-3.5 py-2 border border-[#1F1F1F] hover:border-[#00E5FF] rounded-[2px] font-mono-jarvis text-[10px] cursor-pointer"
              >
                EXPORT HISTORY
              </button>
              <button
                type="button"
                onClick={() => setConfirmClearOpen(true)}
                className="px-3.5 py-2 border border-[#1F1F1F] hover:border-[#FF4D4D] rounded-[2px] font-mono-jarvis text-[10px] hover:text-[#FF4D4D] cursor-pointer"
              >
                CLEAR ALL DATA
              </button>
            </div>
          </section>

          {/* ABOUT */}
          <section className="flex flex-col gap-1">
            <h2 className="font-mono-jarvis text-[11px] text-[#00E5FF]">ABOUT</h2>
            <div className="font-mono-jarvis text-[11px] text-[#6B6B6B]">
              Jarvis 1.0.0
            </div>
          </section>
        </div>
      </main>

      {exportModalText !== null && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-[#0A0A0A] border border-[#1F1F1F] rounded-[2px] p-4">
            <h2 className="font-mono-jarvis text-[12px] text-[#00E5FF] mb-3">
              EXPORT HISTORY
            </h2>
            <pre className="max-h-72 overflow-auto p-3 bg-black border border-[#1F1F1F] rounded-[2px] font-mono-jarvis text-[11px] text-[#E6E6E6]">
              {exportModalText}
            </pre>
            <div className="flex flex-wrap justify-end gap-2 mt-4">
              <button
                type="button"
                onClick={handleCopyExport}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-[#1F1F1F] hover:border-[#00E5FF] rounded-[2px] font-mono-jarvis text-[10px] cursor-pointer"
              >
                {copiedExport ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#00E5FF]" /> COPIED
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" /> COPY
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleDownloadExport}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-[#00E5FF] rounded-[2px] font-mono-jarvis text-[10px] text-[#00E5FF] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> DOWNLOAD
              </button>
              <button
                type="button"
                onClick={() => setExportModalText(null)}
                className="px-3 py-1.5 border border-[#1F1F1F] rounded-[2px] font-mono-jarvis text-[10px] cursor-pointer"
              >
                CLOSE
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmClearOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#0A0A0A] border border-[#1F1F1F] rounded-[2px] p-4">
            <h2 className="font-mono-jarvis text-[12px] text-[#E6E6E6] mb-2">
              CLEAR ALL DATA
            </h2>
            <p className="text-[13px] text-[#6B6B6B] mb-4">
              Remove chat history, facts, notes, reminders, and unknown logs?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmClearOpen(false)}
                className="px-3 py-1.5 border border-[#1F1F1F] rounded-[2px] font-mono-jarvis text-[10px] cursor-pointer"
              >
                CANCEL
              </button>
              <button
                type="button"
                onClick={handleClearAllData}
                className="px-3 py-1.5 border border-[#FF4D4D] rounded-[2px] font-mono-jarvis text-[10px] text-[#FF4D4D] cursor-pointer"
              >
                CLEAR
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
