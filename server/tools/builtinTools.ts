import { z } from 'zod';
import { evaluateSimpleExpression, formatCurrentDate, formatCurrentTime } from '../../src/shared/rules.js';
import { formatDuration } from '../../src/shared/classifier.js';
import { fetchWeatherBriefData } from '../../src/shared/weather.js';
import { ToolRegistry } from './registry.js';
import type { ToolExecutionContext, ToolResult } from './types.js';

function createAndroidContractResult(
  toolName: string,
  capability: string,
  requiredPermissions: string[],
  args: Record<string, unknown>,
  description: string,
  ctx: ToolExecutionContext
): ToolResult {
  const check = ctx.devices.checkCapabilities(ctx.deviceId, capability, requiredPermissions);
  const deviceReady = check.deviceRegistered && check.hasCapability && check.missingPermissions.length === 0;
  const statusDetail = deviceReady
    ? `${description} Ready to dispatch to connected Android device.`
    : `${description} Requires native Android execution (${check.reason}).`;

  return {
    ok: true,
    status: 'awaiting_device',
    summary: statusDetail,
    data: {
      contractOnly: true,
      deviceReady,
      missingPermissions: check.missingPermissions,
    },
    verification: {
      verified: false,
      detail: 'Awaiting execution result from native Android client.',
    },
    requiresDeviceAction: {
      toolName,
      capability,
      requiredPermissions,
      args,
      deviceReady,
      missingPermissions: check.missingPermissions,
      reason: check.reason,
    },
  };
}

export function createDefaultToolRegistry(options?: { weatherFetchImpl?: typeof fetch }): ToolRegistry {
  const registry = new ToolRegistry();

  // 1. Get current date and time
  registry.register({
    name: 'get_datetime',
    description: 'Returns the current server date and time.',
    target: 'server',
    permissionLevel: 'read',
    requiresConfirmation: false,
    timeoutMs: 2000,
    inputSchema: z.object({
      part: z.enum(['both', 'time', 'date']).default('both'),
    }),
    jsonSchema: {
      type: 'object',
      properties: { part: { type: 'string', enum: ['both', 'time', 'date'] } },
    },
    execute: async (args) => {
      const time = formatCurrentTime();
      const date = formatCurrentDate();
      const summary = args.part === 'time' ? time : args.part === 'date' ? date : `${time}. ${date}`;
      return {
        ok: true,
        status: 'executed',
        summary,
        data: { iso: new Date().toISOString(), time, date },
      };
    },
  });

  // 2. Weather lookup
  registry.register({
    name: 'weather_lookup',
    description: 'Fetches current temperature and daily high/low forecast from Open-Meteo.',
    target: 'server',
    permissionLevel: 'external_read',
    requiresConfirmation: false,
    timeoutMs: 8000,
    inputSchema: z.object({
      city: z.string().trim().min(1).max(80).optional(),
    }),
    jsonSchema: {
      type: 'object',
      properties: { city: { type: 'string', description: 'City name to look up.' } },
    },
    execute: async (args, ctx) => {
      const city = args.city || ctx.defaultCity;
      const weather = await fetchWeatherBriefData(city, {
        timeoutMs: 6000,
        fetchImpl: options?.weatherFetchImpl,
      });
      if (!weather.ok) {
        return {
          ok: false,
          status: 'failed',
          summary: weather.summary,
          error: 'WEATHER_UNAVAILABLE',
          retryable: true,
        };
      }
      return {
        ok: true,
        status: 'executed',
        summary: weather.summary,
        data: { ...weather },
      };
    },
  });

  // 3. Save memory
  registry.register({
    name: 'save_memory',
    description: 'Explicitly saves a fact or user preference into persistent memory.',
    target: 'server',
    permissionLevel: 'write_local',
    requiresConfirmation: false,
    timeoutMs: 3000,
    inputSchema: z.object({
      key: z
        .string()
        .trim()
        .min(1)
        .max(100)
        .regex(/^[a-zA-Z0-9_.\- ]+$/),
      value: z.string().trim().min(1).max(1000),
      category: z.enum(['fact', 'preference']).default('fact'),
    }),
    jsonSchema: {
      type: 'object',
      properties: {
        key: { type: 'string' },
        value: { type: 'string' },
        category: { type: 'string', enum: ['fact', 'preference'] },
      },
      required: ['key', 'value'],
    },
    execute: async (args, ctx) => {
      const saved = ctx.memory.saveFact(args.key, args.value, args.category, 'tool');
      return {
        ok: true,
        status: 'executed',
        summary: `Saved ${saved.category} "${saved.key}" as "${saved.value}".`,
        data: { fact: saved },
      };
    },
    verify: async (args, _result, ctx) => {
      const found = ctx.memory.getFactValue(args.key);
      return found === args.value
        ? { verified: true, detail: `Verified "${args.key}" persisted in memory.` }
        : { verified: false, detail: `Stored value mismatch for "${args.key}".` };
    },
  });

  // 4. Retrieve memory
  registry.register({
    name: 'retrieve_memory',
    description: 'Retrieves saved facts or preferences by key or relevance query.',
    target: 'server',
    permissionLevel: 'read',
    requiresConfirmation: false,
    timeoutMs: 3000,
    inputSchema: z.object({
      key: z.string().trim().max(100).optional(),
      query: z.string().trim().max(200).optional(),
      limit: z.number().int().min(1).max(20).default(8),
    }),
    jsonSchema: {
      type: 'object',
      properties: {
        key: { type: 'string' },
        query: { type: 'string' },
        limit: { type: 'integer' },
      },
    },
    execute: async (args, ctx) => {
      if (args.key) {
        const value = ctx.memory.getFactValue(args.key);
        return {
          ok: true,
          status: 'executed',
          summary: value ? `${args.key}: ${value}` : `No saved memory found for "${args.key}".`,
          data: { key: args.key, value },
        };
      }
      const facts = ctx.memory.retrieveRelevantFacts(args.query || '', args.limit);
      return {
        ok: true,
        status: 'executed',
        summary:
          facts.length > 0
            ? `Found ${facts.length} memory item(s).`
            : 'No matching memories found.',
        data: { facts },
      };
    },
  });

  // 5. Search conversation history
  registry.register({
    name: 'search_conversation_history',
    description: 'Searches recent stored conversation turns matching a query.',
    target: 'server',
    permissionLevel: 'read',
    requiresConfirmation: false,
    timeoutMs: 3000,
    inputSchema: z.object({
      query: z.string().trim().max(200).default(''),
      limit: z.number().int().min(1).max(20).default(8),
    }),
    jsonSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        limit: { type: 'integer' },
      },
    },
    execute: async (args, ctx) => {
      const turns = ctx.memory.searchHistory(args.query, ctx.conversationId, args.limit);
      return {
        ok: true,
        status: 'executed',
        summary:
          turns.length > 0
            ? `Found ${turns.length} matching conversation message(s).`
            : 'No matching conversation history found.',
        data: { turns },
      };
    },
  });

  // 6. Create reminder
  registry.register({
    name: 'create_reminder',
    description: 'Creates a persistent reminder or alarm record.',
    target: 'server',
    permissionLevel: 'write_local',
    requiresConfirmation: false,
    timeoutMs: 3000,
    inputSchema: z.object({
      text: z.string().trim().min(1).max(500),
      whenAt: z.string().trim().min(4).max(80),
      isAlarm: z.boolean().default(false),
    }),
    jsonSchema: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        whenAt: { type: 'string' },
        isAlarm: { type: 'boolean' },
      },
      required: ['text', 'whenAt'],
    },
    execute: async (args, ctx) => {
      const reminder = ctx.memory.addReminder(args.text, args.whenAt, args.isAlarm);
      return {
        ok: true,
        status: 'executed',
        summary: args.isAlarm
          ? `Alarm saved for ${args.whenAt}: ${args.text}`
          : `Reminder saved: ${args.text}`,
        data: { reminder },
      };
    },
    verify: async (_args, result, ctx) => {
      const id = (result.data as { reminder?: { id?: number } } | undefined)?.reminder?.id;
      if (!id) return { verified: false, detail: 'Reminder ID missing.' };
      return ctx.memory.repo.getReminder(id)
        ? { verified: true, detail: `Verified reminder #${id} stored.` }
        : { verified: false, detail: `Reminder #${id} not found after save.` };
    },
  });

  // 7. Cancel reminder
  registry.register({
    name: 'cancel_reminder',
    description: 'Cancels and deletes a saved reminder by ID.',
    target: 'server',
    permissionLevel: 'write_local',
    requiresConfirmation: false,
    timeoutMs: 3000,
    inputSchema: z.object({
      id: z.number().int().positive(),
    }),
    jsonSchema: {
      type: 'object',
      properties: { id: { type: 'integer' } },
      required: ['id'],
    },
    execute: async (args, ctx) => {
      const deleted = ctx.memory.deleteReminder(args.id);
      if (!deleted) {
        return {
          ok: false,
          status: 'failed',
          summary: `No reminder found with ID ${args.id}.`,
          error: 'NOT_FOUND',
          retryable: false,
        };
      }
      return {
        ok: true,
        status: 'executed',
        summary: `Reminder #${args.id} cancelled.`,
        data: { deletedId: args.id },
      };
    },
    verify: async (args, _result, ctx) => {
      return !ctx.memory.repo.getReminder(args.id)
        ? { verified: true, detail: `Confirmed reminder #${args.id} removed.` }
        : { verified: false, detail: `Reminder #${args.id} still exists.` };
    },
  });

  // 8. Create timer
  registry.register({
    name: 'create_timer',
    description: 'Creates a countdown timer record.',
    target: 'server',
    permissionLevel: 'write_local',
    requiresConfirmation: false,
    timeoutMs: 3000,
    inputSchema: z.object({
      seconds: z.number().int().min(1).max(86400 * 7),
      label: z.string().trim().max(120).optional(),
    }),
    jsonSchema: {
      type: 'object',
      properties: {
        seconds: { type: 'integer' },
        label: { type: 'string' },
      },
      required: ['seconds'],
    },
    execute: async (args, ctx) => {
      const label = args.label || `Timer (${formatDuration(args.seconds)})`;
      const timer = ctx.memory.addTimer(label, args.seconds);
      return {
        ok: true,
        status: 'executed',
        summary: `Timer started for ${formatDuration(args.seconds)}.`,
        data: { timer, seconds: String(args.seconds), label },
      };
    },
  });

  // 9. Cancel timer
  registry.register({
    name: 'cancel_timer',
    description: 'Cancels a specific timer by ID or clears all active timers.',
    target: 'server',
    permissionLevel: 'write_local',
    requiresConfirmation: false,
    timeoutMs: 3000,
    inputSchema: z.object({
      id: z.number().int().positive().optional(),
      all: z.boolean().default(false),
    }),
    jsonSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer' },
        all: { type: 'boolean' },
      },
    },
    execute: async (args, ctx) => {
      if (args.all || !args.id) {
        const count = ctx.memory.clearActiveTimers();
        return {
          ok: true,
          status: 'executed',
          summary: count > 0 ? `Cleared ${count} active timer(s).` : 'No active timers to clear.',
          data: { clearedCount: count },
        };
      }
      const deleted = ctx.memory.cancelTimer(args.id);
      return deleted
        ? {
            ok: true,
            status: 'executed',
            summary: `Timer #${args.id} cancelled.`,
            data: { deletedId: args.id },
          }
        : {
            ok: false,
            status: 'failed',
            summary: `No timer found with ID ${args.id}.`,
            error: 'NOT_FOUND',
            retryable: false,
          };
    },
  });

  // 10. Create note
  registry.register({
    name: 'create_note',
    description: 'Saves a note to persistent storage (deduplicates exact matches).',
    target: 'server',
    permissionLevel: 'write_local',
    requiresConfirmation: false,
    timeoutMs: 3000,
    inputSchema: z.object({
      text: z.string().trim().min(1).max(2000),
    }),
    jsonSchema: {
      type: 'object',
      properties: { text: { type: 'string' } },
      required: ['text'],
    },
    execute: async (args, ctx) => {
      const note = ctx.memory.addNote(args.text);
      return {
        ok: true,
        status: 'executed',
        summary: `Note saved: ${note.text}`,
        data: { note },
      };
    },
    verify: async (_args, result, ctx) => {
      const id = (result.data as { note?: { id?: number } } | undefined)?.note?.id;
      const found = ctx.memory.listNotes().some((n) => n.id === id);
      return found
        ? { verified: true, detail: `Verified note #${id} stored.` }
        : { verified: false, detail: 'Note was not found after save.' };
    },
  });

  // 11. Retrieve notes
  registry.register({
    name: 'retrieve_notes',
    description: 'Retrieves saved notes, optionally filtered by keyword.',
    target: 'server',
    permissionLevel: 'read',
    requiresConfirmation: false,
    timeoutMs: 3000,
    inputSchema: z.object({
      query: z.string().trim().max(200).optional(),
      limit: z.number().int().min(1).max(50).default(10),
    }),
    jsonSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        limit: { type: 'integer' },
      },
    },
    execute: async (args, ctx) => {
      const q = (args.query || '').toLowerCase();
      const notes = ctx.memory
        .listNotes()
        .filter((n) => (!q ? true : n.text.toLowerCase().includes(q)))
        .slice(0, args.limit);
      return {
        ok: true,
        status: 'executed',
        summary:
          notes.length > 0 ? `Found ${notes.length} saved note(s).` : 'No matching notes found.',
        data: { notes },
      };
    },
  });

  // 12. Open application request (Android contract)
  registry.register({
    name: 'open_app',
    description: 'Requests the native Android client to launch an installed application.',
    target: 'android_contract',
    permissionLevel: 'sensitive_device',
    requiresConfirmation: false,
    timeoutMs: 5000,
    requiredCapability: 'android.intents.launch_app',
    requiredAndroidPermissions: [],
    inputSchema: z.object({
      app: z.string().trim().min(1).max(120),
    }),
    jsonSchema: {
      type: 'object',
      properties: { app: { type: 'string' } },
      required: ['app'],
    },
    execute: async (args, ctx) =>
      createAndroidContractResult(
        'open_app',
        'android.intents.launch_app',
        [],
        args,
        `Open app request prepared for "${args.app}".`,
        ctx
      ),
  });

  // 13. Make phone call request (Android contract — confirmation required)
  registry.register({
    name: 'make_phone_call',
    description: 'Requests the native Android client to place a phone call after user confirmation.',
    target: 'android_contract',
    permissionLevel: 'high_risk_action',
    requiresConfirmation: true,
    timeoutMs: 5000,
    requiredCapability: 'android.telephony.call',
    requiredAndroidPermissions: ['android.permission.CALL_PHONE', 'android.permission.READ_CONTACTS'],
    inputSchema: z.object({
      contact: z.string().trim().min(1).max(120),
    }),
    jsonSchema: {
      type: 'object',
      properties: { contact: { type: 'string' } },
      required: ['contact'],
    },
    execute: async (args, ctx) =>
      createAndroidContractResult(
        'make_phone_call',
        'android.telephony.call',
        ['android.permission.CALL_PHONE', 'android.permission.READ_CONTACTS'],
        args,
        `Phone call request prepared for "${args.contact}".`,
        ctx
      ),
  });

  // 14. Send SMS request (Android contract — confirmation required)
  registry.register({
    name: 'send_sms',
    description: 'Requests the native Android client to send an SMS message after user confirmation.',
    target: 'android_contract',
    permissionLevel: 'high_risk_action',
    requiresConfirmation: true,
    timeoutMs: 5000,
    requiredCapability: 'android.telephony.sms',
    requiredAndroidPermissions: ['android.permission.SEND_SMS', 'android.permission.READ_CONTACTS'],
    inputSchema: z.object({
      contact: z.string().trim().min(1).max(120),
      message: z.string().trim().min(1).max(500),
    }),
    jsonSchema: {
      type: 'object',
      properties: {
        contact: { type: 'string' },
        message: { type: 'string' },
      },
      required: ['contact', 'message'],
    },
    execute: async (args, ctx) =>
      createAndroidContractResult(
        'send_sms',
        'android.telephony.sms',
        ['android.permission.SEND_SMS', 'android.permission.READ_CONTACTS'],
        args,
        `SMS request prepared for "${args.contact}".`,
        ctx
      ),
  });

  // 15. Send WhatsApp message request (Android contract — confirmation required)
  registry.register({
    name: 'send_whatsapp_message',
    description:
      'Requests the native Android Accessibility controller to draft and send a WhatsApp message after user confirmation.',
    target: 'android_contract',
    permissionLevel: 'high_risk_action',
    requiresConfirmation: true,
    timeoutMs: 5000,
    requiredCapability: 'android.accessibility.whatsapp_send',
    requiredAndroidPermissions: ['android.permission.BIND_ACCESSIBILITY_SERVICE', 'android.permission.READ_CONTACTS'],
    inputSchema: z.object({
      contact: z.string().trim().min(1).max(120),
      message: z.string().trim().min(1).max(1000),
    }),
    jsonSchema: {
      type: 'object',
      properties: {
        contact: { type: 'string' },
        message: { type: 'string' },
      },
      required: ['contact', 'message'],
    },
    execute: async (args, ctx) =>
      createAndroidContractResult(
        'send_whatsapp_message',
        'android.accessibility.whatsapp_send',
        ['android.permission.BIND_ACCESSIBILITY_SERVICE', 'android.permission.READ_CONTACTS'],
        args,
        `WhatsApp message request prepared for "${args.contact}".`,
        ctx
      ),
  });

  // 16. Read supported device information request (Android contract)
  registry.register({
    name: 'read_device_info',
    description: 'Requests supported device status (battery, connectivity, foreground app) from Android.',
    target: 'android_contract',
    permissionLevel: 'read',
    requiresConfirmation: false,
    timeoutMs: 5000,
    requiredCapability: 'android.device.read_info',
    requiredAndroidPermissions: [],
    inputSchema: z.object({
      fields: z.array(z.enum(['battery', 'network', 'volume', 'brightness', 'foreground_app'])).default(['battery', 'network']),
    }),
    jsonSchema: {
      type: 'object',
      properties: {
        fields: {
          type: 'array',
          items: { type: 'string', enum: ['battery', 'network', 'volume', 'brightness', 'foreground_app'] },
        },
      },
    },
    execute: async (args, ctx) =>
      createAndroidContractResult(
        'read_device_info',
        'android.device.read_info',
        [],
        args,
        'Device info request prepared.',
        ctx
      ),
  });

  // 17. Daily briefing (server-executable)
  registry.register({
    name: 'daily_briefing',
    description: 'Generates a daily briefing combining current date/time, weather, notes, and reminders.',
    target: 'server',
    permissionLevel: 'external_read',
    requiresConfirmation: false,
    timeoutMs: 9000,
    inputSchema: z.object({
      city: z.string().trim().min(1).max(80).optional(),
    }),
    jsonSchema: {
      type: 'object',
      properties: { city: { type: 'string' } },
    },
    execute: async (args, ctx) => {
      const city = args.city || ctx.defaultCity;
      const weather = await fetchWeatherBriefData(city, {
        timeoutMs: 6000,
        fetchImpl: options?.weatherFetchImpl,
      });
      const notesCount = ctx.memory.listNotes().length;
      const remindersCount = ctx.memory.listReminders().length;
      const timeStr = formatCurrentTime();
      const dateStr = formatCurrentDate();
      const summary = `${timeStr}. ${dateStr} ${weather.summary} You have ${notesCount} note(s) and ${remindersCount} reminder(s).`;
      return {
        ok: true,
        status: 'executed',
        summary,
        data: { time: timeStr, date: dateStr, weather, notesCount, remindersCount },
      };
    },
  });

  // 18. Safe arithmetic calculator (server-executable — no eval!)
  registry.register({
    name: 'calculate_math',
    description: 'Safely evaluates basic arithmetic expressions (+, -, *, /, parentheses).',
    target: 'server',
    permissionLevel: 'read',
    requiresConfirmation: false,
    timeoutMs: 1000,
    inputSchema: z.object({
      expression: z.string().trim().min(1).max(120),
    }),
    jsonSchema: {
      type: 'object',
      properties: { expression: { type: 'string' } },
      required: ['expression'],
    },
    execute: async (args) => {
      try {
        const result = evaluateSimpleExpression(args.expression);
        const formatted = Number.isInteger(result)
          ? String(result)
          : String(Number(result.toFixed(6)));
        return {
          ok: true,
          status: 'executed',
          summary: `The result is ${formatted}.`,
          data: { expression: args.expression, result, formatted },
        };
      } catch (err) {
        return {
          ok: false,
          status: 'failed',
          summary: `Invalid math expression: ${err instanceof Error ? err.message : 'syntax error'}.`,
          error: 'VALIDATION_ERROR',
          retryable: false,
        };
      }
    },
  });

  // 19. Device capability lookup (server-executable)
  registry.register({
    name: 'lookup_device_capabilities',
    description: 'Looks up registered Android devices, supported capabilities, and explicit permission states.',
    target: 'server',
    permissionLevel: 'read',
    requiresConfirmation: false,
    timeoutMs: 2000,
    inputSchema: z.object({
      deviceId: z.string().trim().max(100).optional(),
    }),
    jsonSchema: {
      type: 'object',
      properties: { deviceId: { type: 'string' } },
    },
    execute: async (args, ctx) => {
      const targetId = args.deviceId || ctx.deviceId;
      if (targetId) {
        const device = ctx.devices.get(targetId);
        if (!device) {
          return {
            ok: false,
            status: 'failed',
            summary: `Device "${targetId}" is not registered.`,
            error: 'NOT_FOUND',
            retryable: false,
          };
        }
        return {
          ok: true,
          status: 'executed',
          summary: `${device.deviceName} has ${device.capabilities.length} registered capability(ies).`,
          data: { device },
        };
      }
      const list = ctx.devices.list();
      return {
        ok: true,
        status: 'executed',
        summary: list.length > 0 ? `Found ${list.length} registered Android device(s).` : 'No Android devices registered yet.',
        data: { devices: list },
      };
    },
  });

  // 20. Contact lookup request (Android contract)
  registry.register({
    name: 'lookup_contact',
    description: 'Requests the native Android client to look up matching contacts (e.g., "Amma") via ContactsContract.',
    target: 'android_contract',
    permissionLevel: 'sensitive_device',
    requiresConfirmation: false,
    timeoutMs: 5000,
    requiredCapability: 'android.contacts.read',
    requiredAndroidPermissions: ['android.permission.READ_CONTACTS'],
    inputSchema: z.object({
      query: z.string().trim().min(1).max(100),
    }),
    jsonSchema: {
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query'],
    },
    execute: async (args, ctx) =>
      createAndroidContractResult(
        'lookup_contact',
        'android.contacts.read',
        ['android.permission.READ_CONTACTS'],
        args,
        `Contact lookup request prepared for "${args.query}".`,
        ctx
      ),
  });

  return registry;
}
