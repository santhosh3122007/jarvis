import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  Database,
  ExternalLink,
  Mic,
  MicOff,
  Pause,
  Phone,
  Play,
  Radio,
  Settings,
  SlidersHorizontal,
  Square,
  Timer,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  BrainReply,
  ChatMessage,
  ConversationTurn,
  JarvisSettings,
  PendingSlot,
  TimerItem,
} from '../shared/types';
import { formatDuration, parseAlarmTime } from '../shared/classifier';
import {
  checkBackendHealth,
  handleBackendMessage,
  handleOnDeviceMessage,
} from '../services/brain';
import {
  chatRepo,
  remindersRepo,
  timersRepo,
  unknownRepo,
} from '../services/storage';
import { voiceService } from '../services/voice';

interface ChatViewProps {
  settings: JarvisSettings;
  timers: TimerItem[];
  nowMs: number;
  onRefreshTimers: () => void;
  onOpenSettings: () => void;
  onOpenMemory: () => void;
  onOpenLab: () => void;
}

const APP_LINKS: Record<string, string> = {
  youtube: 'https://www.youtube.com',
  'youtube music': 'https://music.youtube.com',
  spotify: 'https://open.spotify.com',
  whatsapp: 'https://web.whatsapp.com',
  instagram: 'https://www.instagram.com',
  twitter: 'https://x.com',
  x: 'https://x.com',
  reddit: 'https://www.reddit.com',
  wikipedia: 'https://www.wikipedia.org',
  google: 'https://www.google.com',
  gmail: 'https://mail.google.com',
  github: 'https://github.com',
  maps: 'https://maps.google.com',
  calendar: 'https://calendar.google.com',
};

export const ChatView: React.FC<ChatViewProps> = ({
  settings,
  timers,
  nowMs,
  onRefreshTimers,
  onOpenSettings,
  onOpenMemory,
  onOpenLab,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>(() => chatRepo.listAll());
  const [input, setInput] = useState('');
  const [typing, setTyping] = useState(false);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [voiceLoopActive, setVoiceLoopActive] = useState(false);
  const [muted, setMuted] = useState(false);
  const [pendingSlot, setPendingSlot] = useState<PendingSlot | null>(null);
  const [backendHealthy, setBackendHealthy] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [pendingCallContact, setPendingCallContact] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<{
    label: string;
    href?: string;
  } | null>(null);

  const listEndRef = useRef<HTMLDivElement | null>(null);
  const voiceLoopRef = useRef(false);
  const settingsRef = useRef(settings);
  const mutedRef = useRef(muted);
  const messagesRef = useRef(messages);
  const pendingSlotRef = useRef(pendingSlot);
  const typingRef = useRef(typing);
  const sendMessageRef = useRef<(rawText: string) => Promise<void>>(async () => {});
  const startVoiceCaptureRef = useRef<() => void>(() => {});

  const micSupported = voiceService.isRecognitionSupported();

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    pendingSlotRef.current = pendingSlot;
  }, [pendingSlot]);

  useEffect(() => {
    typingRef.current = typing;
  }, [typing]);

  useEffect(() => {
    voiceLoopRef.current = voiceLoopActive;
  }, [voiceLoopActive]);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, typing]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setConfirmClearOpen(false);
        setPendingCallContact(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    return () => {
      voiceLoopRef.current = false;
      voiceService.stopListening();
    };
  }, []);

  useEffect(() => {
    if (settings.mode !== 'backend') return;
    let active = true;
    const poll = async () => {
      const res = await checkBackendHealth();
      if (active) setBackendHealthy(res.ok);
    };
    poll();
    const id = window.setInterval(poll, 30000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [settings.mode]);

  const formatClock = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '00:00';
    return `${d.getHours().toString().padStart(2, '0')}:${d
      .getMinutes()
      .toString()
      .padStart(2, '0')}`;
  };

  const hudClock = new Date(nowMs).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const appendMessage = useCallback((msg: ChatMessage, persist = true) => {
    setMessages((prev) => [...prev, msg]);
    if (persist) {
      chatRepo.add(msg);
    }
  }, []);

  const handleAction = useCallback(
    (reply: BrainReply) => {
      if (reply.action === 'confirm_call') {
        const contact = reply.actionData?.contact || '';
        if (contact) setPendingCallContact(contact);
        return;
      }

      if (reply.action === 'open_app') {
        const appName = (reply.actionData?.app || '').trim();
        const url = APP_LINKS[appName.toLowerCase()];
        setActionNotice({
          label: url ? `OPEN ${appName.toUpperCase()}` : `APP ACTION: ${appName.toUpperCase()}`,
          href: url,
        });
        return;
      }

      if (reply.action === 'set_alarm') {
        const time = reply.actionData?.time || '';
        if (time) {
          const parsedDate = parseAlarmTime(time) ?? new Date(Date.now() + 3600000);
          remindersRepo.add(`Alarm (${time})`, parsedDate, true);
          setActionNotice({
            label: `ALARM ARMED // ${parsedDate.toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })}`,
          });
        }
        return;
      }

      if (reply.action === 'start_timer') {
        const seconds = Number(reply.actionData?.seconds || 0);
        const label = reply.actionData?.label || 'Timer';
        if (Number.isFinite(seconds) && seconds > 0) {
          timersRepo.add(label, seconds);
          onRefreshTimers();
          setActionNotice({
            label: `TIMER RUNNING // ${formatDuration(seconds)}`,
          });
        }
        return;
      }

      if (reply.action === 'cancel_timers') {
        timersRepo.clear();
        onRefreshTimers();
        setActionNotice({ label: 'ALL TIMERS CLEARED' });
        return;
      }

      if (reply.action === 'create_reminder') {
        const text = reply.actionData?.text || '';
        const whenAt = reply.actionData?.whenAt
          ? new Date(reply.actionData.whenAt)
          : new Date(Date.now() + 3600000);
        if (text) {
          remindersRepo.add(text, whenAt, false);
          setActionNotice({
            label: `REMINDER ARMED // ${whenAt.toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })}`,
          });
        }
      }
    },
    [onRefreshTimers]
  );

  const scheduleVoiceRestart = useCallback((delayMs = 550) => {
    window.setTimeout(() => {
      if (
        voiceLoopRef.current &&
        !typingRef.current &&
        !voiceService.isSpeaking() &&
        !voiceService.isListening()
      ) {
        startVoiceCaptureRef.current();
      }
    }, delayMs);
  }, []);

  const sendMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text || typingRef.current) return;

      const cfg = settingsRef.current;
      const activeSlot = pendingSlotRef.current;

      // Pause listening while processing to avoid self-echo
      voiceService.stopListening();
      setListening(false);

      setInput('');
      setActionNotice(null);

      // Build multi-turn recent context from prior chat messages
      const history: ConversationTurn[] = messagesRef.current
        .slice(-10)
        .map((m) => ({
          role: m.user ? 'user' : 'assistant',
          content: m.text,
        }));

      const userMsg: ChatMessage = {
        id: `${Date.now()}-u`,
        text,
        user: true,
        time: new Date().toISOString(),
      };
      appendMessage(userMsg, true);
      setTyping(true);

      const reply =
        cfg.mode === 'backend'
          ? await handleBackendMessage(text, cfg, activeSlot, history)
          : await handleOnDeviceMessage(text, cfg, activeSlot, history);

      setPendingSlot(reply.pendingSlot ?? null);

      const isUnknown = reply.text.toLowerCase().startsWith("i didn't understand");
      if (isUnknown) {
        unknownRepo.add(text, reply.confidence ?? cfg.intentConfidence);
      }

      const botMsg: ChatMessage = {
        id: `${Date.now()}-j`,
        text: reply.text,
        user: false,
        time: new Date().toISOString(),
        meta: reply.intent ? `${reply.source ?? 'local'} // ${reply.intent}` : reply.source,
      };

      appendMessage(botMsg, !isUnknown);
      setTyping(false);
      handleAction(reply);

      if (!mutedRef.current && cfg.speakReplies && voiceService.isSynthesisSupported()) {
        voiceService.speak(reply.text, cfg, (isNowSpeaking) => {
          setSpeaking(isNowSpeaking);
          if (!isNowSpeaking && voiceLoopRef.current) {
            scheduleVoiceRestart(450);
          }
        });
      } else if (voiceLoopRef.current) {
        scheduleVoiceRestart(600);
      }
    },
    [appendMessage, handleAction, scheduleVoiceRestart]
  );

  const startVoiceCapture = useCallback(() => {
    const cfg = settingsRef.current;
    const started = voiceService.startListening(cfg.inputLocale, {
      onInterim: (transcript) => {
        setInput(transcript);
      },
      onFinal: (finalText) => {
        setInput(finalText);
        if (cfg.autoSendVoice || voiceLoopRef.current) {
          sendMessageRef.current(finalText);
        }
      },
      onStateChange: (isNowListening) => {
        setListening(isNowListening);
        if (!isNowListening && voiceLoopRef.current && !typingRef.current && !voiceService.isSpeaking()) {
          scheduleVoiceRestart(700);
        }
      },
    });
    if (!started) {
      setVoiceLoopActive(false);
      voiceLoopRef.current = false;
    }
  }, [scheduleVoiceRestart]);

  useEffect(() => {
    sendMessageRef.current = sendMessage;
  }, [sendMessage]);

  useEffect(() => {
    startVoiceCaptureRef.current = startVoiceCapture;
  }, [startVoiceCapture]);

  const toggleMic = () => {
    if (listening) {
      setVoiceLoopActive(false);
      voiceLoopRef.current = false;
      voiceService.stopListening();
      setListening(false);
      return;
    }
    voiceService.stopSpeaking();
    setSpeaking(false);
    startVoiceCapture();
  };

  const toggleVoiceLoop = () => {
    if (voiceLoopActive) {
      setVoiceLoopActive(false);
      voiceLoopRef.current = false;
      voiceService.stopListening();
      setListening(false);
      return;
    }
    setVoiceLoopActive(true);
    voiceLoopRef.current = true;
    voiceService.stopSpeaking();
    setSpeaking(false);
    startVoiceCapture();
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    if (next) {
      voiceService.stopSpeaking();
      setSpeaking(false);
    }
  };

  const clearHistory = () => {
    chatRepo.clear();
    setMessages([]);
    setPendingSlot(null);
    setConfirmClearOpen(false);
    setActionNotice(null);
  };

  const activeTimers = timers.filter((t) => t.status !== 'fired');

  const isBackend = settings.mode === 'backend';
  const badgeColor = isBackend
    ? backendHealthy
      ? 'border-[#00E5FF] text-[#E6E6E6]'
      : 'border-[#FF4D4D] text-[#FF4D4D]'
    : 'border-[#1F1F1F] text-[#6B6B6B]';

  const quickActions = [
    { label: 'TIME', command: 'what is the time' },
    { label: 'TIMER 1M', command: 'set timer for 1 minute' },
    { label: 'ALARM', command: 'set alarm for 6 am' },
    { label: 'NOTES', command: 'take a note buy milk' },
    { label: 'WEATHER', command: `weather in ${settings.defaultCity || 'Chennai'}` },
    { label: 'BRIEFING', command: 'daily briefing' },
  ];

  const telHref =
    pendingCallContact && /^[\d+\-\s()]{5,}$/.test(pendingCallContact.trim())
      ? `tel:${pendingCallContact.replace(/[^\d+]/g, '')}`
      : undefined;

  return (
    <div className="flex flex-col h-full bg-black text-[#E6E6E6]">
      {/* AppBar */}
      <header className="h-14 px-3 sm:px-4 border-b border-[#1F1F1F] bg-black flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5">
          <img src="/assets/logo.svg" alt="JARVIS" className="w-7 h-7" />
          <span className="font-mono-jarvis text-[14px] tracking-[2px] text-[#E6E6E6]">
            JARVIS
          </span>
        </div>

        <div className="flex items-center gap-0.5 sm:gap-1.5">
          <div
            className={`hidden sm:block px-2 py-1 border rounded-[2px] font-mono-jarvis text-[10px] mr-1 ${badgeColor}`}
          >
            {isBackend
              ? backendHealthy
                ? 'BACKEND // ONLINE'
                : 'BACKEND // OFFLINE'
              : 'ON-DEVICE'}
          </div>

          <button
            type="button"
            onClick={onOpenLab}
            title="Classifier Lab"
            aria-label="Classifier Lab"
            className="p-2 text-[#E6E6E6] hover:text-[#00E5FF] transition-colors cursor-pointer"
          >
            <SlidersHorizontal className="w-[17px] h-[17px]" strokeWidth={1.75} />
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            title="Settings"
            aria-label="Settings"
            className="p-2 text-[#E6E6E6] hover:text-[#00E5FF] transition-colors cursor-pointer"
          >
            <Settings className="w-[18px] h-[18px]" strokeWidth={1.75} />
          </button>

          <button
            type="button"
            onClick={onOpenMemory}
            title="Memory"
            aria-label="Memory"
            className="p-2 text-[#E6E6E6] hover:text-[#00E5FF] transition-colors cursor-pointer"
          >
            <Database className="w-[18px] h-[18px]" strokeWidth={1.75} />
          </button>

          <button
            type="button"
            onClick={() => setConfirmClearOpen(true)}
            title="Clear History"
            aria-label="Clear History"
            className="p-2 text-[#E6E6E6] hover:text-[#FF4D4D] transition-colors cursor-pointer"
          >
            <Trash2 className="w-[18px] h-[18px]" strokeWidth={1.75} />
          </button>
        </div>
      </header>

      {/* Subtle HUD Telemetry Strip */}
      <div className="h-7 px-3 sm:px-4 border-b border-[#141414] bg-[#050505] flex items-center justify-between font-mono-jarvis text-[9px] text-[#6B6B6B] shrink-0">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                listening || voiceLoopActive
                  ? 'bg-[#00E5FF] animate-pulse'
                  : typing
                  ? 'bg-[#00E5FF]'
                  : 'bg-[#2A2A2A]'
              }`}
            />
            {voiceLoopActive
              ? listening
                ? 'LOOP // LISTENING'
                : speaking
                ? 'LOOP // SPEAKING'
                : 'LOOP // STANDBY'
              : listening
              ? 'MIC // LISTENING'
              : speaking
              ? 'TTS // SPEAKING'
              : isBackend
              ? backendHealthy
                ? 'SYS // ONLINE'
                : 'SYS // OFFLINE'
              : 'SYS // LOCAL READY'}
          </span>
          <span className="hidden sm:inline text-[#3F3F3F]">|</span>
          <span className="hidden sm:inline">
            CONF &ge; {Math.round(settings.intentConfidence * 100)}%
          </span>
          {settings.llmEnabled && (
            <>
              <span className="hidden sm:inline text-[#3F3F3F]">|</span>
              <span className="hidden sm:inline text-[#00E5FF]/80">AI CTX ON</span>
            </>
          )}
        </div>
        <div className="flex items-center gap-3">
          {activeTimers.length > 0 && (
            <span className="text-[#00E5FF] inline-flex items-center gap-1">
              <Timer className="w-3 h-3" /> {activeTimers.length}
            </span>
          )}
          <span className="tabular-nums text-[#8A8A8A]">{hudClock}</span>
        </div>
      </div>

      {/* Live Active Timers Strip */}
      {activeTimers.length > 0 && (
        <div className="border-b border-[#1F1F1F] bg-[#0A0A0A] px-3 sm:px-6 py-2 shrink-0">
          <div className="max-w-3xl mx-auto flex flex-wrap gap-2">
            {activeTimers.map((t) => {
              const remSec =
                t.status === 'paused'
                  ? t.pausedRemainingSec ?? 0
                  : Math.max(0, Math.ceil((new Date(t.endsAt).getTime() - nowMs) / 1000));
              return (
                <div
                  key={t.id}
                  className="inline-flex items-center gap-2 px-2.5 py-1 bg-black border border-[#00E5FF]/50 rounded-[2px] font-mono-jarvis text-[10px]"
                >
                  <Timer className="w-3 h-3 text-[#00E5FF]" />
                  <span className="text-[#E6E6E6] max-w-[120px] truncate">{t.label}</span>
                  <span className="text-[#00E5FF] tabular-nums">{formatDuration(remSec)}</span>
                  <button
                    type="button"
                    onClick={() => {
                      if (t.status === 'paused') timersRepo.resume(t.id);
                      else timersRepo.pause(t.id);
                      onRefreshTimers();
                    }}
                    aria-label={t.status === 'paused' ? 'Resume timer' : 'Pause timer'}
                    className="text-[#6B6B6B] hover:text-[#00E5FF] cursor-pointer"
                  >
                    {t.status === 'paused' ? (
                      <Play className="w-3 h-3" />
                    ) : (
                      <Pause className="w-3 h-3" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      timersRepo.delete(t.id);
                      onRefreshTimers();
                    }}
                    aria-label="Cancel timer"
                    className="text-[#6B6B6B] hover:text-[#FF4D4D] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Message List */}
      <main className="flex-1 overflow-y-auto px-3 sm:px-6 py-4">
        <div className="max-w-3xl mx-auto h-full flex flex-col">
          {messages.length === 0 && !typing ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-4">
              <div className="w-16 h-16 border border-[#1F1F1F] flex items-center justify-center rounded-[2px] bg-[#000000] p-1 overflow-hidden">
                <img src="/assets/kira-logo.jpg" alt="Kira" className="w-full h-full object-contain" />
              </div>
              <div className="text-center font-mono-jarvis text-[12px] text-[#6B6B6B] leading-[1.8]">
                <div className="text-[#E6E6E6] tracking-[2px]">JARVIS // READY</div>
                <div>{isBackend ? 'BACKEND MODE' : 'ON-DEVICE // ENGLISH + TANGLISH'}</div>
                <div className="text-[10px] text-[#4A4A4A] mt-1">
                  TRY &quot;TIME ENNA&quot; · &quot;TIMER 2 MINUTES&quot; · &quot;SET ALARM&quot;
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3.5 pb-2">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex ${m.user ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={
                      m.user
                        ? 'max-w-[310px] sm:max-w-[420px] bg-[#0A0A0A] border border-[#1F1F1F] rounded-[2px] p-2.5'
                        : 'max-w-[340px] sm:max-w-[480px] border-l-2 border-[#00E5FF] pl-2.5 py-1'
                    }
                  >
                    <p className="text-[14px] leading-relaxed text-[#E6E6E6] whitespace-pre-wrap break-words">
                      {m.text}
                    </p>
                    <div className="mt-1.5 flex items-center gap-2 font-mono-jarvis text-[9px] text-[#6B6B6B]">
                      <span>{formatClock(m.time)}</span>
                      {!m.user && m.meta && (
                        <span className="uppercase">{m.meta}</span>
                      )}
                    </div>
                  </div>
                </div>
              ))}

              {typing && (
                <div className="flex justify-start">
                  <span className="font-mono-jarvis text-[18px] text-[#00E5FF] animate-pulse pl-2">
                    _
                  </span>
                </div>
              )}
              <div ref={listEndRef} />
            </div>
          )}
        </div>
      </main>

      {/* Pending Follow-Up Slot Indicator */}
      {pendingSlot && (
        <div className="border-t border-[#1F1F1F] bg-[#0A0A0A] px-3 sm:px-6 py-1.5">
          <div className="max-w-3xl mx-auto flex items-center justify-between gap-2">
            <span className="font-mono-jarvis text-[10px] text-[#00E5FF]">
              AWAITING {pendingSlot.slot.toUpperCase()} FOR{' '}
              {pendingSlot.intent.replace('_', ' ').toUpperCase()}
            </span>
            <button
              type="button"
              onClick={() => setPendingSlot(null)}
              className="font-mono-jarvis text-[10px] text-[#6B6B6B] hover:text-[#E6E6E6] cursor-pointer"
            >
              CANCEL
            </button>
          </div>
        </div>
      )}

      {/* Action Notice Banner */}
      {actionNotice && (
        <div className="border-t border-[#1F1F1F] bg-[#0A0A0A] px-3 sm:px-6 py-2">
          <div className="max-w-3xl mx-auto flex items-center justify-between gap-2">
            <span className="font-mono-jarvis text-[10px] text-[#00E5FF]">
              {actionNotice.label}
            </span>
            <div className="flex items-center gap-3">
              {actionNotice.href && (
                <a
                  href={actionNotice.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#00E5FF] rounded-[2px] font-mono-jarvis text-[10px] text-[#00E5FF] hover:bg-[#00E5FF]/10"
                >
                  LAUNCH <ExternalLink className="w-3 h-3" />
                </a>
              )}
              <button
                type="button"
                onClick={() => setActionNotice(null)}
                className="font-mono-jarvis text-[10px] text-[#6B6B6B] hover:text-[#E6E6E6] cursor-pointer"
              >
                DISMISS
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Actions */}
      <div className="px-3 sm:px-6 py-1.5">
        <div className="max-w-3xl mx-auto flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap gap-1.5">
            {quickActions.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => sendMessage(item.command)}
                className="h-[30px] px-2.5 bg-black border border-[#1F1F1F] hover:border-[#00E5FF] rounded-[2px] font-mono-jarvis text-[9px] text-[#6B6B6B] hover:text-[#E6E6E6] transition-colors cursor-pointer"
              >
                {item.label}
              </button>
            ))}
          </div>

          {speaking && (
            <button
              type="button"
              onClick={() => {
                voiceService.stopSpeaking();
                setSpeaking(false);
              }}
              className="inline-flex items-center gap-1 h-[30px] px-2.5 bg-black border border-[#00E5FF] rounded-[2px] font-mono-jarvis text-[9px] text-[#00E5FF] cursor-pointer"
            >
              <Square className="w-2.5 h-2.5 fill-current" /> STOP VOICE
            </button>
          )}
        </div>
      </div>

      {/* Input Bar */}
      <footer className="border-t border-[#1F1F1F] bg-black px-3 sm:px-6 py-2.5 shrink-0">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage(input);
          }}
          className="max-w-3xl mx-auto flex items-center gap-1 sm:gap-1.5"
        >
          <button
            type="button"
            onClick={toggleMic}
            disabled={!micSupported}
            title={
              micSupported
                ? listening
                  ? 'Stop listening'
                  : 'Push-to-talk voice input'
                : 'Speech recognition unavailable in this browser'
            }
            aria-label="Voice input"
            className={`p-2 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
              listening && !voiceLoopActive
                ? 'text-[#00E5FF]'
                : 'text-[#E6E6E6] hover:text-[#00E5FF]'
            }`}
          >
            {listening && !voiceLoopActive ? (
              <MicOff className="w-5 h-5" strokeWidth={1.75} />
            ) : (
              <Mic className="w-5 h-5" strokeWidth={1.75} />
            )}
          </button>

          <button
            type="button"
            onClick={toggleVoiceLoop}
            disabled={!micSupported}
            title={
              micSupported
                ? voiceLoopActive
                  ? 'Stop hands-free voice loop'
                  : 'Start hands-free voice loop'
                : 'Speech recognition unavailable in this browser'
            }
            aria-label="Hands-free voice loop"
            className={`p-2 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
              voiceLoopActive
                ? 'text-[#00E5FF] animate-pulse'
                : 'text-[#6B6B6B] hover:text-[#00E5FF]'
            }`}
          >
            <Radio className="w-[18px] h-[18px]" strokeWidth={1.75} />
          </button>

          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              pendingSlot
                ? `ENTER ${pendingSlot.slot.toUpperCase()}...`
                : voiceLoopActive
                ? 'HANDS-FREE LOOP ACTIVE...'
                : 'COMMAND'
            }
            className="flex-1 h-9 px-3 bg-[#0A0A0A] border border-[#1F1F1F] focus:border-[#00E5FF] focus:outline-none rounded-[2px] text-[14px] text-[#E6E6E6] placeholder:font-mono-jarvis placeholder:text-[11px] placeholder:text-[#6B6B6B]"
          />

          <button
            type="submit"
            disabled={typing || !input.trim()}
            title="Send"
            aria-label="Send"
            className="p-2 text-[#E6E6E6] hover:text-[#00E5FF] disabled:opacity-40 transition-colors cursor-pointer"
          >
            <ArrowUp className="w-5 h-5" strokeWidth={1.75} />
          </button>

          <button
            type="button"
            onClick={toggleMute}
            title={muted ? 'Unmute voice replies' : 'Mute voice replies'}
            aria-label={muted ? 'Unmute voice replies' : 'Mute voice replies'}
            className="p-2 text-[#E6E6E6] hover:text-[#00E5FF] transition-colors cursor-pointer"
          >
            {muted ? (
              <VolumeX className="w-5 h-5 text-[#6B6B6B]" strokeWidth={1.75} />
            ) : (
              <Volume2 className="w-5 h-5" strokeWidth={1.75} />
            )}
          </button>
        </form>
      </footer>

      {/* Clear History Modal */}
      {confirmClearOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#0A0A0A] border border-[#1F1F1F] rounded-[2px] p-4">
            <h2 className="font-mono-jarvis text-[12px] text-[#E6E6E6] mb-2">
              CLEAR HISTORY
            </h2>
            <p className="text-[13px] text-[#6B6B6B] mb-4">
              Remove all chat history?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmClearOpen(false)}
                className="px-3 py-1.5 border border-[#1F1F1F] rounded-[2px] font-mono-jarvis text-[10px] text-[#E6E6E6] cursor-pointer"
              >
                CANCEL
              </button>
              <button
                type="button"
                onClick={clearHistory}
                className="px-3 py-1.5 border border-[#FF4D4D] rounded-[2px] font-mono-jarvis text-[10px] text-[#FF4D4D] cursor-pointer"
              >
                CLEAR
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Call Confirmation Modal */}
      {pendingCallContact && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#0A0A0A] border border-[#1F1F1F] rounded-[2px] p-4">
            <h2 className="font-mono-jarvis text-[12px] text-[#00E5FF] mb-2 flex items-center gap-2">
              <Phone className="w-3.5 h-3.5" /> CALL CONTACT
            </h2>
            <p className="text-[14px] text-[#E6E6E6] mb-4">
              Call {pendingCallContact}?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingCallContact(null)}
                className="px-3 py-1.5 border border-[#1F1F1F] rounded-[2px] font-mono-jarvis text-[10px] text-[#E6E6E6] cursor-pointer"
              >
                CANCEL
              </button>
              {telHref ? (
                <a
                  href={telHref}
                  onClick={() => setPendingCallContact(null)}
                  className="px-3 py-1.5 border border-[#00E5FF] rounded-[2px] font-mono-jarvis text-[10px] text-[#00E5FF] cursor-pointer"
                >
                  CALL
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    const target = pendingCallContact;
                    setPendingCallContact(null);
                    setActionNotice({
                      label: `CALL INITIATED // ${target.toUpperCase()}`,
                    });
                  }}
                  className="px-3 py-1.5 border border-[#00E5FF] rounded-[2px] font-mono-jarvis text-[10px] text-[#00E5FF] cursor-pointer"
                >
                  CALL
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
