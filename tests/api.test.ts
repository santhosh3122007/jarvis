import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { JsonFileRepository } from '../server/memory/jsonFileStore.js';
import { GeminiProvider } from '../server/providers/geminiProvider.js';
import { ProviderManager } from '../server/providers/providerManager.js';

function createTestServer(overrides?: Partial<ReturnType<typeof loadConfig>> & { llmEnabled?: boolean }) {
  const base = loadConfig({
    NODE_ENV: 'test',
    SHARED_TOKEN: 'secret-web-token',
    DEVICE_TOKENS: 'nothing-phone-2:secret-android-token',
    CORS_ORIGINS: 'https://jarvis.local',
    LLM_ENABLED: overrides?.llmEnabled ? 'true' : 'false',
    RATE_LIMIT_RPM: String(overrides?.rateLimitRpm ?? 60),
    LLM_RATE_LIMIT_RPM: String(overrides?.llmRateLimitRpm ?? 10),
    DAILY_LLM_CAP: String(overrides?.dailyLlmCap ?? 50),
  });

  const config = { ...base, ...overrides };
  const repository = new JsonFileRepository({ filePath: null });
  const mockGemini = new GeminiProvider({
    apiKey: 'mock-key',
    model: 'gemini-helium',
    timeoutMs: 2000,
    maxRetries: 0,
    clientOverride: {
      interactions: {
        create: vi.fn().mockResolvedValue({ output_text: 'Mocked LLM reply' }),
      },
    },
  });
  const providerManager = new ProviderManager({
    enabled: config.llmEnabled,
    order: ['gemini'],
    providers: [mockGemini],
  });

  return createApp({ config, repository, providerManager });
}

describe('JARVIS Express API Integration', () => {
  it('exposes sanitized public health check', async () => {
    const { app } = createTestServer();
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.tokenRequired).toBe(true);
    expect(res.body.toolsCount).toBe(20);
    expect(JSON.stringify(res.body)).not.toContain('secret-web-token');
  });

  it('fails closed with 503 when no auth token is configured', async () => {
    const { app } = createTestServer({ sharedToken: '', deviceTokens: [], allowDevUnauthenticated: false });
    const res = await request(app).get('/api/memory');
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('AUTH_NOT_CONFIGURED');
  });

  it('rejects unauthenticated requests to /api/chat, /api/llm, and /api/memory*', async () => {
    const { app } = createTestServer();
    expect((await request(app).post('/api/chat').send({ message: 'hi' })).status).toBe(401);
    expect((await request(app).post('/api/llm').send({ message: 'hi' })).status).toBe(401);
    expect((await request(app).get('/api/memory')).status).toBe(401);
    expect((await request(app).post('/api/memory/facts').send({ key: 'a', value: 'b' })).status).toBe(401);
    expect((await request(app).delete('/api/memory')).status).toBe(401);
    expect((await request(app).get('/api/tools')).status).toBe(401);
  });

  it('accepts both Bearer per-device tokens and legacy x-jarvis-token', async () => {
    const { app } = createTestServer();
    const bearerRes = await request(app)
      .post('/api/chat')
      .set('Authorization', 'Bearer secret-android-token')
      .send({ message: 'what is the time' });
    expect(bearerRes.status).toBe(200);
    expect(bearerRes.body.reply).toContain('The time is');

    const legacyRes = await request(app)
      .post('/api/chat')
      .set('x-jarvis-token', 'secret-web-token')
      .send({ message: 'what is the date' });
    expect(legacyRes.status).toBe(200);
    expect(legacyRes.body.reply).toContain('Today is');
  });

  it('enforces LLM_ENABLED=false on /api/llm and returns 503', async () => {
    const { app } = createTestServer({ llmEnabled: false });
    const res = await request(app)
      .post('/api/llm')
      .set('Authorization', 'Bearer secret-web-token')
      .send({ message: 'tell me a joke' });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('LLM_DISABLED');
  });

  it('serves mocked LLM response when LLM_ENABLED=true and enforces daily quota', async () => {
    const { app } = createTestServer({ llmEnabled: true, dailyLlmCap: 1 });
    const first = await request(app)
      .post('/api/llm')
      .set('Authorization', 'Bearer secret-web-token')
      .send({ message: 'hello ai' });
    expect(first.status).toBe(200);
    expect(first.body.reply).toBe('Mocked LLM reply');
    expect(first.body.provider).toBe('gemini');

    const second = await request(app)
      .post('/api/llm')
      .set('Authorization', 'Bearer secret-web-token')
      .send({ message: 'hello again' });
    expect(second.status).toBe(429);
    expect(second.body.code).toBe('DAILY_QUOTA_EXCEEDED');
  });

  it('validates memory inputs, malformed JSON, and positive integer IDs', async () => {
    const { app } = createTestServer();
    const auth = { Authorization: 'Bearer secret-web-token' };

    const badId = await request(app).delete('/api/memory/notes/not-a-number').set(auth);
    expect(badId.status).toBe(400);

    const badKey = await request(app).post('/api/memory/facts').set(auth).send({ key: 'bad$key!', value: 'x' });
    expect(badKey.status).toBe(400);

    const badJson = await request(app)
      .post('/api/chat')
      .set({ ...auth, 'Content-Type': 'application/json' })
      .send('{"broken":');
    expect(badJson.status).toBe(400);
    expect(badJson.body.code).toBe('INVALID_JSON');

    const createdNote = await request(app).post('/api/memory/notes').set(auth).send({ text: 'Check tests' });
    expect(createdNote.status).toBe(200);
    const createdReminder = await request(app)
      .post('/api/memory/reminders')
      .set(auth)
      .send({ text: 'Drink water', whenAt: '2026-12-31T10:00:00.000Z' });
    expect(createdReminder.status).toBe(201);
    expect((await request(app).delete(`/api/memory/reminders/${createdReminder.body.id}`).set(auth)).body.deleted).toBe(
      true
    );
  });

  it('enforces idempotency on /api/agent/tasks and confirmation gate on /api/tools/execute', async () => {
    const { app } = createTestServer();
    const auth = { Authorization: 'Bearer secret-android-token' };

    const t1 = await request(app)
      .post('/api/agent/tasks')
      .set({ ...auth, 'Idempotency-Key': 'idem-key-123456' })
      .send({ message: 'take a note order charger' });
    const t2 = await request(app)
      .post('/api/agent/tasks')
      .set({ ...auth, 'Idempotency-Key': 'idem-key-123456' })
      .send({ message: 'take a note order charger' });
    expect(t1.status).toBe(201);
    expect(t2.body.task.id).toBe(t1.body.task.id);

    const smsDirect = await request(app)
      .post('/api/tools/execute')
      .set(auth)
      .send({ toolName: 'send_sms', args: { contact: 'Amma', message: 'Hi' } });
    expect(smsDirect.status).toBe(202);
    expect(smsDirect.body.status).toBe('awaiting_confirmation');

    const confirmedId = smsDirect.body.confirmation.id;
    const smsApproved = await request(app)
      .post('/api/tools/execute')
      .set(auth)
      .send({ toolName: 'send_sms', args: { contact: 'Amma', message: 'Hi' }, confirmationId: confirmedId });
    expect(smsApproved.status).toBe(200);
    expect(smsApproved.body.result.status).toBe('awaiting_device');
  });

  it('registers Android devices and blocks disallowed CORS origins', async () => {
    const { app } = createTestServer();
    const blocked = await request(app).get('/api/health').set('Origin', 'https://evil.example.com');
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('CORS_FORBIDDEN');

    const allowed = await request(app)
      .post('/api/devices/register')
      .set('Origin', 'https://jarvis.local')
      .set('Authorization', 'Bearer secret-android-token')
      .send({
        deviceId: 'nothing-phone-2',
        deviceName: 'Nothing Phone (2)',
        platform: 'android',
        osVersion: 'Android 15',
        appVersion: '0.1.0',
        capabilities: ['android.intents.launch_app'],
        permissions: { 'android.permission.CALL_PHONE': 'not_requested' },
      });
    expect(allowed.status).toBe(201);
    expect(allowed.body.device.permissions['android.permission.CALL_PHONE']).toBe('not_requested');
  });

  it('returns 429 when API rate limit is exceeded', async () => {
    const { app } = createTestServer({ rateLimitRpm: 2 });
    const auth = { Authorization: 'Bearer secret-web-token' };
    expect((await request(app).get('/api/tools').set(auth)).status).toBe(200);
    expect((await request(app).get('/api/tools').set(auth)).status).toBe(200);
    const limited = await request(app).get('/api/tools').set(auth);
    expect(limited.status).toBe(429);
    expect(limited.body.code).toBe('RATE_LIMITED');
  });

  it('prevents cross-tool confirmation reuse and cross-device permission updates', async () => {
    const { app } = createTestServer({
      deviceTokens: [
        { deviceId: 'phone-a', token: 'token-phone-a' },
        { deviceId: 'phone-b', token: 'token-phone-b' },
      ],
    });

    // Confirmation minted for send_sms to Amma
    const cfmRes = await request(app)
      .post('/api/tools/execute')
      .set('Authorization', 'Bearer token-phone-a')
      .send({ toolName: 'send_sms', args: { contact: 'Amma', message: 'Hi' } });
    expect(cfmRes.status).toBe(202);
    const cfmId = cfmRes.body.confirmation.id;

    // Attempt to reuse confirmation for a different tool
    const wrongTool = await request(app)
      .post('/api/tools/execute')
      .set('Authorization', 'Bearer token-phone-a')
      .send({ toolName: 'make_phone_call', args: { contact: 'Amma' }, confirmationId: cfmId });
    expect(wrongTool.status).toBe(403);
    expect(wrongTool.body.code).toBe('CONFIRMATION_MISMATCH');

    // Attempt to reuse confirmation with tampered arguments
    const wrongArgs = await request(app)
      .post('/api/tools/execute')
      .set('Authorization', 'Bearer token-phone-a')
      .send({ toolName: 'send_sms', args: { contact: 'Stranger', message: 'Tampered' }, confirmationId: cfmId });
    expect(wrongArgs.status).toBe(403);
    expect(wrongArgs.body.code).toBe('CONFIRMATION_MISMATCH');

    // Phone A registers itself
    await request(app)
      .post('/api/devices/register')
      .set('Authorization', 'Bearer token-phone-a')
      .send({
        deviceId: 'phone-a',
        deviceName: 'Phone A',
        platform: 'android',
        osVersion: 'Android 15',
        appVersion: '0.1.0',
        capabilities: ['android.intents.launch_app'],
        permissions: { 'android.permission.CALL_PHONE': 'denied' },
      });

    // Phone B attempts to alter Phone A permissions
    const crossDevice = await request(app)
      .patch('/api/devices/phone-a/permissions')
      .set('Authorization', 'Bearer token-phone-b')
      .send({ permissions: { 'android.permission.CALL_PHONE': 'granted' } });
    expect(crossDevice.status).toBe(403);
    expect(crossDevice.body.code).toBe('FORBIDDEN');
  });

  it('supports task cancellation, timers POST, conversation history/summary, and audit limit', async () => {
    const { app } = createTestServer();
    const auth = { Authorization: 'Bearer secret-android-token' };

    const taskRes = await request(app)
      .post('/api/agent/tasks')
      .set(auth)
      .send({ message: 'send sms to Amma saying test cancel' });
    expect(taskRes.status).toBe(201);
    const taskId = taskRes.body.task.id;

    const cancelRes = await request(app)
      .post(`/api/agent/tasks/${taskId}/cancel`)
      .set(auth)
      .send({ reason: 'Changed my mind' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.task.status).toBe('cancelled');

    const timerRes = await request(app)
      .post('/api/memory/timers')
      .set(auth)
      .send({ label: 'Tea', seconds: 120 });
    expect(timerRes.status).toBe(201);
    expect((await request(app).delete(`/api/memory/timers/${timerRes.body.id}`).set(auth)).body.deleted).toBe(true);

    const convId = 'android-session-1';
    await request(app).post('/api/chat').set(auth).send({ message: 'what is the time', conversationId: convId });
    const historyRes = await request(app).get(`/api/conversations/${convId}/history`).set(auth);
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.turns.length).toBeGreaterThanOrEqual(2);

    const summaryRes = await request(app)
      .post(`/api/conversations/${convId}/summary`)
      .set(auth)
      .send({ summary: 'User asked for current time.' });
    expect(summaryRes.status).toBe(200);

    const cleared = await request(app).delete(`/api/conversations/${convId}`).set(auth);
    expect(cleared.status).toBe(200);
    expect(cleared.body.deletedTurns).toBeGreaterThanOrEqual(2);

    const badFactKey = await request(app).delete('/api/memory/facts/bad$key!').set(auth);
    expect(badFactKey.status).toBe(400);

    const auditRes = await request(app).get('/api/audit?limit=10').set(auth);
    expect(auditRes.status).toBe(200);
    expect(Array.isArray(auditRes.body.entries)).toBe(true);
  });
});
