import crypto from 'node:crypto';
import type { ConfirmationRecord } from './types.js';

export interface ConfirmationPersistenceHooks {
  load: () => ConfirmationRecord[];
  save: (records: ConfirmationRecord[]) => void;
}

export class ConfirmationManager {
  private readonly records = new Map<string, ConfirmationRecord>();
  private readonly ttlMs: number;
  private readonly persistence?: ConfirmationPersistenceHooks;

  constructor(ttlMs = 5 * 60 * 1000, persistence?: ConfirmationPersistenceHooks) {
    this.ttlMs = ttlMs;
    this.persistence = persistence;
    if (persistence) {
      for (const rec of persistence.load()) {
        this.records.set(rec.id, rec);
      }
    }
  }

  private persist(): void {
    if (!this.persistence) return;
    this.persistence.save(Array.from(this.records.values()));
  }

  public create(input: {
    taskId: string;
    stepId: string;
    principalId: string;
    toolName: string;
    args: Record<string, unknown>;
    prompt: string;
  }): ConfirmationRecord {
    const now = Date.now();
    const record: ConfirmationRecord = {
      id: `cfm_${crypto.randomUUID()}`,
      taskId: input.taskId,
      stepId: input.stepId,
      principalId: input.principalId,
      toolName: input.toolName,
      args: input.args,
      prompt: input.prompt,
      status: 'pending',
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + this.ttlMs).toISOString(),
    };
    this.records.set(record.id, record);
    this.persist();
    return record;
  }

  public get(id: string): ConfirmationRecord | null {
    const rec = this.records.get(id);
    if (!rec) return null;
    if (rec.status === 'pending' && Date.now() > new Date(rec.expiresAt).getTime()) {
      rec.status = 'expired';
      this.persist();
    }
    return rec;
  }

  public listPending(principalId?: string): ConfirmationRecord[] {
    const now = Date.now();
    const out: ConfirmationRecord[] = [];
    let expiredAny = false;
    for (const rec of this.records.values()) {
      if (rec.status === 'pending' && now > new Date(rec.expiresAt).getTime()) {
        rec.status = 'expired';
        expiredAny = true;
      }
      if (rec.status === 'pending' && (!principalId || rec.principalId === principalId)) {
        out.push(rec);
      }
    }
    if (expiredAny) this.persist();
    return out;
  }

  /**
   * Single-use, principal-bound, expiry-checked confirmation resolution.
   */
  public resolve(
    id: string,
    principalId: string,
    approved: boolean,
    reason?: string
  ):
    | { ok: true; record: ConfirmationRecord }
    | { ok: false; code: 'NOT_FOUND' | 'FORBIDDEN' | 'EXPIRED' | 'ALREADY_RESOLVED'; message: string } {
    const rec = this.get(id);
    if (!rec) {
      return { ok: false, code: 'NOT_FOUND', message: 'Confirmation request not found.' };
    }
    if (rec.principalId !== principalId) {
      return { ok: false, code: 'FORBIDDEN', message: 'Confirmation does not belong to this caller.' };
    }
    if (rec.status === 'expired') {
      return { ok: false, code: 'EXPIRED', message: 'Confirmation request has expired.' };
    }
    if (rec.status !== 'pending') {
      return { ok: false, code: 'ALREADY_RESOLVED', message: `Confirmation was already ${rec.status}.` };
    }

    rec.status = approved ? 'approved' : 'rejected';
    rec.resolvedAt = new Date().toISOString();
    rec.reason = reason;
    this.persist();
    return { ok: true, record: rec };
  }

  public cancelForTask(taskId: string, reason = 'Task cancelled'): number {
    let count = 0;
    const now = new Date().toISOString();
    for (const rec of this.records.values()) {
      if (rec.taskId === taskId && rec.status === 'pending') {
        rec.status = 'rejected';
        rec.resolvedAt = now;
        rec.reason = reason;
        count++;
      }
    }
    if (count > 0) this.persist();
    return count;
  }

  public clear(): void {
    this.records.clear();
    this.persist();
  }
}
