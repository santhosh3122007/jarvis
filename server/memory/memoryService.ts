import type { NoteItem, ReminderItem, TimerItem, UnknownMessageItem } from '../../src/shared/types.js';
import type { JarvisRepository } from './repository.js';
import type {
  AuditEntry,
  ConversationSummary,
  MemoryCategory,
  StoredConversationTurn,
  StoredFact,
} from './types.js';

const PRIVATE_KEY_PATTERN = /(password|passcode|pin|otp|secret|token|api[_\s]?key|ssn|cvv|card[_\s]?number)/i;

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 2)
  );
}

export class MemoryService {
  public readonly repo: JarvisRepository;

  constructor(repo: JarvisRepository) {
    this.repo = repo;
  }

  public saveFact(
    key: string,
    value: string,
    category: MemoryCategory = 'fact',
    source = 'explicit'
  ): StoredFact {
    return this.repo.upsertFact(key, value, category, source);
  }

  public getFactValue(key: string): string | null {
    return this.repo.getFact(key)?.value ?? null;
  }

  public deleteFact(key: string): boolean {
    return this.repo.deleteFact(key);
  }

  public listFacts(category?: MemoryCategory): StoredFact[] {
    return this.repo.listFacts(category);
  }

  public listPreferences(): StoredFact[] {
    return this.repo.listFacts('preference');
  }

  public retrieveRelevantFacts(query: string, limit = 8): StoredFact[] {
    const all = this.repo.listFacts().filter((f) => !PRIVATE_KEY_PATTERN.test(f.key));
    if (all.length === 0) return [];

    const queryTokens = tokenize(query);
    const scored = all.map((fact) => {
      let score = 0;
      if (fact.key === 'user_name') score += 5;
      if (fact.category === 'preference') score += 2;
      const factTokens = tokenize(`${fact.key} ${fact.value}`);
      for (const tok of queryTokens) {
        if (factTokens.has(tok)) score += 3;
      }
      return { fact, score };
    });

    return scored
      .sort((a, b) => b.score - a.score || b.fact.updatedAt.localeCompare(a.fact.updatedAt))
      .slice(0, limit)
      .map((s) => s.fact);
  }

  /**
   * Serializes whole fact entries up to maxChars so JSON is never cut mid-object.
   * Excludes keys that look like credentials/secrets.
   */
  public formatFactsForPrompt(facts: StoredFact[], maxChars = 1800): string {
    const safeFacts = facts.filter((f) => !PRIVATE_KEY_PATTERN.test(f.key));
    const selected: Array<{ key: string; value: string; category: MemoryCategory }> = [];
    let currentLen = 2; // []

    for (const fact of safeFacts) {
      const entry = { key: fact.key, value: fact.value, category: fact.category };
      const encoded = JSON.stringify(entry);
      if (currentLen + encoded.length + 1 > maxChars) break;
      selected.push(entry);
      currentLen += encoded.length + 1;
    }

    if (selected.length === 0) return '';
    return JSON.stringify(selected);
  }

  public sanitizeExternalFactsJson(rawJson: string | undefined, maxChars = 1800): string {
    if (!rawJson || !rawJson.trim()) return '';
    try {
      const parsed = JSON.parse(rawJson) as unknown;
      if (!Array.isArray(parsed)) return '';
      const valid: StoredFact[] = [];
      const now = new Date().toISOString();
      for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        const obj = item as { key?: unknown; value?: unknown; category?: unknown };
        if (typeof obj.key === 'string' && typeof obj.value === 'string' && obj.key.trim()) {
          valid.push({
            key: obj.key.trim().slice(0, 100),
            value: obj.value.trim().slice(0, 500),
            category: obj.category === 'preference' ? 'preference' : 'fact',
            createdAt: now,
            updatedAt: now,
          });
        }
      }
      return this.formatFactsForPrompt(valid, maxChars);
    } catch {
      return '';
    }
  }

  public addNote(text: string): NoteItem {
    return this.repo.addNote(text);
  }

  public listNotes(): NoteItem[] {
    return this.repo.listNotes();
  }

  public deleteNote(id: number): boolean {
    return this.repo.deleteNote(id);
  }

  public addReminder(text: string, whenAt: string, isAlarm = false): ReminderItem {
    return this.repo.addReminder(text, whenAt, isAlarm);
  }

  public listReminders(): ReminderItem[] {
    return this.repo.listReminders();
  }

  public deleteReminder(id: number): boolean {
    return this.repo.deleteReminder(id);
  }

  public addTimer(label: string, durationSec: number): TimerItem {
    return this.repo.addTimer(label, durationSec);
  }

  public listTimers(): TimerItem[] {
    return this.repo.listTimers();
  }

  public cancelTimer(id: number): boolean {
    return this.repo.cancelTimer(id);
  }

  public clearActiveTimers(): number {
    return this.repo.clearActiveTimers();
  }

  public recordTurn(conversationId: string, role: 'user' | 'assistant', content: string): StoredConversationTurn {
    return this.repo.appendTurn(conversationId, role, content);
  }

  public getRecentTurns(conversationId: string, limit = 10): StoredConversationTurn[] {
    return this.repo.getRecentTurns(conversationId, limit);
  }

  public searchHistory(query: string, conversationId?: string, limit = 10): StoredConversationTurn[] {
    return this.repo.searchTurns(query, conversationId, limit);
  }

  public clearConversation(conversationId: string): number {
    return this.repo.clearConversation(conversationId);
  }

  public saveSummary(conversationId: string, summary: string, turnCount: number): ConversationSummary {
    return this.repo.saveSummary(conversationId, summary, turnCount);
  }

  public getSummary(conversationId: string): ConversationSummary | null {
    return this.repo.getSummary(conversationId);
  }

  public logUnknown(message: string, confidence: number): UnknownMessageItem {
    return this.repo.logUnknown(message, confidence);
  }

  public listUnknown(): UnknownMessageItem[] {
    return this.repo.listUnknown();
  }

  public clearUnknown(): void {
    this.repo.clearUnknown();
  }

  public recordAudit(entry: Omit<AuditEntry, 'id' | 'createdAt'>): AuditEntry {
    return this.repo.appendAudit(entry);
  }

  public listAudit(limit = 50): AuditEntry[] {
    return this.repo.listAudit(limit);
  }

  public clearAll(): void {
    this.repo.clearAll();
  }
}
