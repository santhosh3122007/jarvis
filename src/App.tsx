import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BellRing, Clock, X } from 'lucide-react';
import type { FiringAlert, JarvisSettings, TimerItem } from './shared/types';
import { alertService } from './services/alerts';
import { remindersRepo, settingsStorage, timersRepo } from './services/storage';
import { ChatView } from './components/ChatView';
import { MemoryView } from './components/MemoryView';
import { SettingsView } from './components/SettingsView';
import { ClassifierLabView } from './components/ClassifierLabView';
import { StartupOverlay } from './components/StartupOverlay';

type Screen = 'chat' | 'memory' | 'settings' | 'lab';

export function App() {
  const [screen, setScreen] = useState<Screen>('chat');
  const [settings, setSettings] = useState<JarvisSettings>(() => settingsStorage.load());
  const [timers, setTimers] = useState<TimerItem[]>(() => timersRepo.listAll());
  const [firingAlerts, setFiringAlerts] = useState<FiringAlert[]>([]);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [showSplash, setShowSplash] = useState(true);
  const settingsRef = useRef(settings);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  const updateSettings = useCallback((patch: Partial<JarvisSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      settingsStorage.save(next);
      return next;
    });
  }, []);

  const refreshTimers = useCallback(() => {
    setTimers(timersRepo.listAll());
  }, []);

  // Global 1-second tick for active timers, due reminders, and alarms
  useEffect(() => {
    const id = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);

      const newlyFired: FiringAlert[] = [];

      // Check timers
      const storedTimers = timersRepo.listAll();
      let timersChanged = false;
      for (const timer of storedTimers) {
        if (timer.status === 'running' && new Date(timer.endsAt).getTime() <= current) {
          timersRepo.markFired(timer.id);
          timersChanged = true;
          newlyFired.push({
            id: `timer-${timer.id}`,
            kind: 'timer',
            title: 'TIMER COMPLETE',
            detail: timer.label,
            sourceId: timer.id,
            firedAt: new Date(current).toISOString(),
          });
        }
      }
      if (timersChanged) {
        setTimers(timersRepo.listAll());
      }

      // Check reminders & alarms
      const storedReminders = remindersRepo.listAll();
      for (const rem of storedReminders) {
        if (!rem.fired && new Date(rem.whenAt).getTime() <= current) {
          remindersRepo.markFired(rem.id, true);
          newlyFired.push({
            id: `reminder-${rem.id}`,
            kind: rem.isAlarm ? 'alarm' : 'reminder',
            title: rem.isAlarm ? 'ALARM' : 'REMINDER DUE',
            detail: rem.text,
            sourceId: rem.id,
            firedAt: new Date(current).toISOString(),
          });
        }
      }

      if (newlyFired.length > 0) {
        setFiringAlerts((prev) => {
          const existingIds = new Set(prev.map((a) => a.id));
          const merged = [...prev, ...newlyFired.filter((a) => !existingIds.has(a.id))];
          return merged;
        });

        const cfg = settingsRef.current;
        if (cfg.soundAlerts) {
          alertService.startLoopingChime();
        }
        if (cfg.browserNotifications) {
          for (const alert of newlyFired) {
            alertService.sendBrowserNotification(`JARVIS // ${alert.title}`, alert.detail);
          }
        }
      }
    }, 1000);

    return () => {
      window.clearInterval(id);
      alertService.stopLoopingChime();
    };
  }, []);

  // Stop looping chime when all firing alerts are dismissed
  useEffect(() => {
    if (firingAlerts.length === 0) {
      alertService.stopLoopingChime();
    }
  }, [firingAlerts.length]);

  const dismissAlert = (alert: FiringAlert) => {
    if (alert.kind === 'timer') {
      timersRepo.delete(alert.sourceId);
      setTimers(timersRepo.listAll());
    }
    setFiringAlerts((prev) => prev.filter((a) => a.id !== alert.id));
  };

  const snoozeAlert = (alert: FiringAlert, minutes = 5) => {
    if (alert.kind === 'timer') {
      timersRepo.delete(alert.sourceId);
      timersRepo.add(`${alert.detail} (Snoozed)`, minutes * 60);
      setTimers(timersRepo.listAll());
    } else {
      remindersRepo.snooze(alert.sourceId, minutes);
    }
    setFiringAlerts((prev) => prev.filter((a) => a.id !== alert.id));
  };

  const activeScreen =
    screen === 'settings' ? (
      <SettingsView
        settings={settings}
        onUpdateSettings={updateSettings}
        onOpenLab={() => setScreen('lab')}
        onBack={() => setScreen('chat')}
      />
    ) : screen === 'memory' ? (
      <MemoryView
        settings={settings}
        onUpdateSettings={updateSettings}
        onBack={() => setScreen('chat')}
      />
    ) : screen === 'lab' ? (
      <ClassifierLabView
        settings={settings}
        onUpdateSettings={updateSettings}
        onBack={() => setScreen('chat')}
      />
    ) : (
      <ChatView
        settings={settings}
        timers={timers}
        nowMs={nowMs}
        onRefreshTimers={refreshTimers}
        onOpenSettings={() => setScreen('settings')}
        onOpenMemory={() => setScreen('memory')}
        onOpenLab={() => setScreen('lab')}
      />
    );

  return (
    <div className="h-full w-full flex flex-col bg-black relative">
      {/* Global Firing Alert Banner */}
      {firingAlerts.length > 0 && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[100] w-[calc(100%-24px)] max-w-lg flex flex-col gap-2">
          {firingAlerts.map((alert) => (
            <div
              key={alert.id}
              className="bg-[#0A0A0A] border border-[#00E5FF] shadow-[0_0_24px_rgba(0,229,255,0.2)] rounded-[2px] px-3.5 py-3 flex items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                {alert.kind === 'timer' ? (
                  <Clock className="w-4 h-4 text-[#00E5FF] mt-0.5 shrink-0 animate-pulse" />
                ) : (
                  <BellRing className="w-4 h-4 text-[#00E5FF] mt-0.5 shrink-0 animate-pulse" />
                )}
                <div className="min-w-0">
                  <div className="font-mono-jarvis text-[10px] tracking-wider text-[#00E5FF]">
                    {alert.title}
                  </div>
                  <div className="text-[13px] text-[#E6E6E6] truncate">{alert.detail}</div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => snoozeAlert(alert, 5)}
                  className="px-2 py-1 border border-[#1F1F1F] hover:border-[#00E5FF] rounded-[2px] font-mono-jarvis text-[9px] text-[#E6E6E6] cursor-pointer"
                >
                  +5M
                </button>
                <button
                  type="button"
                  onClick={() => dismissAlert(alert)}
                  className="px-2 py-1 border border-[#00E5FF] bg-[#00E5FF]/10 hover:bg-[#00E5FF]/20 rounded-[2px] font-mono-jarvis text-[9px] text-[#00E5FF] inline-flex items-center gap-1 cursor-pointer"
                >
                  <X className="w-3 h-3" /> STOP
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="flex-1 min-h-0">{activeScreen}</div>
      {showSplash && <StartupOverlay onFinished={() => setShowSplash(false)} />}
    </div>
  );
}

export default App;
