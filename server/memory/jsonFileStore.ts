import fs from 'node:fs';
import path from 'node:path';
import type { NoteItem, ReminderItem, TimerItem, UnknownMessageItem } from '../../src/shared/types.js';
import type { AgentTask, ConfirmationRecord } from '../agent/types.js';
import type { Logger } from '../logger.js';
import type { JarvisRepository } from './repository.js';
import {
  createEmptyDatabase,
  type AuditEntry,
  type ConversationSummary,
  type DeviceProfile,
  type MemoryCategory,
  type PersistedDatabase,
  type StoredConversationTurn,
  type StoredFact,
} from './types.js';

function normalizeKey(key: string): string {
  return key.trim().toLowerCase().replace(/\s+/g, '_');
}

function normalizeText(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Durable single-file JSON repository with atomic writes (tmp + rename) and
 * automatic .bak backup recovery. Easily replaceable with SQLite/Postgres/Firestore
 * by implementing JarvisRepository.
 */
export class JsonFileRepository implements JarvisRepository {
  private readonly filePath: string | null;
  private readonly backupPath: string | null;
  private readonly logger?: Logger;
  private db: PersistedDatabase;

  constructor(options?: { filePath?: string | null; logger?: Logger }) {
    this.filePath = options?.filePath ?? null;
    this.backupPath = this.filePath ? `${this.filePath}.bak` : null;
    this.logger = options?.logger;
    this.db = this.load();
  }

  private load(): PersistedDatabase {
    if (!this.filePath) {
      return createEmptyDatabase();
    }

    const candidates = [this.filePath, this.backupPath].filter((p): p is string => Boolean(p));
    for (const candidate of candidates) {
      try {
        if (!fs.existsSync(candidate)) continue;
        const raw = fs.readFileSync(candidate, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<PersistedDatabase>;
        if (parsed && typeof parsed === 'object' && Array.isArray(parsed.facts)) {
          const base = createEmptyDatabase();
          return {
            schemaVersion: Math.max(parsed.schemaVersion ?? 1, base.schemaVersion),
            counters: { ...base.counters, ...(parsed.counters || {}) },
            facts: parsed.facts ?? [],
            notes: parsed.notes ?? [],
            reminders: parsed.reminders ?? [],
            timers: parsed.timers ?? [],
            unknown: parsed.unknown ?? [],
            conversations: parsed.conversations ?? [],
            summaries: parsed.summaries ?? [],
            conversationOwners: parsed.conversationOwners ?? {},
            devices: parsed.devices ?? [],
            auditLog: parsed.auditLog ?? [],
            tasks: parsed.tasks ?? [],
            confirmations: parsed.confirmations ?? [],
          };
        }
      } catch (err) {
        this.logger?.warn('storage.load_failed', {
          candidate: path.basename(candidate),
          reason: err instanceof Error ? err.message : 'parse_error',
        });
      }
    }

    return createEmptyDatabase();
  }

  private persist(): void {
    if (!this.filePath || !this.backupPath) return;
    try {
      const dir = path.dirname(this.filePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmpPath = `${this.filePath}.tmp`;
      const serialized = JSON.stringify(this.db, null, 2);
      fs.writeFileSync(tmpPath, serialized, 'utf-8');
      if (fs.existsSync(this.filePath)) {
        fs.copyFileSync(this.filePath, this.backupPath);
      }
      fs.renameSync(tmpPath, this.filePath);
    } catch (err) {
      this.logger?.error('storage.persist_failed', {
        reason: err instanceof Error ? err.message : 'io_error',
      });
    }
  }

  public upsertFact(
    key: string,
    value: string,
    category: MemoryCategory = 'fact',
    source = 'explicit'
  ): StoredFact {
    const cleanKey = normalizeKey(key);
    const now = new Date().toISOString();
    const existingIdx = this.db.facts.findIndex((f) => normalizeKey(f.key) === cleanKey);
    if (existingIdx >= 0) {
      const existing = this.db.facts[existingIdx];
      const updated: StoredFact = {
        ...existing,
        key: cleanKey,
        value: value.trim(),
        category,
        source,
        updatedAt: now,
      };
      this.db.facts[existingIdx] = updated;
      this.persist();
      return updated;
    }

    const created: StoredFact = {
      key: cleanKey,
      value: value.trim(),
      category,
      source,
      createdAt: now,
      updatedAt: now,
    };
    this.db.facts.unshift(created);
    this.persist();
    return created;
  }

  public getFact(key: string): StoredFact | null {
    const cleanKey = normalizeKey(key);
    return this.db.facts.find((f) => normalizeKey(f.key) === cleanKey) ?? null;
  }

  public deleteFact(key: string): boolean {
    const cleanKey = normalizeKey(key);
    const before = this.db.facts.length;
    this.db.facts = this.db.facts.filter((f) => normalizeKey(f.key) !== cleanKey);
    const deleted = this.db.facts.length < before;
    if (deleted) this.persist();
    return deleted;
  }

  public listFacts(category?: MemoryCategory): StoredFact[] {
    const list = category
      ? this.db.facts.filter((f) => f.category === category)
      : [...this.db.facts];
    return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  public addNote(text: string): NoteItem {
    const clean = text.trim();
    const normalized = normalizeText(clean);
    const duplicate = this.db.notes.find((n) => normalizeText(n.text) === normalized);
    if (duplicate) {
      return duplicate;
    }
    const now = new Date().toISOString();
    const item: NoteItem = {
      id: this.db.counters.note++,
      text: clean,
      createdAt: now,
      updatedAt: now,
    };
    this.db.notes.unshift(item);
    this.persist();
    return item;
  }

  public listNotes(): NoteItem[] {
    return [...this.db.notes];
  }

  public deleteNote(id: number): boolean {
    const idx = this.db.notes.findIndex((n) => n.id === id);
    if (idx === -1) return false;
    this.db.notes.splice(idx, 1);
    this.persist();
    return true;
  }

  public addReminder(text: string, whenAt: string, isAlarm = false): ReminderItem {
    const clean = text.trim();
    const normalized = normalizeText(clean);
    const duplicate = this.db.reminders.find(
      (r) => !r.fired && normalizeText(r.text) === normalized && r.whenAt === whenAt
    );
    if (duplicate) return duplicate;

    const now = new Date().toISOString();
    const item: ReminderItem = {
      id: this.db.counters.reminder++,
      text: clean,
      whenAt,
      createdAt: now,
      updatedAt: now,
      fired: false,
      isAlarm,
    };
    this.db.reminders.push(item);
    this.persist();
    return item;
  }

  public listReminders(): ReminderItem[] {
    return [...this.db.reminders].sort((a, b) => a.whenAt.localeCompare(b.whenAt));
  }

  public getReminder(id: number): ReminderItem | null {
    return this.db.reminders.find((r) => r.id === id) ?? null;
  }

  public deleteReminder(id: number): boolean {
    const idx = this.db.reminders.findIndex((r) => r.id === id);
    if (idx === -1) return false;
    this.db.reminders.splice(idx, 1);
    this.persist();
    return true;
  }

  public addTimer(label: string, durationSec: number): TimerItem {
    const now = Date.now();
    const item: TimerItem = {
      id: this.db.counters.timer++,
      label: label.trim() || `Timer (${durationSec}s)`,
      durationSec,
      endsAt: new Date(now + durationSec * 1000).toISOString(),
      pausedRemainingSec: null,
      status: 'running',
      createdAt: new Date(now).toISOString(),
    };
    this.db.timers.push(item);
    this.persist();
    return item;
  }

  public listTimers(): TimerItem[] {
    return [...this.db.timers].sort((a, b) => a.endsAt.localeCompare(b.endsAt));
  }

  public cancelTimer(id: number): boolean {
    const idx = this.db.timers.findIndex((t) => t.id === id);
    if (idx === -1) return false;
    this.db.timers.splice(idx, 1);
    this.persist();
    return true;
  }

  public clearActiveTimers(): number {
    const activeCount = this.db.timers.filter((t) => t.status === 'running' || t.status === 'paused').length;
    this.db.timers = this.db.timers.filter((t) => t.status === 'fired');
    if (activeCount > 0) this.persist();
    return activeCount;
  }

  public appendTurn(
    conversationId: string,
    role: 'user' | 'assistant',
    content: string
  ): StoredConversationTurn {
    const item: StoredConversationTurn = {
      id: this.db.counters.turn++,
      conversationId,
      role,
      content: content.trim().slice(0, 2000),
      createdAt: new Date().toISOString(),
    };
    this.db.conversations.push(item);
    if (this.db.conversations.length > 500) {
      this.db.conversations = this.db.conversations.slice(-500);
    }
    this.persist();
    return item;
  }

  public getRecentTurns(conversationId: string, limit = 10): StoredConversationTurn[] {
    return this.db.conversations
      .filter((t) => t.conversationId === conversationId)
      .slice(-Math.max(1, Math.min(50, limit)));
  }

  public searchTurns(query: string, conversationId?: string, limit = 10): StoredConversationTurn[] {
    const q = query.trim().toLowerCase();
    const filtered = this.db.conversations.filter((t) => {
      if (conversationId && t.conversationId !== conversationId) return false;
      if (!q) return true;
      return t.content.toLowerCase().includes(q);
    });
    return filtered.slice(-Math.max(1, Math.min(50, limit))).reverse();
  }

  public saveSummary(conversationId: string, summary: string, turnCount: number): ConversationSummary {
    const now = new Date().toISOString();
    const idx = this.db.summaries.findIndex((s) => s.conversationId === conversationId);
    const item: ConversationSummary = {
      conversationId,
      summary: summary.trim().slice(0, 1500),
      turnCount,
      updatedAt: now,
    };
    if (idx >= 0) {
      this.db.summaries[idx] = item;
    } else {
      this.db.summaries.push(item);
    }
    this.persist();
    return item;
  }

  public getSummary(conversationId: string): ConversationSummary | null {
    return this.db.summaries.find((s) => s.conversationId === conversationId) ?? null;
  }

  public clearConversation(conversationId: string): number {
    const before = this.db.conversations.length;
    this.db.conversations = this.db.conversations.filter((t) => t.conversationId !== conversationId);
    this.db.summaries = this.db.summaries.filter((s) => s.conversationId !== conversationId);
    delete this.db.conversationOwners[conversationId];
    const removed = before - this.db.conversations.length;
    if (removed > 0) this.persist();
    return removed;
  }

  public setConversationOwner(conversationId: string, principalId: string): void {
    if (!this.db.conversationOwners[conversationId]) {
      this.db.conversationOwners[conversationId] = principalId;
      this.persist();
    }
  }

  public getConversationOwner(conversationId: string): string | null {
    return this.db.conversationOwners[conversationId] ?? null;
  }

  public saveConfirmations(records: ConfirmationRecord[]): void {
    this.db.confirmations = records.slice(-200);
    this.persist();
  }

  public listConfirmations(): ConfirmationRecord[] {
    return [...this.db.confirmations];
  }

  public upsertTask(task: AgentTask): AgentTask {
    const idx = this.db.tasks.findIndex((t) => t.id === task.id);
    if (idx >= 0) {
      this.db.tasks[idx] = task;
    } else {
      this.db.tasks.unshift(task);
      if (this.db.tasks.length > 200) {
        this.db.tasks.length = 200;
      }
    }
    this.persist();
    return task;
  }

  public getTask(taskId: string): AgentTask | null {
    return this.db.tasks.find((t) => t.id === taskId) ?? null;
  }

  public listTasks(principalId: string, limit = 25): AgentTask[] {
    return this.db.tasks
      .filter((t) => t.principalId === principalId)
      .slice(0, Math.max(1, Math.min(100, limit)));
  }

  public logUnknown(message: string, confidence: number): UnknownMessageItem {
    const item: UnknownMessageItem = {
      id: this.db.counters.unknown++,
      message: message.trim().slice(0, 500),
      confidence,
      createdAt: new Date().toISOString(),
    };
    this.db.unknown.unshift(item);
    if (this.db.unknown.length > 200) {
      this.db.unknown.length = 200;
    }
    this.persist();
    return item;
  }

  public listUnknown(): UnknownMessageItem[] {
    return [...this.db.unknown];
  }

  public clearUnknown(): void {
    this.db.unknown = [];
    this.persist();
  }

  public upsertDevice(profile: Omit<DeviceProfile, 'registeredAt' | 'updatedAt'>): DeviceProfile {
    const now = new Date().toISOString();
    const idx = this.db.devices.findIndex((d) => d.deviceId === profile.deviceId);
    if (idx >= 0) {
      const updated: DeviceProfile = {
        ...profile,
        registeredAt: this.db.devices[idx].registeredAt,
        updatedAt: now,
      };
      this.db.devices[idx] = updated;
      this.persist();
      return updated;
    }
    const created: DeviceProfile = {
      ...profile,
      registeredAt: now,
      updatedAt: now,
    };
    this.db.devices.push(created);
    this.persist();
    return created;
  }

  public getDevice(deviceId: string): DeviceProfile | null {
    return this.db.devices.find((d) => d.deviceId === deviceId) ?? null;
  }

  public listDevices(): DeviceProfile[] {
    return [...this.db.devices];
  }

  public appendAudit(entry: Omit<AuditEntry, 'id' | 'createdAt'>): AuditEntry {
    const item: AuditEntry = {
      ...entry,
      id: this.db.counters.audit++,
      createdAt: new Date().toISOString(),
    };
    this.db.auditLog.unshift(item);
    if (this.db.auditLog.length > 500) {
      this.db.auditLog.length = 500;
    }
    this.persist();
    return item;
  }

  public listAudit(limit = 50): AuditEntry[] {
    return this.db.auditLog.slice(0, Math.max(1, Math.min(200, limit)));
  }

  public clearAll(): void {
    this.db.facts = [];
    this.db.notes = [];
    this.db.reminders = [];
    this.db.timers = [];
    this.db.unknown = [];
    this.db.conversations = [];
    this.db.summaries = [];
    this.db.tasks = [];
    this.persist();
  }
}
