import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TfIdfIntentClassifier } from '../src/shared/classifier.js';
import type { IntentModelData } from '../src/shared/types.js';
import { ConfirmationManager } from './agent/confirmations.js';
import { AgentHarness } from './agent/harness.js';
import { AgentOrchestrator } from './agent/orchestrator.js';
import { AgentPlanner } from './agent/planner.js';
import { loadConfig, type ServerConfig } from './config.js';
import { DeviceRegistry } from './devices/registry.js';
import { createLogger, type Logger } from './logger.js';
import { JsonFileRepository } from './memory/jsonFileStore.js';
import { MemoryService } from './memory/memoryService.js';
import type { JarvisRepository } from './memory/repository.js';
import { ObservabilityTracker } from './observability/tracer.js';
import { ApiUsageMonitor } from './observability/usageMonitor.js';
import { createProviderManager, type ProviderManager } from './providers/providerManager.js';
import { LLMError } from './providers/types.js';
import {
  createAuthMiddleware,
  createRequestIdMiddleware,
  isAuthConfigured,
} from './security/auth.js';
import { createCorsMiddleware } from './security/cors.js';
import {
  createRateLimitMiddleware,
  DailyQuotaTracker,
  SlidingWindowLimiter,
} from './security/rateLimit.js';
import { ReplayGuard } from './security/replay.js';
import { createDefaultToolRegistry } from './tools/builtinTools.js';
import type { ToolRegistry } from './tools/registry.js';
import {
  agentTaskCreateSchema,
  auditQuerySchema,
  chatRequestSchema,
  confirmationDecisionSchema,
  conversationIdSchema,
  conversationSummaryCreateSchema,
  deviceCapabilityRegisterSchema,
  devicePermissionUpdateSchema,
  factKeySchema,
  factUpsertSchema,
  formatZodError,
  llmRequestSchema,
  memorySearchSchema,
  noteCreateSchema,
  positiveIntIdSchema,
  reminderCreateSchema,
  taskCancelSchema,
  timerCreateSchema,
  toolExecuteRequestSchema,
  toolResultReportSchema,
} from './validation/schemas.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface AppDependencies {
  config?: ServerConfig;
  logger?: Logger;
  repository?: JarvisRepository;
  providerManager?: ProviderManager;
  toolRegistry?: ToolRegistry;
  classifier?: TfIdfIntentClassifier;
  modelPath?: string;
}

export interface JarvisAppInstance {
  app: Express;
  config: ServerConfig;
  memory: MemoryService;
  devices: DeviceRegistry;
  tools: ToolRegistry;
  orchestrator: AgentOrchestrator;
  harness: AgentHarness;
  observability: ObservabilityTracker;
  usageMonitor: ApiUsageMonitor;
  confirmations: ConfirmationManager;
  providers: ProviderManager;
}

function loadDefaultClassifier(config: ServerConfig, log: Logger, modelPath?: string): TfIdfIntentClassifier {
  const classifier = new TfIdfIntentClassifier(config.intentConfidence);
  const candidatePath =
    modelPath ?? path.resolve(__dirname, '..', 'public', 'assets', 'models', 'intent_model.json');
  try {
    if (fs.existsSync(candidatePath)) {
      const raw = fs.readFileSync(candidatePath, 'utf-8');
      classifier.setModel(JSON.parse(raw) as IntentModelData);
    }
  } catch (err) {
    log.warn('classifier.load_failed', {
      reason: err instanceof Error ? err.message : 'unknown',
    });
  }
  return classifier;
}

function sendSseEvent(res: Response, event: string, data: unknown): void {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

function getPrincipalId(req: Request): string {
  return req.principal?.id || 'anonymous';
}

function getIdempotencyKey(req: Request, bodyKey?: string): string | null {
  const headerKey = req.header('idempotency-key')?.trim();
  const key = headerKey || bodyKey?.trim() || '';
  return key.length >= 8 && key.length <= 128 ? key : null;
}

export function createApp(deps?: AppDependencies): JarvisAppInstance {
  const config = deps?.config ?? loadConfig();
  const log = deps?.logger ?? createLogger('jarvis');
  const repository =
    deps?.repository ?? new JsonFileRepository({ filePath: config.dataFile, logger: log });
  const memory = new MemoryService(repository);
  const devices = new DeviceRegistry(repository);
  const tools = deps?.toolRegistry ?? createDefaultToolRegistry();
  const usageMonitor = new ApiUsageMonitor(config.dailyLlmCap);
  const providers = deps?.providerManager ?? createProviderManager(config, log, usageMonitor);
  const classifier = deps?.classifier ?? loadDefaultClassifier(config, log, deps?.modelPath);
  const observability = new ObservabilityTracker();
  const harness = new AgentHarness({
    tools,
    memory,
    devices,
    observability,
    logger: log,
  });
  const confirmations = new ConfirmationManager(config.confirmationTtlMs, {
    load: () => repository.listConfirmations(),
    save: (records) => repository.saveConfirmations(records),
  });
  const planner = new AgentPlanner({
    classifier,
    tools,
    memory,
    providers,
    defaultCity: config.defaultCity,
    defaultThreshold: config.intentConfidence,
  });
  const orchestrator = new AgentOrchestrator({
    planner,
    tools,
    memory,
    devices,
    confirmations,
    observability,
    harness,
    defaultCity: config.defaultCity,
    logger: log,
  });

  const apiLimiter = new SlidingWindowLimiter(config.rateLimitRpm, 60_000);
  const llmLimiter = new SlidingWindowLimiter(config.llmRateLimitRpm, 60_000);
  const dailyLlmQuota = new DailyQuotaTracker(config.dailyLlmCap);
  const replayGuard = new ReplayGuard(config.idempotencyTtlMs);

  const requireAuth = createAuthMiddleware(config, log);
  const rateLimitApi = createRateLimitMiddleware(apiLimiter, 'api');
  const rateLimitLlm = createRateLimitMiddleware(llmLimiter, 'llm');

  const app = express();
  app.disable('x-powered-by');

  app.use(createRequestIdMiddleware());
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.use(createCorsMiddleware(config));
  app.use(express.json({ limit: '64kb' }));

  // ---------------------------------------------------------------------------
  // Health (public, sanitized — never exposes keys, tokens, or user data)
  // ---------------------------------------------------------------------------
  const healthHandler = (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      schemaVersion: 1,
      app: config.appName,
      llmConfigured: providers.isAnyConfigured(),
      llmEnabled: providers.isEnabled(),
      providers: providers.getStatuses(),
      tokenRequired: isAuthConfigured(config),
      modelLoaded: classifier.isLoaded(),
      toolsCount: tools.listMetadata().length,
      llmUsage: providers.getUsageStats(),
    });
  };
  app.get('/api/health', healthHandler);
  app.get('/health', healthHandler);

  // ---------------------------------------------------------------------------
  // Chat & Agent Orchestration (backward compatible + structured task output)
  // ---------------------------------------------------------------------------
  const chatHandler = async (req: Request, res: Response) => {
    const parsed = chatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      const err = formatZodError(parsed.error);
      res.status(400).json({ error: err.message, issues: err.issues, code: 'VALIDATION_ERROR', requestId: req.requestId });
      return;
    }

    const body = parsed.data;
    const principalId = getPrincipalId(req);
    const conversationId = body.conversationId || `${principalId}:default`;

    const task = await orchestrator.runTask({
      principalId,
      conversationId,
      message: body.message,
      locale: body.locale,
      confidenceThreshold: body.confidenceThreshold,
      pendingSlot: body.pendingSlot,
      history: body.history,
      deviceId: body.deviceContext?.deviceId,
      autoExecuteSafeTools: true,
      requestId: req.requestId,
    });

    res.json({
      schemaVersion: 1,
      requestId: req.requestId,
      taskId: task.id,
      status: task.status,
      reply: task.reply,
      action: task.legacyAction,
      actionData: task.legacyActionData,
      source: task.source,
      intent: task.intent,
      confidence: task.confidence,
      provider: task.provider,
      pendingSlot: task.pendingSlot,
      steps: task.steps,
    });
  };

  app.post('/api/chat', requireAuth, rateLimitApi, chatHandler);
  app.post('/chat', requireAuth, rateLimitApi, chatHandler);

  // SSE streaming chat endpoint (for Web & Android streaming replies)
  app.post('/api/chat/stream', requireAuth, rateLimitLlm, async (req: Request, res: Response) => {
    const parsed = llmRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      const err = formatZodError(parsed.error);
      res.status(400).json({ error: err.message, issues: err.issues, code: 'VALIDATION_ERROR', requestId: req.requestId });
      return;
    }

    const principalId = getPrincipalId(req);
    const quota = dailyLlmQuota.consume(principalId);
    if (!quota.allowed) {
      res.status(429).json({
        error: `Daily LLM limit (${quota.limit}) reached.`,
        code: 'DAILY_QUOTA_EXCEEDED',
        requestId: req.requestId,
      });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const safeFacts =
      parsed.data.factsJson !== undefined
        ? memory.sanitizeExternalFactsJson(parsed.data.factsJson, 1800)
        : memory.formatFactsForPrompt(memory.retrieveRelevantFacts(parsed.data.message, 8), 1800);

    const systemPrompt = [
      planner.buildSystemPrompt(parsed.data.message, parsed.data.locale),
      safeFacts ? `Client-provided safe memory context: ${safeFacts}` : '',
    ]
      .filter(Boolean)
      .join(' ');

    try {
      for await (const event of providers.stream(
        { message: parsed.data.message, systemPrompt, history: parsed.data.history },
        parsed.data.provider
      )) {
        sendSseEvent(res, event.type, event);
      }
    } catch {
      sendSseEvent(res, 'error', {
        type: 'error',
        code: 'STREAM_ERROR',
        message: 'Streaming failed unexpectedly.',
      });
    } finally {
      res.end();
    }
  });

  // ---------------------------------------------------------------------------
  // Direct LLM endpoint (protected, LLM_ENABLED enforced, never fakes echo)
  // ---------------------------------------------------------------------------
  app.post('/api/llm', requireAuth, rateLimitLlm, async (req: Request, res: Response) => {
    const parsed = llmRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      const err = formatZodError(parsed.error);
      res.status(400).json({ error: err.message, issues: err.issues, code: 'VALIDATION_ERROR', requestId: req.requestId });
      return;
    }

    if (!providers.isEnabled()) {
      res.status(503).json({
        error: 'LLM features are disabled on the server (LLM_ENABLED=false).',
        code: 'LLM_DISABLED',
        requestId: req.requestId,
      });
      return;
    }

    const principalId = getPrincipalId(req);
    const quota = dailyLlmQuota.consume(principalId);
    if (!quota.allowed) {
      res.status(429).json({
        error: `Daily LLM limit (${quota.limit}) reached.`,
        code: 'DAILY_QUOTA_EXCEEDED',
        requestId: req.requestId,
      });
      return;
    }

    const safeFacts =
      parsed.data.factsJson !== undefined
        ? memory.sanitizeExternalFactsJson(parsed.data.factsJson, 1800)
        : memory.formatFactsForPrompt(memory.retrieveRelevantFacts(parsed.data.message, 8), 1800);

    const systemPrompt = [
      'You are JARVIS, a crisp, helpful personal assistant.',
      'Keep replies concise and practical.',
      'Match the user language naturally — if they write in Tanglish (Tamil in Latin script), reply clearly in Tanglish or simple English.',
      `Preferred locale: ${parsed.data.locale || 'en-US'}.`,
      safeFacts ? `Use these saved facts only when relevant: ${safeFacts}` : '',
    ]
      .filter(Boolean)
      .join(' ');

    if (parsed.data.stream) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();
      for await (const event of providers.stream(
        { message: parsed.data.message, systemPrompt, history: parsed.data.history },
        parsed.data.provider
      )) {
        sendSseEvent(res, event.type, event);
      }
      res.end();
      return;
    }

    try {
      const result = await providers.generate(
        { message: parsed.data.message, systemPrompt, history: parsed.data.history },
        parsed.data.provider
      );
      res.json({
        schemaVersion: 1,
        requestId: req.requestId,
        reply: result.text,
        provider: result.provider,
        model: result.model,
        latencyMs: result.latencyMs,
      });
    } catch (err) {
      const llmErr =
        err instanceof LLMError
          ? err
          : new LLMError('Unexpected LLM error.', { code: 'UPSTREAM_ERROR', provider: 'manager' });
      res.status(llmErr.statusCode).json({
        error: llmErr.message,
        code: llmErr.code,
        provider: llmErr.provider,
        requestId: req.requestId,
      });
    }
  });

  // ---------------------------------------------------------------------------
  // Agent Tasks API (for multi-step orchestration & Android polling)
  // ---------------------------------------------------------------------------
  app.post('/api/agent/tasks', requireAuth, rateLimitApi, async (req: Request, res: Response) => {
    const parsed = agentTaskCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      const err = formatZodError(parsed.error);
      res.status(400).json({ error: err.message, issues: err.issues, code: 'VALIDATION_ERROR', requestId: req.requestId });
      return;
    }

    const principalId = getPrincipalId(req);
    const idempotencyKey = getIdempotencyKey(req, parsed.data.idempotencyKey);
    let replayCompositeKey: string | null = null;

    if (idempotencyKey) {
      const check = replayGuard.begin(principalId, `task:${idempotencyKey}`);
      if (check.status === 'duplicate') {
        res.json(check.response);
        return;
      }
      if (check.status === 'in_flight') {
        res.status(409).json({ error: 'Duplicate request is already being processed.', code: 'IN_FLIGHT' });
        return;
      }
      replayCompositeKey = check.compositeKey;
    }

    try {
      const task = await orchestrator.runTask({
        principalId,
        conversationId: parsed.data.conversationId || `${principalId}:default`,
        message: parsed.data.message,
        locale: parsed.data.locale,
        confidenceThreshold: parsed.data.confidenceThreshold,
        history: parsed.data.history,
        deviceId: parsed.data.deviceContext?.deviceId,
        autoExecuteSafeTools: parsed.data.autoExecuteSafeTools,
        requestId: req.requestId,
      });
      const payload = { schemaVersion: 1, requestId: req.requestId, task };
      if (replayCompositeKey) replayGuard.complete(replayCompositeKey, payload);
      res.status(201).json(payload);
    } catch (err) {
      if (replayCompositeKey) replayGuard.abort(replayCompositeKey);
      throw err;
    }
  });

  app.get('/api/agent/tasks', requireAuth, rateLimitApi, (req: Request, res: Response) => {
    const tasks = orchestrator.listTasks(getPrincipalId(req), 25);
    res.json({ schemaVersion: 1, tasks });
  });

  app.get('/api/agent/tasks/:taskId', requireAuth, rateLimitApi, (req: Request, res: Response) => {
    const task = orchestrator.getTask(String(req.params.taskId), getPrincipalId(req));
    if (!task) {
      res.status(404).json({ error: 'Task not found.', code: 'NOT_FOUND', requestId: req.requestId });
      return;
    }
    res.json({ schemaVersion: 1, task });
  });

  app.post('/api/agent/tasks/:taskId/cancel', requireAuth, rateLimitApi, (req: Request, res: Response) => {
    const parsed = taskCancelSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      const err = formatZodError(parsed.error);
      res.status(400).json({ error: err.message, code: 'VALIDATION_ERROR', requestId: req.requestId });
      return;
    }
    const outcome = orchestrator.cancelTask(
      String(req.params.taskId),
      getPrincipalId(req),
      parsed.data.reason
    );
    if (!outcome.ok) {
      res.status(outcome.statusCode).json({ error: outcome.message, requestId: req.requestId });
      return;
    }
    res.json({ schemaVersion: 1, task: outcome.task });
  });

  // ---------------------------------------------------------------------------
  // Tool Registry & Execution Contracts
  // ---------------------------------------------------------------------------
  app.get('/api/tools', requireAuth, rateLimitApi, (_req: Request, res: Response) => {
    res.json({
      schemaVersion: 1,
      tools: tools.listMetadata(),
    });
  });

  app.post('/api/tools/execute', requireAuth, rateLimitApi, async (req: Request, res: Response) => {
    const parsed = toolExecuteRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      const err = formatZodError(parsed.error);
      res.status(400).json({ error: err.message, issues: err.issues, code: 'VALIDATION_ERROR', requestId: req.requestId });
      return;
    }

    const { toolName, args, deviceId, confirmationId } = parsed.data;
    const def = tools.get(toolName);
    if (!def) {
      res.status(404).json({
        error: `Tool "${toolName}" is not registered or allowed.`,
        code: 'UNKNOWN_TOOL',
        requestId: req.requestId,
      });
      return;
    }

    const principalId = getPrincipalId(req);
    const idempotencyKey = getIdempotencyKey(req, parsed.data.idempotencyKey);
    let replayCompositeKey: string | null = null;

    if (idempotencyKey) {
      const check = replayGuard.begin(principalId, `tool:${toolName}:${idempotencyKey}`);
      if (check.status === 'duplicate') {
        res.json(check.response);
        return;
      }
      if (check.status === 'in_flight') {
        res.status(409).json({ error: 'Duplicate tool request is in flight.', code: 'IN_FLIGHT' });
        return;
      }
      replayCompositeKey = check.compositeKey;
    }

    if (def.requiresConfirmation) {
      if (!confirmationId) {
        if (replayCompositeKey) replayGuard.abort(replayCompositeKey);
        const created = confirmations.create({
          taskId: parsed.data.taskId || 'direct',
          stepId: 'direct',
          principalId,
          toolName,
          args,
          prompt: `Confirm sensitive action "${toolName}"?`,
        });
        res.status(202).json({
          schemaVersion: 1,
          status: 'awaiting_confirmation',
          confirmation: created,
          requestId: req.requestId,
        });
        return;
      }

      const existingCfm = confirmations.get(confirmationId);
      if (existingCfm && existingCfm.toolName !== toolName) {
        if (replayCompositeKey) replayGuard.abort(replayCompositeKey);
        res.status(403).json({
          error: 'Confirmation token does not match the requested tool.',
          code: 'CONFIRMATION_MISMATCH',
          requestId: req.requestId,
        });
        return;
      }
      if (existingCfm && JSON.stringify(existingCfm.args) !== JSON.stringify(args)) {
        if (replayCompositeKey) replayGuard.abort(replayCompositeKey);
        res.status(403).json({
          error: 'Confirmation token arguments do not match the requested arguments.',
          code: 'CONFIRMATION_MISMATCH',
          requestId: req.requestId,
        });
        return;
      }

      const resolved = confirmations.resolve(confirmationId, principalId, true, 'Approved via tool execute');
      if (!resolved.ok) {
        if (replayCompositeKey) replayGuard.abort(replayCompositeKey);
        const statusCode =
          resolved.code === 'NOT_FOUND'
            ? 404
            : resolved.code === 'FORBIDDEN'
            ? 403
            : resolved.code === 'EXPIRED'
            ? 410
            : 409;
        res.status(statusCode).json({ error: resolved.message, code: resolved.code, requestId: req.requestId });
        return;
      }
    }

    const result = await tools.execute(toolName, args, {
      principalId,
      conversationId: `${principalId}:default`,
      defaultCity: config.defaultCity,
      deviceId,
      memory,
      devices,
      requestId: req.requestId,
    });

    memory.recordAudit({
      event: 'tool.execute',
      principalId,
      toolName,
      taskId: parsed.data.taskId,
      outcome: result.ok ? (result.status === 'awaiting_device' ? 'pending' : 'ok') : 'failed',
      detail: result.error || result.status,
    });

    const payload = { schemaVersion: 1, requestId: req.requestId, toolName, result };
    if (replayCompositeKey) replayGuard.complete(replayCompositeKey, payload);
    res.status(result.ok ? 200 : result.error === 'VALIDATION_ERROR' ? 400 : 502).json(payload);
  });

  app.post('/api/tools/results', requireAuth, rateLimitApi, async (req: Request, res: Response) => {
    const parsed = toolResultReportSchema.safeParse(req.body);
    if (!parsed.success) {
      const err = formatZodError(parsed.error);
      res.status(400).json({ error: err.message, issues: err.issues, code: 'VALIDATION_ERROR', requestId: req.requestId });
      return;
    }

    const principalId = getPrincipalId(req);
    const outcome = orchestrator.recordDeviceToolResult({
      ...parsed.data,
      principalId,
    });
    if (!outcome.ok) {
      res.status(outcome.statusCode).json({ error: outcome.message, requestId: req.requestId });
      return;
    }
    const progressed =
      outcome.task.status === 'pending'
        ? (await orchestrator.advancePendingStepsIfReady(outcome.task.id, principalId, req.requestId)) ?? outcome.task
        : outcome.task;
    res.json({ schemaVersion: 1, task: progressed });
  });

  // ---------------------------------------------------------------------------
  // Confirmation Management
  // ---------------------------------------------------------------------------
  app.get('/api/confirmations', requireAuth, rateLimitApi, (req: Request, res: Response) => {
    res.json({
      schemaVersion: 1,
      confirmations: confirmations.listPending(getPrincipalId(req)),
    });
  });

  app.post('/api/confirmations/:id/respond', requireAuth, rateLimitApi, async (req: Request, res: Response) => {
    const parsed = confirmationDecisionSchema.safeParse(req.body);
    if (!parsed.success) {
      const err = formatZodError(parsed.error);
      res.status(400).json({ error: err.message, issues: err.issues, code: 'VALIDATION_ERROR', requestId: req.requestId });
      return;
    }

    const principalId = getPrincipalId(req);
    const confirmationId = String(req.params.id);
    const outcome = await orchestrator.handleConfirmationDecision(
      confirmationId,
      principalId,
      parsed.data.approved,
      parsed.data.reason,
      req.requestId
    );
    if (!outcome.ok) {
      res.status(outcome.statusCode).json({
        error: outcome.message,
        code: outcome.code,
        requestId: req.requestId,
      });
      return;
    }
    res.json({ schemaVersion: 1, task: outcome.task });
  });

  // ---------------------------------------------------------------------------
  // Android Device Capability & Permission Registration
  // ---------------------------------------------------------------------------
  app.post('/api/devices/register', requireAuth, rateLimitApi, (req: Request, res: Response) => {
    const parsed = deviceCapabilityRegisterSchema.safeParse(req.body);
    if (!parsed.success) {
      const err = formatZodError(parsed.error);
      res.status(400).json({ error: err.message, issues: err.issues, code: 'VALIDATION_ERROR', requestId: req.requestId });
      return;
    }

    const profile = devices.register(getPrincipalId(req), parsed.data);
    memory.recordAudit({
      event: 'device.register',
      principalId: getPrincipalId(req),
      outcome: 'ok',
      detail: `${profile.deviceId} caps=${profile.capabilities.length}`,
    });
    res.status(201).json({ schemaVersion: 1, device: profile });
  });

  app.patch('/api/devices/:deviceId/permissions', requireAuth, rateLimitApi, (req: Request, res: Response) => {
    const parsed = devicePermissionUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      const err = formatZodError(parsed.error);
      res.status(400).json({ error: err.message, issues: err.issues, code: 'VALIDATION_ERROR', requestId: req.requestId });
      return;
    }
    const deviceId = String(req.params.deviceId);
    const existing = devices.get(deviceId);
    if (!existing) {
      res.status(404).json({ error: 'Device not registered.', code: 'NOT_FOUND', requestId: req.requestId });
      return;
    }
    const principal = req.principal;
    if (
      principal?.kind === 'device' &&
      existing.ownerPrincipalId !== principal.id
    ) {
      res.status(403).json({
        error: 'Not authorized to update permissions for this device.',
        code: 'FORBIDDEN',
        requestId: req.requestId,
      });
      return;
    }
    const updated = devices.updatePermissions(deviceId, parsed.data.permissions);
    res.json({ schemaVersion: 1, device: updated });
  });

  app.get('/api/devices', requireAuth, rateLimitApi, (_req: Request, res: Response) => {
    res.json({ schemaVersion: 1, devices: devices.list() });
  });

  // ---------------------------------------------------------------------------
  // Memory Routes (ALL authenticated + validated)
  // ---------------------------------------------------------------------------
  app.get('/api/memory', requireAuth, rateLimitApi, (_req: Request, res: Response) => {
    res.json({
      schemaVersion: 1,
      facts: memory.listFacts('fact'),
      preferences: memory.listPreferences(),
      allFacts: memory.listFacts(),
      notes: memory.listNotes(),
      reminders: memory.listReminders(),
      timers: memory.listTimers(),
      unknown: memory.listUnknown(),
    });
  });

  app.get('/api/memory/search', requireAuth, rateLimitApi, (req: Request, res: Response) => {
    const parsed = memorySearchSchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error).message, code: 'VALIDATION_ERROR' });
      return;
    }
    const query = parsed.data.q || '';
    const limit = parsed.data.limit ?? 10;
    res.json({
      schemaVersion: 1,
      facts: memory.retrieveRelevantFacts(query, limit),
      history: memory.searchHistory(query, undefined, limit),
    });
  });

  app.post('/api/memory/facts', requireAuth, rateLimitApi, (req: Request, res: Response) => {
    const parsed = factUpsertSchema.safeParse(req.body);
    if (!parsed.success) {
      const err = formatZodError(parsed.error);
      res.status(400).json({ error: err.message, issues: err.issues, code: 'VALIDATION_ERROR' });
      return;
    }
    res.json(memory.saveFact(parsed.data.key, parsed.data.value, parsed.data.category ?? 'fact', 'api'));
  });

  app.delete('/api/memory/facts/:key', requireAuth, rateLimitApi, (req: Request, res: Response) => {
    const parsed = factKeySchema.safeParse(req.params.key);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error).message, code: 'VALIDATION_ERROR' });
      return;
    }
    res.json({ deleted: memory.deleteFact(parsed.data) });
  });

  app.post('/api/memory/notes', requireAuth, rateLimitApi, (req: Request, res: Response) => {
    const parsed = noteCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      const err = formatZodError(parsed.error);
      res.status(400).json({ error: err.message, issues: err.issues, code: 'VALIDATION_ERROR' });
      return;
    }
    res.json(memory.addNote(parsed.data.text));
  });

  app.delete('/api/memory/notes/:id', requireAuth, rateLimitApi, (req: Request, res: Response) => {
    const idParsed = positiveIntIdSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'Valid positive integer note ID is required.' });
      return;
    }
    res.json({ deleted: memory.deleteNote(idParsed.data) });
  });

  app.post('/api/memory/reminders', requireAuth, rateLimitApi, (req: Request, res: Response) => {
    const parsed = reminderCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      const err = formatZodError(parsed.error);
      res.status(400).json({ error: err.message, issues: err.issues, code: 'VALIDATION_ERROR' });
      return;
    }
    res.status(201).json(memory.addReminder(parsed.data.text, parsed.data.whenAt, Boolean(parsed.data.isAlarm)));
  });

  app.delete('/api/memory/reminders/:id', requireAuth, rateLimitApi, (req: Request, res: Response) => {
    const idParsed = positiveIntIdSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'Valid positive integer reminder ID is required.' });
      return;
    }
    res.json({ deleted: memory.deleteReminder(idParsed.data) });
  });

  app.get('/api/memory/timers', requireAuth, rateLimitApi, (_req: Request, res: Response) => {
    res.json({ schemaVersion: 1, timers: memory.listTimers() });
  });

  app.post('/api/memory/timers', requireAuth, rateLimitApi, (req: Request, res: Response) => {
    const parsed = timerCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      const err = formatZodError(parsed.error);
      res.status(400).json({ error: err.message, issues: err.issues, code: 'VALIDATION_ERROR' });
      return;
    }
    const label = parsed.data.label || `Timer (${parsed.data.seconds}s)`;
    res.status(201).json(memory.addTimer(label, parsed.data.seconds));
  });

  app.delete('/api/memory/timers/:id', requireAuth, rateLimitApi, (req: Request, res: Response) => {
    const idParsed = positiveIntIdSchema.safeParse(req.params.id);
    if (!idParsed.success) {
      res.status(400).json({ error: 'Valid positive integer timer ID is required.' });
      return;
    }
    res.json({ deleted: memory.cancelTimer(idParsed.data) });
  });

  function canAccessConversation(req: Request, conversationId: string): boolean {
    const owner = memory.repo.getConversationOwner(conversationId);
    if (!owner) return true;
    const principal = req.principal;
    if (!principal) return false;
    if (principal.kind === 'shared' || principal.kind === 'dev_anonymous') return true;
    return owner === principal.id;
  }

  app.get('/api/conversations/:conversationId/history', requireAuth, rateLimitApi, (req: Request, res: Response) => {
    const convParsed = conversationIdSchema.safeParse(req.params.conversationId);
    if (!convParsed.success) {
      res.status(400).json({ error: 'Invalid conversation ID.', code: 'VALIDATION_ERROR' });
      return;
    }
    if (!canAccessConversation(req, convParsed.data)) {
      res.status(403).json({ error: 'Not authorized to access this conversation.', code: 'FORBIDDEN' });
      return;
    }
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
    res.json({
      schemaVersion: 1,
      conversationId: convParsed.data,
      turns: memory.getRecentTurns(convParsed.data, limit),
      summary: memory.getSummary(convParsed.data),
    });
  });

  app.post('/api/conversations/:conversationId/summary', requireAuth, rateLimitApi, (req: Request, res: Response) => {
    const convParsed = conversationIdSchema.safeParse(req.params.conversationId);
    if (!convParsed.success) {
      res.status(400).json({ error: 'Invalid conversation ID.', code: 'VALIDATION_ERROR' });
      return;
    }
    if (!canAccessConversation(req, convParsed.data)) {
      res.status(403).json({ error: 'Not authorized to update this conversation.', code: 'FORBIDDEN' });
      return;
    }
    const bodyParsed = conversationSummaryCreateSchema.safeParse(req.body);
    if (!bodyParsed.success) {
      res.status(400).json({ error: formatZodError(bodyParsed.error).message, code: 'VALIDATION_ERROR' });
      return;
    }
    memory.repo.setConversationOwner(convParsed.data, getPrincipalId(req));
    const count = bodyParsed.data.turnCount ?? memory.getRecentTurns(convParsed.data, 50).length;
    res.json(memory.saveSummary(convParsed.data, bodyParsed.data.summary, count));
  });

  app.delete('/api/conversations/:conversationId', requireAuth, rateLimitApi, (req: Request, res: Response) => {
    const convParsed = conversationIdSchema.safeParse(req.params.conversationId);
    if (!convParsed.success) {
      res.status(400).json({ error: 'Invalid conversation ID.', code: 'VALIDATION_ERROR' });
      return;
    }
    if (!canAccessConversation(req, convParsed.data)) {
      res.status(403).json({ error: 'Not authorized to delete this conversation.', code: 'FORBIDDEN' });
      return;
    }
    res.json({ deletedTurns: memory.clearConversation(convParsed.data) });
  });

  app.delete('/api/memory/unknown', requireAuth, rateLimitApi, (_req: Request, res: Response) => {
    memory.clearUnknown();
    res.json({ cleared: true });
  });

  app.delete('/api/memory', requireAuth, rateLimitApi, (_req: Request, res: Response) => {
    memory.clearAll();
    res.json({ cleared: true });
  });

  app.get('/api/audit', requireAuth, rateLimitApi, (req: Request, res: Response) => {
    const parsed = auditQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error).message, code: 'VALIDATION_ERROR' });
      return;
    }
    res.json({ schemaVersion: 1, entries: memory.listAudit(parsed.data.limit ?? 50) });
  });

  // ---------------------------------------------------------------------------
  // Observability & Execution Tracing (authenticated, redacted)
  // ---------------------------------------------------------------------------
  app.get('/api/observability/metrics', requireAuth, rateLimitApi, (_req: Request, res: Response) => {
    res.json({
      schemaVersion: 1,
      metrics: observability.getMetrics(),
      llmUsage: providers.getUsageStats(),
      harnessPolicy: harness.getPolicy(),
    });
  });

  app.get('/api/observability/traces', requireAuth, rateLimitApi, (req: Request, res: Response) => {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const taskId = typeof req.query.taskId === 'string' ? req.query.taskId.trim() : undefined;
    const isAdmin = req.principal?.kind === 'shared' || req.principal?.kind === 'dev_anonymous';
    res.json({
      schemaVersion: 1,
      traces: observability.getTraces({
        limit,
        taskId: taskId || undefined,
        principalId: isAdmin ? undefined : getPrincipalId(req),
      }),
    });
  });

  app.get('/api/observability/usage', requireAuth, rateLimitApi, (_req: Request, res: Response) => {
    res.json({
      schemaVersion: 1,
      usage: usageMonitor.getReport(),
    });
  });

  app.post('/api/observability/usage/preferences', requireAuth, rateLimitApi, (req: Request, res: Response) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const updated = usageMonitor.updatePreferences({
      enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
      thresholds: Array.isArray(body.thresholds) ? (body.thresholds as number[]) : undefined,
      notifyOnRateLimit: typeof body.notifyOnRateLimit === 'boolean' ? body.notifyOnRateLimit : undefined,
      notifyOnFallback: typeof body.notifyOnFallback === 'boolean' ? body.notifyOnFallback : undefined,
      notifyOnUnavailable: typeof body.notifyOnUnavailable === 'boolean' ? body.notifyOnUnavailable : undefined,
    });
    res.json({ schemaVersion: 1, preferences: updated });
  });

  app.post('/api/observability/usage/alerts/:id/ack', requireAuth, rateLimitApi, (req: Request, res: Response) => {
    const acked = usageMonitor.acknowledgeAlert(String(req.params.id));
    if (!acked) {
      res.status(404).json({ error: 'Alert not found.', code: 'NOT_FOUND', requestId: req.requestId });
      return;
    }
    res.json({ schemaVersion: 1, acknowledged: true });
  });

  // Safe JSON error handler for malformed JSON bodies or unexpected throws
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.parse.failed') {
      res.status(400).json({
        error: 'Malformed JSON request body.',
        code: 'INVALID_JSON',
        requestId: req.requestId,
      });
      return;
    }
    log.error('http.unhandled_error', {
      requestId: req.requestId,
      path: req.path,
      method: req.method,
      name: err instanceof Error ? err.name : 'unknown',
    });
    res.status(500).json({
      error: 'Internal server error.',
      code: 'INTERNAL_ERROR',
      requestId: req.requestId,
    });
  });

  return { app, config, memory, devices, tools, orchestrator, harness, observability, usageMonitor, confirmations, providers };
}
