import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { JsonFileRepository } from '../server/memory/jsonFileStore.js';
import { ApiUsageMonitor } from '../server/observability/usageMonitor.js';

describe('ApiUsageMonitor & Limit Alerts', () => {
  it('triggers threshold alerts at 70%, 85%, and 95% without duplicates', () => {
    let day = '2026-12-27';
    const monitor = new ApiUsageMonitor(10, () => day);

    for (let i = 0; i < 7; i++) monitor.recordSuccess({ provider: 'groq', inputTokens: 10, outputTokens: 5 });
    expect(monitor.getReport().alerts.filter((a) => a.thresholdPercent === 70)).toHaveLength(1);

    // Repeating at 70-80% must not duplicate the 70% alert
    monitor.recordSuccess({ provider: 'groq' });
    expect(monitor.getReport().alerts.filter((a) => a.thresholdPercent === 70)).toHaveLength(1);

    monitor.recordSuccess({ provider: 'groq' }); // 90% -> triggers 85%
    monitor.recordSuccess({ provider: 'groq' }); // 100% -> triggers 95%
    expect(monitor.getReport().alerts.filter((a) => a.thresholdPercent === 85)).toHaveLength(1);
    expect(monitor.getReport().alerts.filter((a) => a.thresholdPercent === 95)).toHaveLength(1);

    // Next UTC day resets counters & dedup keys cleanly
    day = '2026-12-28';
    const afterReset = monitor.getReport();
    expect(afterReset.periodUtc).toBe('2026-12-28');
    expect(afterReset.totalRequests).toBe(0);
    expect(afterReset.providers).toHaveLength(0);
  });

  it('tracks rate-limit, unavailable, and fallback alerts honestly and distinguishes usage source', () => {
    const monitor = new ApiUsageMonitor(100);
    monitor.recordFailure({ provider: 'groq', code: 'RATE_LIMITED', isRateLimit: true });
    monitor.recordFallback('groq', 'gemini');
    monitor.recordSuccess({ provider: 'gemini', inputTokens: 20, outputTokens: 15 });

    const report = monitor.getReport();
    expect(report.alerts.some((a) => a.kind === 'rate_limited')).toBe(true);
    expect(report.alerts.some((a) => a.kind === 'provider_fallback')).toBe(true);
    expect(report.providers.find((p) => p.provider === 'gemini')?.usageSource).toBe('local_tracked');
    expect(report.providers.find((p) => p.provider === 'gemini')?.providerReportedRemainingRequests).toBeNull();
  });

  it('exposes authenticated usage endpoints and alert acknowledgement', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      SHARED_TOKEN: 'admin-usage-tok',
      DAILY_LLM_CAP: '2',
    });
    const { app, usageMonitor } = createApp({ config, repository: new JsonFileRepository({ filePath: null }) });
    usageMonitor.recordSuccess({ provider: 'groq', inputTokens: 12, outputTokens: 8 });
    usageMonitor.recordSuccess({ provider: 'groq', inputTokens: 12, outputTokens: 8 });

    const unauth = await request(app).get('/api/observability/usage');
    expect(unauth.status).toBe(401);

    const auth = { Authorization: 'Bearer admin-usage-tok' };
    const usageRes = await request(app).get('/api/observability/usage').set(auth);
    expect(usageRes.status).toBe(200);
    expect(usageRes.body.usage.alerts.length).toBeGreaterThanOrEqual(1);

    const alertId = usageRes.body.usage.alerts[0].id;
    const ackRes = await request(app).post(`/api/observability/usage/alerts/${alertId}/ack`).set(auth);
    expect(ackRes.status).toBe(200);
    expect(ackRes.body.acknowledged).toBe(true);

    const prefRes = await request(app)
      .post('/api/observability/usage/preferences')
      .set(auth)
      .send({ thresholds: [50, 80, 95], notifyOnFallback: false });
    expect(prefRes.status).toBe(200);
    expect(prefRes.body.preferences.thresholds).toEqual([50, 80, 95]);
    expect(prefRes.body.preferences.notifyOnFallback).toBe(false);
  });
});
