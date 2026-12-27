import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ConfirmationManager } from '../server/agent/confirmations.js';
import { AgentOrchestrator } from '../server/agent/orchestrator.js';
import { AgentPlanner } from '../server/agent/planner.js';
import { DeviceRegistry } from '../server/devices/registry.js';
import { JsonFileRepository } from '../server/memory/jsonFileStore.js';
import { MemoryService } from '../server/memory/memoryService.js';
import { ProviderManager } from '../server/providers/providerManager.js';
import { createDefaultToolRegistry } from '../server/tools/builtinTools.js';
import { ToolRegistry } from '../server/tools/registry.js';
import { TfIdfIntentClassifier } from '../src/shared/classifier.js';

function createHarness() {
  const repo = new JsonFileRepository({ filePath: null });
  const memory = new MemoryService(repo);
  const devices = new DeviceRegistry(repo);
  const tools = createDefaultToolRegistry({
    weatherFetchImpl: vi.fn().mockImplementation(async (url: string) => {
      if (String(url).includes('geocoding')) {
        return new Response(JSON.stringify({ results: [{ latitude: 13.08, longitude: 80.27, name: 'Chennai' }] }), {
          status: 200,
        });
      }
      return new Response(
        JSON.stringify({
          current: { temperature_2m: 31 },
          daily: { temperature_2m_max: [34], temperature_2m_min: [26] },
        }),
        { status: 200 }
      );
    }) as typeof fetch,
  });
  const providers = new ProviderManager({ enabled: false, order: [], providers: [] });
  const classifier = new TfIdfIntentClassifier(0.6);
  const confirmations = new ConfirmationManager(60_000);
  const planner = new AgentPlanner({
    classifier,
    tools,
    memory,
    providers,
    defaultCity: 'Chennai',
    defaultThreshold: 0.6,
  });
  const orchestrator = new AgentOrchestrator({
    planner,
    tools,
    memory,
    devices,
    confirmations,
    defaultCity: 'Chennai',
  });

  return { memory, devices, tools, confirmations, orchestrator };
}

describe('Tool Registry, Permissions, Multi-Step Agent & Confirmations', () => {
  it('blocks unregistered tools and validates Zod schemas', async () => {
    const { tools, memory, devices } = createHarness();
    const ctx = {
      principalId: 'p1',
      conversationId: 'c1',
      defaultCity: 'Chennai',
      memory,
      devices,
    };

    const unknown = await tools.execute('exec_shell', { cmd: 'rm -rf /' }, ctx);
    expect(unknown.ok).toBe(false);
    expect(unknown.error).toBe('UNKNOWN_TOOL');

    const badArgs = await tools.execute('create_timer', { seconds: -5 }, ctx);
    expect(badArgs.ok).toBe(false);
    expect(badArgs.error).toBe('VALIDATION_ERROR');
  });

  it('enforces tool timeouts safely', async () => {
    const registry = new ToolRegistry();
    registry.register({
      name: 'slow_tool',
      description: 'hangs',
      target: 'server',
      permissionLevel: 'read',
      requiresConfirmation: false,
      timeoutMs: 30,
      inputSchema: z.object({}),
      jsonSchema: { type: 'object', properties: {} },
      execute: async () => {
        await new Promise((r) => setTimeout(r, 200));
        return { ok: true, status: 'executed', summary: 'done' };
      },
    });

    const { memory, devices } = createHarness();
    const res = await registry.execute('slow_tool', {}, {
      principalId: 'p1',
      conversationId: 'c1',
      defaultCity: 'Chennai',
      memory,
      devices,
    });
    expect(res.ok).toBe(false);
    expect(res.error).toBe('TIMEOUT');
    expect(res.retryable).toBe(true);
  });

  it('personalizes greeting using saved user_name', async () => {
    const { orchestrator, memory } = createHarness();
    memory.saveFact('user_name', 'Santhosh');

    const task = await orchestrator.runTask({
      principalId: 'p1',
      conversationId: 'c1',
      message: 'vanakkam jarvis',
    });

    expect(task.status).toBe('completed');
    expect(task.reply).toContain('Santhosh');
  });

  it('plans multi-step WhatsApp workflow and pauses at confirmation gate', async () => {
    const { orchestrator, devices } = createHarness();

    devices.register('p1', {
      deviceId: 'nothing-phone-2',
      deviceName: 'Nothing Phone (2)',
      platform: 'android',
      osVersion: 'Android 15',
      appVersion: '0.1.0',
      capabilities: ['android.intents.launch_app', 'android.accessibility.whatsapp_send'],
      permissions: {
        'android.permission.BIND_ACCESSIBILITY_SERVICE': 'granted',
        'android.permission.READ_CONTACTS': 'denied', // Explicitly NOT granted!
      },
    });

    const task = await orchestrator.runTask({
      principalId: 'p1',
      conversationId: 'c1',
      deviceId: 'nothing-phone-2',
      message: 'open WhatsApp and text Amma saying good morning',
    });

    expect(task.steps).toHaveLength(2);
    expect(task.steps[0].toolName).toBe('open_app');
    expect(task.steps[0].status).toBe('awaiting_device');
    expect(task.steps[0].result?.requiresDeviceAction?.deviceReady).toBe(true);

    // Report Android completion of step 1
    const reported = orchestrator.recordDeviceToolResult({
      taskId: task.id,
      stepId: task.steps[0].id,
      deviceId: 'nothing-phone-2',
      principalId: 'p1',
      success: true,
      verified: true,
      verificationDetail: 'WhatsApp foreground confirmed',
    });
    expect(reported.ok).toBe(true);
  });

  it('requires confirmation for SMS and supports cancellation', async () => {
    const { orchestrator } = createHarness();
    const task = await orchestrator.runTask({
      principalId: 'p1',
      conversationId: 'c1',
      message: 'send sms to Amma saying I reached home',
    });

    expect(task.status).toBe('awaiting_confirmation');
    expect(task.steps[0].confirmationId).toBeDefined();

    const cfmId = task.steps[0].confirmationId!;
    const rejected = await orchestrator.handleConfirmationDecision(cfmId, 'p1', false, 'Changed mind');
    expect(rejected.ok).toBe(true);
    if (rejected.ok) {
      expect(rejected.task.status).toBe('cancelled');
    }

    // Replaying the same confirmation must fail with 409
    const replay = await orchestrator.handleConfirmationDecision(cfmId, 'p1', true);
    expect(replay.ok).toBe(false);
    if (!replay.ok) {
      expect(replay.statusCode).toBe(409);
    }
  });

  it('enforces confirmation expiry and principal isolation', () => {
    const mgr = new ConfirmationManager(1); // 1ms TTL
    const rec = mgr.create({
      taskId: 't1',
      stepId: 's1',
      principalId: 'owner',
      toolName: 'send_sms',
      args: { contact: 'Amma', message: 'hi' },
      prompt: 'confirm?',
    });

    const wrongUser = mgr.resolve(rec.id, 'other-user', true);
    expect(wrongUser.ok).toBe(false);
    if (!wrongUser.ok) expect(wrongUser.code).toBe('FORBIDDEN');

    return new Promise<void>((resolve) => {
      setTimeout(() => {
        const expired = mgr.resolve(rec.id, 'owner', true);
        expect(expired.ok).toBe(false);
        if (!expired.ok) expect(expired.code).toBe('EXPIRED');
        resolve();
      }, 10);
    });
  });

  it('never assumes Android permissions are granted when device is absent', async () => {
    const { tools, memory, devices } = createHarness();
    const res = await tools.execute(
      'send_sms',
      { contact: 'Amma', message: 'Hello' },
      { principalId: 'p1', conversationId: 'c1', defaultCity: 'Chennai', memory, devices }
    );

    expect(res.status).toBe('awaiting_device');
    expect(res.requiresDeviceAction?.deviceReady).toBe(false);
    expect(res.requiresDeviceAction?.missingPermissions).toContain('android.permission.SEND_SMS');
  });

  it('executes daily_briefing, safe calculate_math, lookup_device_capabilities, and lookup_contact', async () => {
    const { tools, memory, devices, orchestrator } = createHarness();
    const ctx = { principalId: 'p1', conversationId: 'c1', defaultCity: 'Chennai', memory, devices };

    const briefing = await tools.execute('daily_briefing', { city: 'Chennai' }, ctx);
    expect(briefing.ok).toBe(true);
    expect(briefing.summary).toContain('Chennai: 31°C');

    const mathOk = await tools.execute('calculate_math', { expression: '(15 + 5) * 3' }, ctx);
    expect(mathOk.ok).toBe(true);
    expect(mathOk.summary).toContain('60');

    const mathBad = await tools.execute('calculate_math', { expression: 'process.exit(1)' }, ctx);
    expect(mathBad.ok).toBe(false);
    expect(mathBad.error).toBe('VALIDATION_ERROR');

    const caps = await tools.execute('lookup_device_capabilities', {}, ctx);
    expect(caps.ok).toBe(true);

    const contact = await tools.execute('lookup_contact', { query: 'Amma' }, ctx);
    expect(contact.status).toBe('awaiting_device');
    expect(contact.requiresDeviceAction?.missingPermissions).toContain('android.permission.READ_CONTACTS');

    // Enforce deviceId binding when reporting tool results
    devices.register('p1', {
      deviceId: 'phone-1',
      deviceName: 'Nothing Phone (2)',
      platform: 'android',
      osVersion: 'Android 15',
      appVersion: '0.1.0',
      capabilities: ['android.intents.launch_app'],
      permissions: {},
    });
    const task = await orchestrator.runTask({
      principalId: 'p1',
      conversationId: 'c1',
      deviceId: 'phone-1',
      message: 'open WhatsApp and text Amma saying hello',
    });
    const spoofed = orchestrator.recordDeviceToolResult({
      taskId: task.id,
      stepId: task.steps[0].id,
      deviceId: 'phone-other',
      principalId: 'p1',
      success: true,
    });
    expect(spoofed.ok).toBe(false);
    if (!spoofed.ok) expect(spoofed.statusCode).toBe(403);
  });
});
