import { z } from 'zod';

export const ALLOWED_SLOT_KEYS = ['time', 'app', 'contact', 'name', 'note'] as const;
export const ALLOWED_PENDING_INTENTS = [
  'alarm',
  'open_app',
  'call',
  'remember_name',
  'take_note',
] as const;

export const conversationTurnSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().trim().min(1).max(1500),
});

export const pendingSlotSchema = z.object({
  intent: z.enum(ALLOWED_PENDING_INTENTS),
  slot: z.enum(ALLOWED_SLOT_KEYS),
});

export const deviceContextSchema = z
  .object({
    deviceId: z.string().trim().min(1).max(100).optional(),
    platform: z.enum(['web', 'android']).optional(),
    appVersion: z.string().trim().max(40).optional(),
    foregroundApp: z.string().trim().max(120).optional(),
    batteryLevel: z.number().min(0).max(100).optional(),
    networkType: z.enum(['wifi', 'cellular', 'offline', 'unknown']).optional(),
  })
  .optional();

export const chatRequestSchema = z.object({
  message: z.string().trim().min(1, 'Message is required').max(2000, 'Message must be at most 2000 characters'),
  confidenceThreshold: z.number().finite().min(0.1).max(0.99).optional(),
  locale: z
    .string()
    .trim()
    .regex(/^[a-z]{2,3}(-[A-Z]{2})?$/, 'Invalid locale format')
    .optional(),
  pendingSlot: pendingSlotSchema.optional(),
  history: z.array(conversationTurnSchema).max(20).optional(),
  conversationId: z.string().trim().min(1).max(100).optional(),
  deviceContext: deviceContextSchema,
});

export const llmRequestSchema = z.object({
  message: z.string().trim().min(1, 'Message is required').max(2000, 'Message must be at most 2000 characters'),
  locale: z
    .string()
    .trim()
    .regex(/^[a-z]{2,3}(-[A-Z]{2})?$/, 'Invalid locale format')
    .optional(),
  factsJson: z.string().max(8000).optional(),
  history: z.array(conversationTurnSchema).max(20).optional(),
  provider: z.enum(['groq', 'gemini', 'local']).optional(),
  stream: z.boolean().optional(),
});

export const factUpsertSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1, 'Key is required')
    .max(100, 'Key must be at most 100 characters')
    .regex(/^[a-zA-Z0-9_.\- ]+$/, 'Key contains invalid characters'),
  value: z.string().trim().max(1000, 'Value must be at most 1000 characters').default(''),
  category: z.enum(['fact', 'preference']).optional(),
});

export const noteCreateSchema = z.object({
  text: z.string().trim().min(1, 'Note text is required').max(2000, 'Note text must be at most 2000 characters'),
});

export const reminderCreateSchema = z.object({
  text: z.string().trim().min(1, 'Reminder text is required').max(500),
  whenAt: z.string().datetime({ offset: true }).or(z.string().datetime()),
  isAlarm: z.boolean().optional(),
});

export const positiveIntIdSchema = z.coerce.number().int().positive();

export const agentTaskCreateSchema = z.object({
  message: z.string().trim().min(1).max(2000),
  conversationId: z.string().trim().min(1).max(100).optional(),
  locale: z
    .string()
    .trim()
    .regex(/^[a-z]{2,3}(-[A-Z]{2})?$/)
    .optional(),
  confidenceThreshold: z.number().finite().min(0.1).max(0.99).optional(),
  history: z.array(conversationTurnSchema).max(20).optional(),
  deviceContext: deviceContextSchema,
  autoExecuteSafeTools: z.boolean().default(true),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});

export const confirmationDecisionSchema = z.object({
  approved: z.boolean(),
  reason: z.string().trim().max(300).optional(),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});

export const toolExecuteRequestSchema = z.object({
  toolName: z.string().trim().min(1).max(80),
  args: z.record(z.string(), z.unknown()).default({}),
  deviceId: z.string().trim().min(1).max(100).optional(),
  taskId: z.string().trim().min(1).max(100).optional(),
  confirmationId: z.string().trim().min(1).max(100).optional(),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});

export const toolResultReportSchema = z.object({
  taskId: z.string().trim().min(1).max(100),
  stepId: z.string().trim().min(1).max(100),
  deviceId: z.string().trim().min(1).max(100),
  success: z.boolean(),
  output: z.record(z.string(), z.unknown()).optional(),
  error: z.string().trim().max(1000).optional(),
  verified: z.boolean().optional(),
  verificationDetail: z.string().trim().max(500).optional(),
});

export const deviceCapabilityRegisterSchema = z.object({
  deviceId: z.string().trim().min(1).max(100),
  deviceName: z.string().trim().min(1).max(120),
  platform: z.literal('android'),
  osVersion: z.string().trim().min(1).max(40),
  appVersion: z.string().trim().min(1).max(40),
  capabilities: z.array(z.string().trim().min(1).max(80)).max(100),
  permissions: z.record(
    z.string().trim().min(1).max(80),
    z.enum(['granted', 'denied', 'not_requested', 'restricted'])
  ),
  installedApps: z.array(z.string().trim().min(1).max(120)).max(300).optional(),
});

export const devicePermissionUpdateSchema = z.object({
  permissions: z.record(
    z.string().trim().min(1).max(80),
    z.enum(['granted', 'denied', 'not_requested', 'restricted'])
  ),
});

export const memorySearchSchema = z.object({
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const timerCreateSchema = z.object({
  label: z.string().trim().max(120).optional(),
  seconds: z.number().int().min(1).max(86400 * 7),
});

export const factKeySchema = z
  .string()
  .trim()
  .min(1, 'Key is required')
  .max(100, 'Key must be at most 100 characters')
  .regex(/^[a-zA-Z0-9_.\- ]+$/, 'Key contains invalid characters');

export const conversationIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[a-zA-Z0-9_:.\-]+$/, 'Invalid conversation ID');

export const conversationSummaryCreateSchema = z.object({
  summary: z.string().trim().min(1).max(1500),
  turnCount: z.number().int().min(0).max(10_000).optional(),
});

export const taskCancelSchema = z.object({
  reason: z.string().trim().max(300).optional(),
});

export const auditQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export function formatZodError(error: z.ZodError): { message: string; issues: Array<{ path: string; message: string }> } {
  const issues = error.issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message,
  }));
  return {
    message: issues[0] ? `${issues[0].path ? `${issues[0].path}: ` : ''}${issues[0].message}` : 'Invalid request payload',
    issues,
  };
}
