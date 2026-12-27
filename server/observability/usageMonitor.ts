import crypto from 'node:crypto';

export type UsageSource = 'local_tracked' | 'provider_header_confirmed';

export type UsageAlertKind =
  | 'quota_threshold'
  | 'rate_limited'
  | 'provider_unavailable'
  | 'provider_fallback';

export interface UsageAlert {
  id: string;
  period: string;
  provider: string;
  kind: UsageAlertKind;
  thresholdPercent?: number;
  message: string;
  source: UsageSource;
  createdAt: string;
  acknowledged: boolean;
}

export interface UsageAlertPreferences {
  enabled: boolean;
  thresholds: number[]; // e.g. [70, 85, 95]
  notifyOnRateLimit: boolean;
  notifyOnFallback: boolean;
  notifyOnUnavailable: boolean;
}

export interface ProviderQuotaSnapshot {
  provider: string;
  requests: number;
  failures: number;
  rateLimitHits: number;
  inputTokens: number;
  outputTokens: number;
  dailyRequestLimit: number | null;
  percentOfLocalLimit: number | null;
  usageSource: UsageSource;
  providerReportedRemainingRequests: number | null;
  providerReportedResetAt: string | null;
}

export interface UsageMonitorReport {
  periodUtc: string;
  dailyCapConfigured: number;
  totalRequests: number;
  totalFallbacks: number;
  providers: ProviderQuotaSnapshot[];
  preferences: UsageAlertPreferences;
  alerts: UsageAlert[];
  note: string;
}

interface ProviderBucket {
  requests: number;
  failures: number;
  rateLimitHits: number;
  inputTokens: number;
  outputTokens: number;
  providerRemaining: number | null;
  providerResetAt: string | null;
}

function currentUtcDate(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Tracks API usage, rate-limit hits, fallbacks, and configurable threshold alerts.
 * - Never invents remaining quota when a provider does not return quota headers.
 * - Clearly distinguishes local_tracked counts from provider_header_confirmed values.
 * - Suppresses duplicate alerts within the same UTC day period.
 * - Never stores or emits API keys, tokens, or prompt/response content.
 */
export class ApiUsageMonitor {
  private periodUtc: string;
  private dailyCap: number;
  private totalRequests = 0;
  private totalFallbacks = 0;
  private buckets = new Map<string, ProviderBucket>();
  private alerts: UsageAlert[] = [];
  private emittedKeys = new Set<string>();
  private preferences: UsageAlertPreferences = {
    enabled: true,
    thresholds: [70, 85, 95],
    notifyOnRateLimit: true,
    notifyOnFallback: true,
    notifyOnUnavailable: true,
  };

  constructor(dailyCap = 100, clockFn: () => string = currentUtcDate) {
    this.dailyCap = Math.max(1, dailyCap);
    this.clockFn = clockFn;
    this.periodUtc = this.clockFn();
  }

  private readonly clockFn: () => string;

  private ensureCurrentPeriod(): void {
    const today = this.clockFn();
    if (today !== this.periodUtc) {
      this.periodUtc = today;
      this.totalRequests = 0;
      this.totalFallbacks = 0;
      this.buckets.clear();
      this.emittedKeys.clear();
    }
  }

  private bucketFor(provider: string): ProviderBucket {
    let b = this.buckets.get(provider);
    if (!b) {
      b = {
        requests: 0,
        failures: 0,
        rateLimitHits: 0,
        inputTokens: 0,
        outputTokens: 0,
        providerRemaining: null,
        providerResetAt: null,
      };
      this.buckets.set(provider, b);
    }
    return b;
  }

  private pushAlert(
    dedupKey: string,
    input: Omit<UsageAlert, 'id' | 'period' | 'createdAt' | 'acknowledged'>
  ): UsageAlert | null {
    if (!this.preferences.enabled) return null;
    const fullKey = `${this.periodUtc}:${dedupKey}`;
    if (this.emittedKeys.has(fullKey)) return null;
    this.emittedKeys.add(fullKey);

    const alert: UsageAlert = {
      id: `ualert_${crypto.randomUUID().slice(0, 12)}`,
      period: this.periodUtc,
      createdAt: new Date().toISOString(),
      acknowledged: false,
      ...input,
    };
    this.alerts.unshift(alert);
    if (this.alerts.length > 100) this.alerts.length = 100;
    return alert;
  }

  public updatePreferences(patch: Partial<UsageAlertPreferences>): UsageAlertPreferences {
    const nextThresholds = Array.isArray(patch.thresholds)
      ? Array.from(
          new Set(
            patch.thresholds
              .map((n) => Math.round(Number(n)))
              .filter((n) => Number.isFinite(n) && n >= 1 && n <= 100)
          )
        ).sort((a, b) => a - b)
      : this.preferences.thresholds;

    this.preferences = {
      enabled: patch.enabled ?? this.preferences.enabled,
      thresholds: nextThresholds.length > 0 ? nextThresholds : [70, 85, 95],
      notifyOnRateLimit: patch.notifyOnRateLimit ?? this.preferences.notifyOnRateLimit,
      notifyOnFallback: patch.notifyOnFallback ?? this.preferences.notifyOnFallback,
      notifyOnUnavailable: patch.notifyOnUnavailable ?? this.preferences.notifyOnUnavailable,
    };
    return this.getPreferences();
  }

  public getPreferences(): UsageAlertPreferences {
    return {
      ...this.preferences,
      thresholds: [...this.preferences.thresholds],
    };
  }

  public recordSuccess(input: {
    provider: string;
    inputTokens?: number;
    outputTokens?: number;
    remainingRequests?: number | null;
    resetAt?: string | null;
  }): void {
    this.ensureCurrentPeriod();
    this.totalRequests++;
    const b = this.bucketFor(input.provider);
    b.requests++;
    b.inputTokens += Math.max(0, input.inputTokens ?? 0);
    b.outputTokens += Math.max(0, input.outputTokens ?? 0);
    if (typeof input.remainingRequests === 'number' && Number.isFinite(input.remainingRequests)) {
      b.providerRemaining = input.remainingRequests;
    }
    if (input.resetAt) {
      b.providerResetAt = input.resetAt;
    }

    this.evaluateThresholds(input.provider, b);
  }

  public recordFailure(input: {
    provider: string;
    code: string;
    isRateLimit: boolean;
  }): void {
    this.ensureCurrentPeriod();
    this.totalRequests++;
    const b = this.bucketFor(input.provider);
    b.requests++;
    b.failures++;
    if (input.isRateLimit) {
      b.rateLimitHits++;
      if (this.preferences.notifyOnRateLimit) {
        this.pushAlert(`rate:${input.provider}`, {
          provider: input.provider,
          kind: 'rate_limited',
          message: `Provider "${input.provider}" returned a rate-limit response (429).`,
          source: 'provider_header_confirmed',
        });
      }
    } else if (this.preferences.notifyOnUnavailable) {
      this.pushAlert(`unavail:${input.provider}:${input.code}`, {
        provider: input.provider,
        kind: 'provider_unavailable',
        message: `Provider "${input.provider}" became unavailable (${input.code}).`,
        source: 'local_tracked',
      });
    }
    this.evaluateThresholds(input.provider, b);
  }

  public recordFallback(fromProvider: string, toProvider: string): void {
    this.ensureCurrentPeriod();
    this.totalFallbacks++;
    if (this.preferences.notifyOnFallback) {
      this.pushAlert(`fallback:${fromProvider}->${toProvider}`, {
        provider: toProvider,
        kind: 'provider_fallback',
        message: `Fell back from "${fromProvider}" to "${toProvider}".`,
        source: 'local_tracked',
      });
    }
  }

  private evaluateThresholds(provider: string, bucket: ProviderBucket): void {
    if (this.dailyCap <= 0) return;
    const pct = Math.round((bucket.requests / this.dailyCap) * 100);
    for (const threshold of this.preferences.thresholds) {
      if (pct >= threshold) {
        this.pushAlert(`quota:${provider}:${threshold}`, {
          provider,
          kind: 'quota_threshold',
          thresholdPercent: threshold,
          message: `Provider "${provider}" reached ${pct}% of the configured daily cap (${bucket.requests}/${this.dailyCap}, locally tracked).`,
          source: 'local_tracked',
        });
      }
    }
  }

  public acknowledgeAlert(alertId: string): boolean {
    const found = this.alerts.find((a) => a.id === alertId);
    if (!found) return false;
    found.acknowledged = true;
    return true;
  }

  public getReport(): UsageMonitorReport {
    this.ensureCurrentPeriod();
    const providers: ProviderQuotaSnapshot[] = Array.from(this.buckets.entries()).map(
      ([provider, b]) => {
        const hasHeader = b.providerRemaining !== null;
        return {
          provider,
          requests: b.requests,
          failures: b.failures,
          rateLimitHits: b.rateLimitHits,
          inputTokens: b.inputTokens,
          outputTokens: b.outputTokens,
          dailyRequestLimit: this.dailyCap,
          percentOfLocalLimit: Number(((b.requests / this.dailyCap) * 100).toFixed(1)),
          usageSource: hasHeader ? 'provider_header_confirmed' : 'local_tracked',
          providerReportedRemainingRequests: b.providerRemaining,
          providerReportedResetAt: b.providerResetAt,
        };
      }
    );
    return {
      periodUtc: this.periodUtc,
      dailyCapConfigured: this.dailyCap,
      totalRequests: this.totalRequests,
      totalFallbacks: this.totalFallbacks,
      providers,
      preferences: this.getPreferences(),
      alerts: [...this.alerts],
      note: 'Percentages reflect local tracked counts against DAILY_LLM_CAP unless provider quota headers are explicitly reported.',
    };
  }
}
