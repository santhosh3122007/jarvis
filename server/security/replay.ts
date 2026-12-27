export interface ReplayRecord<T = unknown> {
  key: string;
  principalId: string;
  expiresAt: number;
  response?: T;
  inFlight: boolean;
}

export class ReplayGuard {
  private readonly records = new Map<string, ReplayRecord>();
  private readonly ttlMs: number;

  constructor(ttlMs = 10 * 60 * 1000) {
    this.ttlMs = ttlMs;
  }

  private cleanup(now: number): void {
    for (const [k, rec] of this.records.entries()) {
      if (rec.expiresAt <= now) {
        this.records.delete(k);
      }
    }
  }

  public begin(principalId: string, idempotencyKey: string, now = Date.now()):
    | { status: 'new'; compositeKey: string }
    | { status: 'duplicate'; response?: unknown }
    | { status: 'in_flight' } {
    this.cleanup(now);
    const compositeKey = `${principalId}:${idempotencyKey}`;
    const existing = this.records.get(compositeKey);
    if (existing) {
      if (existing.inFlight) return { status: 'in_flight' };
      return { status: 'duplicate', response: existing.response };
    }
    this.records.set(compositeKey, {
      key: idempotencyKey,
      principalId,
      expiresAt: now + this.ttlMs,
      inFlight: true,
    });
    return { status: 'new', compositeKey };
  }

  public complete(compositeKey: string, response: unknown): void {
    const existing = this.records.get(compositeKey);
    if (!existing) return;
    existing.inFlight = false;
    existing.response = response;
  }

  public abort(compositeKey: string): void {
    this.records.delete(compositeKey);
  }

  public clear(): void {
    this.records.clear();
  }
}
