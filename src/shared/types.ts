export type JarvisMode = 'onDevice' | 'backend';

export interface TfidfVectorizerConfig {
  analyzer: 'word' | 'char' | 'char_wb';
  ngram_range: [number, number];
  vocabulary: Record<string, number>;
  idf: number[];
}

export interface IntentModelData {
  version: number;
  threshold: number;
  labels: string[];
  intercepts: number[];
  coefficients: number[][];
  tfidf: {
    word?: TfidfVectorizerConfig;
    char?: TfidfVectorizerConfig;
  };
}

export interface IntentScore {
  intent: string;
  confidence: number;
}

export interface IntentPrediction {
  intent: string;
  confidence: number;
  topScores?: IntentScore[];
}

export interface Slots {
  time: string | null;
  app: string | null;
  contact: string | null;
  name: string | null;
  note: string | null;
}

export type SlotKey = keyof Slots;

export interface PendingSlot {
  intent: string;
  slot: SlotKey;
}

export interface ConversationTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface TimerItem {
  id: number;
  label: string;
  durationSec: number;
  endsAt: string;
  pausedRemainingSec: number | null;
  status: 'running' | 'paused' | 'fired';
  createdAt: string;
}

export interface FiringAlert {
  id: string;
  kind: 'timer' | 'reminder' | 'alarm';
  title: string;
  detail: string;
  sourceId: number;
  firedAt: string;
}

export interface BrainReply {
  text: string;
  action?:
    | 'open_app'
    | 'set_alarm'
    | 'confirm_call'
    | 'recall_name'
    | 'start_timer'
    | 'cancel_timers'
    | 'create_reminder'
    | 'create_note';
  actionData?: Record<string, string>;
  source?: 'rule' | 'classifier' | 'llm' | 'backend' | 'fallback';
  intent?: string;
  confidence?: number;
  pendingSlot?: PendingSlot;
  taskId?: string;
  status?: string;
  provider?: string;
  schemaVersion?: number;
}

export interface FactItem {
  key: string;
  value: string;
  createdAt: string;
  updatedAt: string;
}

export interface NoteItem {
  id: number;
  text: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReminderItem {
  id: number;
  text: string;
  whenAt: string;
  createdAt: string;
  updatedAt: string;
  fired?: boolean;
  isAlarm?: boolean;
}

export interface ChatMessage {
  id: string;
  text: string;
  user: boolean;
  time: string;
  meta?: string;
}

export interface UnknownMessageItem {
  id: number;
  message: string;
  confidence: number;
  createdAt: string;
}

export interface JarvisSettings {
  mode: JarvisMode;
  backendToken: string;
  speakReplies: boolean;
  handsFreeVoice: boolean;
  autoSendVoice: boolean;
  inputLocale: string;
  ttsLocale: string;
  speechRate: number;
  pitch: number;
  intentConfidence: number;
  llmEnabled: boolean;
  useMemoryInAi: boolean;
  memoryEnabled: boolean;
  allowCalls: boolean;
  allowSms: boolean;
  defaultCity: string;
  soundAlerts: boolean;
  browserNotifications: boolean;
}
