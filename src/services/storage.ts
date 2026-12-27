import type {
  ChatMessage,
  FactItem,
  JarvisSettings,
  NoteItem,
  ReminderItem,
  TimerItem,
  UnknownMessageItem,
} from '../shared/types';

const KEYS = {
  settings: 'jarvis_settings_v1',
  facts: 'jarvis_facts_v1',
  notes: 'jarvis_notes_v1',
  reminders: 'jarvis_reminders_v1',
  timers: 'jarvis_timers_v1',
  chat: 'jarvis_chat_v1',
  unknown: 'jarvis_unknown_v1',
};

export const DEFAULT_SETTINGS: JarvisSettings = {
  mode: 'onDevice',
  backendToken: '',
  speakReplies: true,
  handsFreeVoice: false,
  autoSendVoice: true,
  inputLocale: 'en-US',
  ttsLocale: 'en-US',
  speechRate: 0.5,
  pitch: 1.0,
  intentConfidence: 0.6,
  llmEnabled: false,
  useMemoryInAi: false,
  memoryEnabled: true,
  allowCalls: false,
  allowSms: false,
  defaultCity: 'Chennai',
  soundAlerts: true,
  browserNotifications: false,
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  localStorage.setItem(key, JSON.stringify(value));
}

export const settingsStorage = {
  load(): JarvisSettings {
    return { ...DEFAULT_SETTINGS, ...readJson<Partial<JarvisSettings>>(KEYS.settings, {}) };
  },
  save(settings: JarvisSettings): void {
    writeJson(KEYS.settings, settings);
  },
  getDailyLlmCalls(): number {
    const today = new Date().toISOString().slice(0, 10);
    return Number(localStorage.getItem(`jarvis_llm_calls_${today}`) || '0');
  },
  incrementDailyLlmCalls(): number {
    const today = new Date().toISOString().slice(0, 10);
    const next = this.getDailyLlmCalls() + 1;
    localStorage.setItem(`jarvis_llm_calls_${today}`, String(next));
    return next;
  },
};

export const memoryRepo = {
  listAll(): FactItem[] {
    return readJson<FactItem[]>(KEYS.facts, []).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
    );
  },
  search(query: string): FactItem[] {
    const q = query.trim().toLowerCase();
    if (!q) return this.listAll();
    return this.listAll().filter(
      (f) => f.key.toLowerCase().includes(q) || f.value.toLowerCase().includes(q)
    );
  },
  getValue(key: string): string | null {
    const found = this.listAll().find((f) => f.key === key);
    return found ? found.value : null;
  },
  setValue(key: string, value: string): void {
    const now = new Date().toISOString();
    const list = readJson<FactItem[]>(KEYS.facts, []);
    const idx = list.findIndex((f) => f.key === key);
    if (idx >= 0) {
      list[idx] = { ...list[idx], value, updatedAt: now };
    } else {
      list.unshift({ key, value, createdAt: now, updatedAt: now });
    }
    writeJson(KEYS.facts, list);
  },
  deleteByKey(key: string): void {
    const list = readJson<FactItem[]>(KEYS.facts, []).filter((f) => f.key !== key);
    writeJson(KEYS.facts, list);
  },
  clear(): void {
    writeJson(KEYS.facts, []);
  },
  exportJson(): string {
    return JSON.stringify(this.listAll(), null, 2);
  },
};

export const notesRepo = {
  listAll(): NoteItem[] {
    return readJson<NoteItem[]>(KEYS.notes, []).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
  },
  search(query: string): NoteItem[] {
    const q = query.trim().toLowerCase();
    if (!q) return this.listAll();
    return this.listAll().filter((n) => n.text.toLowerCase().includes(q));
  },
  add(text: string): NoteItem {
    const now = new Date().toISOString();
    const list = readJson<NoteItem[]>(KEYS.notes, []);
    const item: NoteItem = {
      id: Date.now() + Math.floor(Math.random() * 1000),
      text,
      createdAt: now,
      updatedAt: now,
    };
    list.unshift(item);
    writeJson(KEYS.notes, list);
    return item;
  },
  update(id: number, text: string): void {
    const now = new Date().toISOString();
    const list = readJson<NoteItem[]>(KEYS.notes, []).map((n) =>
      n.id === id ? { ...n, text, updatedAt: now } : n
    );
    writeJson(KEYS.notes, list);
  },
  delete(id: number): void {
    const list = readJson<NoteItem[]>(KEYS.notes, []).filter((n) => n.id !== id);
    writeJson(KEYS.notes, list);
  },
  clear(): void {
    writeJson(KEYS.notes, []);
  },
  exportJson(): string {
    return JSON.stringify(this.listAll(), null, 2);
  },
};

export const remindersRepo = {
  listAll(): ReminderItem[] {
    return readJson<ReminderItem[]>(KEYS.reminders, []).sort((a, b) =>
      a.whenAt.localeCompare(b.whenAt)
    );
  },
  search(query: string): ReminderItem[] {
    const q = query.trim().toLowerCase();
    if (!q) return this.listAll();
    return this.listAll().filter((r) => r.text.toLowerCase().includes(q));
  },
  add(text: string, whenAt: Date, isAlarm = false): ReminderItem {
    const now = new Date().toISOString();
    const list = readJson<ReminderItem[]>(KEYS.reminders, []);
    const item: ReminderItem = {
      id: Date.now() + Math.floor(Math.random() * 1000),
      text,
      whenAt: whenAt.toISOString(),
      createdAt: now,
      updatedAt: now,
      fired: false,
      isAlarm,
    };
    list.push(item);
    writeJson(KEYS.reminders, list);
    return item;
  },
  update(id: number, text: string, whenAt: Date): void {
    const now = new Date().toISOString();
    const list = readJson<ReminderItem[]>(KEYS.reminders, []).map((r) =>
      r.id === id
        ? {
            ...r,
            text,
            whenAt: whenAt.toISOString(),
            updatedAt: now,
            fired: whenAt.getTime() > Date.now() ? false : r.fired,
          }
        : r
    );
    writeJson(KEYS.reminders, list);
  },
  markFired(id: number, fired = true): void {
    const now = new Date().toISOString();
    const list = readJson<ReminderItem[]>(KEYS.reminders, []).map((r) =>
      r.id === id ? { ...r, fired, updatedAt: now } : r
    );
    writeJson(KEYS.reminders, list);
  },
  snooze(id: number, minutes = 5): ReminderItem | null {
    const nextWhen = new Date(Date.now() + minutes * 60 * 1000);
    let updated: ReminderItem | null = null;
    const now = new Date().toISOString();
    const list = readJson<ReminderItem[]>(KEYS.reminders, []).map((r) => {
      if (r.id === id) {
        updated = { ...r, whenAt: nextWhen.toISOString(), fired: false, updatedAt: now };
        return updated;
      }
      return r;
    });
    writeJson(KEYS.reminders, list);
    return updated;
  },
  delete(id: number): void {
    const list = readJson<ReminderItem[]>(KEYS.reminders, []).filter((r) => r.id !== id);
    writeJson(KEYS.reminders, list);
  },
  clear(): void {
    writeJson(KEYS.reminders, []);
  },
  exportJson(): string {
    return JSON.stringify(this.listAll(), null, 2);
  },
};

export const timersRepo = {
  listAll(): TimerItem[] {
    return readJson<TimerItem[]>(KEYS.timers, []).sort((a, b) =>
      a.endsAt.localeCompare(b.endsAt)
    );
  },
  add(label: string, durationSec: number): TimerItem {
    const now = Date.now();
    const item: TimerItem = {
      id: now + Math.floor(Math.random() * 1000),
      label,
      durationSec,
      endsAt: new Date(now + durationSec * 1000).toISOString(),
      pausedRemainingSec: null,
      status: 'running',
      createdAt: new Date(now).toISOString(),
    };
    const list = readJson<TimerItem[]>(KEYS.timers, []);
    list.push(item);
    writeJson(KEYS.timers, list);
    return item;
  },
  pause(id: number): void {
    const now = Date.now();
    const list = readJson<TimerItem[]>(KEYS.timers, []).map((t) => {
      if (t.id !== id || t.status !== 'running') return t;
      const remaining = Math.max(0, Math.ceil((new Date(t.endsAt).getTime() - now) / 1000));
      return { ...t, status: 'paused' as const, pausedRemainingSec: remaining };
    });
    writeJson(KEYS.timers, list);
  },
  resume(id: number): void {
    const now = Date.now();
    const list = readJson<TimerItem[]>(KEYS.timers, []).map((t) => {
      if (t.id !== id || t.status !== 'paused') return t;
      const rem = Math.max(1, t.pausedRemainingSec ?? t.durationSec);
      return {
        ...t,
        status: 'running' as const,
        pausedRemainingSec: null,
        endsAt: new Date(now + rem * 1000).toISOString(),
      };
    });
    writeJson(KEYS.timers, list);
  },
  markFired(id: number): void {
    const list = readJson<TimerItem[]>(KEYS.timers, []).map((t) =>
      t.id === id ? { ...t, status: 'fired' as const, pausedRemainingSec: 0 } : t
    );
    writeJson(KEYS.timers, list);
  },
  delete(id: number): void {
    const list = readJson<TimerItem[]>(KEYS.timers, []).filter((t) => t.id !== id);
    writeJson(KEYS.timers, list);
  },
  clear(): void {
    writeJson(KEYS.timers, []);
  },
};

export const chatRepo = {
  listAll(): ChatMessage[] {
    return readJson<ChatMessage[]>(KEYS.chat, []);
  },
  add(msg: ChatMessage): void {
    const list = readJson<ChatMessage[]>(KEYS.chat, []);
    list.push(msg);
    writeJson(KEYS.chat, list);
  },
  clear(): void {
    writeJson(KEYS.chat, []);
  },
  exportJson(): string {
    return JSON.stringify(this.listAll(), null, 2);
  },
};

export const unknownRepo = {
  listAll(): UnknownMessageItem[] {
    return readJson<UnknownMessageItem[]>(KEYS.unknown, []);
  },
  add(message: string, confidence: number): void {
    const list = readJson<UnknownMessageItem[]>(KEYS.unknown, []);
    list.unshift({
      id: Date.now(),
      message,
      confidence,
      createdAt: new Date().toISOString(),
    });
    writeJson(KEYS.unknown, list.slice(0, 200));
  },
  clear(): void {
    writeJson(KEYS.unknown, []);
  },
  exportJson(): string {
    return JSON.stringify(this.listAll(), null, 2);
  },
};
