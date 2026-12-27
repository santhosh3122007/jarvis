import type {
  FactItem,
  NoteItem,
  ReminderItem,
  TimerItem,
  UnknownMessageItem,
} from '../../src/shared/types.js';

export type MemoryCategory = 'fact' | 'preference';

export interface StoredFact extends FactItem {
  category: MemoryCategory;
  source?: string;
}

export interface StoredConversationTurn {
  id: number;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

export interface ConversationSummary {
  conversationId: string;
  summary: string;
  turnCount: number;
  updatedAt: string;
}

export type PermissionGrantStatus = 'granted' | 'denied' | 'not_requested' | 'restricted';

export interface DeviceProfile {
  deviceId: string;
  deviceName: string;
  platform: 'android';
  osVersion: string;
  appVersion: string;
  capabilities: string[];
  permissions: Record<string, PermissionGrantStatus>;
  installedApps: string[];
  ownerPrincipalId: string;
  registeredAt: string;
  updatedAt: string;
}

export interface AuditEntry {
  id: number;
  event: string;
  principalId: string;
  toolName?: string;
  taskId?: string;
  outcome: 'ok' | 'denied' | 'failed' | 'pending';
  detail?: string;
  createdAt: string;
}

import type { AgentTask, ConfirmationRecord } from '../agent/types.js';

export interface PersistedDatabase {
  schemaVersion: number;
  counters: {
    note: number;
    reminder: number;
    timer: number;
    unknown: number;
    turn: number;
    audit: number;
  };
  facts: StoredFact[];
  notes: NoteItem[];
  reminders: ReminderItem[];
  timers: TimerItem[];
  unknown: UnknownMessageItem[];
  conversations: StoredConversationTurn[];
  summaries: ConversationSummary[];
  conversationOwners: Record<string, string>;
  devices: DeviceProfile[];
  auditLog: AuditEntry[];
  tasks: AgentTask[];
  confirmations: ConfirmationRecord[];
}

export function createEmptyDatabase(): PersistedDatabase {
  return {
    schemaVersion: 3,
    counters: {
      note: 1,
      reminder: 1,
      timer: 1,
      unknown: 1,
      turn: 1,
      audit: 1,
    },
    facts: [],
    notes: [],
    reminders: [],
    timers: [],
    unknown: [],
    conversations: [],
    summaries: [],
    conversationOwners: {},
    devices: [],
    auditLog: [],
    tasks: [],
    confirmations: [],
  };
}
