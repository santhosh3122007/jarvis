import type { NoteItem, ReminderItem, TimerItem, UnknownMessageItem } from '../../src/shared/types.js';
import type {
  AuditEntry,
  ConversationSummary,
  DeviceProfile,
  MemoryCategory,
  StoredConversationTurn,
  StoredFact,
} from './types.js';

import type { AgentTask, ConfirmationRecord } from '../agent/types.js';

export interface JarvisRepository {
  // Facts & Preferences
  upsertFact(key: string, value: string, category?: MemoryCategory, source?: string): StoredFact;
  getFact(key: string): StoredFact | null;
  deleteFact(key: string): boolean;
  listFacts(category?: MemoryCategory): StoredFact[];

  // Notes
  addNote(text: string): NoteItem;
  listNotes(): NoteItem[];
  deleteNote(id: number): boolean;

  // Reminders & Alarms
  addReminder(text: string, whenAt: string, isAlarm?: boolean): ReminderItem;
  listReminders(): ReminderItem[];
  getReminder(id: number): ReminderItem | null;
  deleteReminder(id: number): boolean;

  // Timers
  addTimer(label: string, durationSec: number): TimerItem;
  listTimers(): TimerItem[];
  cancelTimer(id: number): boolean;
  clearActiveTimers(): number;

  // Short-term conversation turns, summaries & session isolation
  appendTurn(conversationId: string, role: 'user' | 'assistant', content: string): StoredConversationTurn;
  getRecentTurns(conversationId: string, limit?: number): StoredConversationTurn[];
  searchTurns(query: string, conversationId?: string, limit?: number): StoredConversationTurn[];
  clearConversation(conversationId: string): number;
  saveSummary(conversationId: string, summary: string, turnCount: number): ConversationSummary;
  getSummary(conversationId: string): ConversationSummary | null;
  setConversationOwner(conversationId: string, principalId: string): void;
  getConversationOwner(conversationId: string): string | null;

  // Persistent agent task history & confirmations
  upsertTask(task: AgentTask): AgentTask;
  getTask(taskId: string): AgentTask | null;
  listTasks(principalId: string, limit?: number): AgentTask[];
  saveConfirmations(records: ConfirmationRecord[]): void;
  listConfirmations(): ConfirmationRecord[];

  // Unknown utterances (for retraining)
  logUnknown(message: string, confidence: number): UnknownMessageItem;
  listUnknown(): UnknownMessageItem[];
  clearUnknown(): void;

  // Devices & Capabilities
  upsertDevice(profile: Omit<DeviceProfile, 'registeredAt' | 'updatedAt'>): DeviceProfile;
  getDevice(deviceId: string): DeviceProfile | null;
  listDevices(): DeviceProfile[];

  // Audit Log
  appendAudit(entry: Omit<AuditEntry, 'id' | 'createdAt'>): AuditEntry;
  listAudit(limit?: number): AuditEntry[];

  // Clear all user memory (keeps audit log optional)
  clearAll(): void;
}
