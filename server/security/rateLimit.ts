import type { NextFunction, Request, Response } from 'express';

interface WindowEntry {
  timestamps: number[];
}

export class SlidingWindowLimiter {
  private readonly buckets = new Map<string, WindowEntry>();
  private readonly windowMs: number;
  private readonly maxRequests: number;

  constructor(maxRequests: number, windowMs: number) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  public check(key: string, now = Date.now()): { allowed: boolean; remaining: number; retryAfterSec: number } {
    const cutoff = now - this.windowMs;
    const entry = this.buckets.get(key) || { timestamps: [] };
    entry.timestamps = entry.timestamps.filter((t) => t > cutoff);

    if (entry.timestamps.length >= this.maxRequests) {
      const oldest = entry.timestamps[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      this.buckets.set(key, entry);
      return { allowed: false, remaining: 0, retryAfterSec };
    }

    entry.timestamps.push(now);
    this.buckets.set(key, entry);

    // Opportunistic cleanup so the map stays bounded
    if (this.buckets.size > 5_000) {
      for (const [k, v] of this.buckets.entries()) {
        if (v.timestamps.every((t) => t <= cutoff)) {
          this.buckets.delete(k);
        }
      }
    }

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - entry.timestamps.length),
      retryAfterSec: 0,
    };
  }

  public reset(): void {
    this.buckets.clear();
  }
}

export class DailyQuotaTracker {
  private readonly counts = new Map<string, { day: string; count: number }>();
  private readonly maxPerDay: number;

  constructor(maxPerDay: number) {
    this.maxPerDay = maxPerDay;
  }

  public consume(key: string, now = new Date()): { allowed: boolean; used: number; limit: number } {
    const day = now.toISOString().slice(0, 10);
    const current = this.counts.get(key);
    const count = current && current.day === day ? current.count : 0;

    if (count >= this.maxPerDay) {
      return { allowed: false, used: count, limit: this.maxPerDay };
    }

    const next = count + 1;
    this.counts.set(key, { day, count: next });
    return { allowed: true, used: next, limit: this.maxPerDay };
  }

  public getUsed(key: string, now = new Date()): number {
    const day = now.toISOString().slice(0, 10);
    const current = this.counts.get(key);
    return current && current.day === day ? current.count : 0;
  }

  public reset(): void {
    this.counts.clear();
  }
}

function getClientKey(req: Request): string {
  if (req.principal?.id) return req.principal.id;
  return `ip:${req.ip || req.socket.remoteAddress || 'unknown'}`;
}

export function createRateLimitMiddleware(limiter: SlidingWindowLimiter, bucketName = 'api') {
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = `${bucketName}:${getClientKey(req)}`;
    const result = limiter.check(key);
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      res.status(429).json({
        error: `Too many requests. Please wait ${result.retryAfterSec}s and try again.`,
        code: 'RATE_LIMITED',
        retryAfterSec: result.retryAfterSec,
        requestId: req.requestId,
      });
      return;
    }
    next();
  };
}
