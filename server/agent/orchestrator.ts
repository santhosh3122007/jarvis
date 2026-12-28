import crypto from 'node:crypto';
import type { ConversationTurn, PendingSlot } from '../../src/shared/types.js';
import type { DeviceRegistry } from '../devices/registry.js';
import type { Logger } from '../logger.js';
import type { MemoryService } from '../memory/memoryService.js';
import { ObservabilityTracker } from '../observability/tracer.js';
import type { ToolRegistry } from '../tools/registry.js';
import type { ConfirmationManager } from './confirmations.js';
import { AgentHarness, type InjectionScanResult } from './harness.js';
import type { AgentPlanner } from './planner.js';
import type { AgentTask, TaskStep } from './types.js';

export class AgentOrchestrator {
  private readonly tasks = new Map<string, AgentTask>();
  private readonly traceByTask = new Map<string, string>();
  private readonly cancelledTasks = new Set<string>();
  private readonly planner: AgentPlanner;
  private readonly tools: ToolRegistry;
  private readonly memory: MemoryService;
  private readonly devices: DeviceRegistry;
  private readonly confirmations: ConfirmationManager;
  public readonly observability: ObservabilityTracker;
  public readonly harness: AgentHarness;
  private readonly defaultCity: string;
  private readonly logger?: Logger;

  constructor(options: {
    planner: AgentPlanner;
    tools: ToolRegistry;
    memory: MemoryService;
    devices: DeviceRegistry;
    confirmations: ConfirmationManager;
    defaultCity: string;
    observability?: ObservabilityTracker;
    harness?: AgentHarness;
    logger?: Logger;
  }) {
    this.planner = options.planner;
    this.tools = options.tools;
    this.memory = options.memory;
    this.devices = options.devices;
    this.confirmations = options.confirmations;
    this.defaultCity = options.defaultCity;
    this.logger = options.logger;
    this.observability = options.observability ?? new ObservabilityTracker();
    this.harness =
      options.harness ??
      new AgentHarness({
        tools: options.tools,
        memory: options.memory,
        devices: options.devices,
        observability: this.observability,
        logger: options.logger,
      });
  }

  public getTask(taskId: string, principalId: string): AgentTask | null {
    const task = this.tasks.get(taskId) ?? this.memory.repo.getTask(taskId);
    if (!task || task.principalId !== principalId) return null;
    this.tasks.set(task.id, task);
    return task;
  }

  public listTasks(principalId: string, limit = 25): AgentTask[] {
    return this.memory.repo.listTasks(principalId, limit);
  }

  public cancelTask(
    taskId: string,
    principalId: string,
    reason = 'Cancelled by user.'
  ): { ok: true; task: AgentTask } | { ok: false; statusCode: number; message: string } {
    const task = this.getTask(taskId, principalId);
    if (!task) {
      return { ok: false, statusCode: 404, message: 'Task not found.' };
    }
    if (task.status === 'completed' || task.status === 'cancelled' || task.status === 'failed') {
      return { ok: false, statusCode: 409, message: `Task cannot be cancelled from status "${task.status}".` };
    }
    this.cancelledTasks.add(task.id);
    const now = new Date().toISOString();
    for (const step of task.steps) {
      if (
        step.status === 'pending' ||
        step.status === 'running' ||
        step.status === 'awaiting_confirmation' ||
        step.status === 'awaiting_device'
      ) {
        step.status = 'cancelled';
        step.error = reason;
        step.updatedAt = now;
      }
    }
    this.confirmations.cancelForTask(task.id, reason);
    task.status = 'cancelled';
    task.reply = `Task cancelled: ${reason}`;
    task.updatedAt = now;
    this.memory.repo.upsertTask(task);
    this.observability.recordTaskOutcome(task.status);
    this.memory.recordAudit({
      event: 'agent.task.cancelled',
      principalId,
      taskId: task.id,
      outcome: 'ok',
      detail: reason,
    });
    return { ok: true, task };
  }

  private buildConfirmationPrompt(toolName: string, args: Record<string, unknown>): string {
    if (toolName === 'make_phone_call') {
      return `Confirm phone call to ${String(args.contact || 'unknown')}?`;
    }
    if (toolName === 'send_sms') {
      return `Confirm SMS to ${String(args.contact || 'unknown')}: "${String(args.message || '')}"?`;
    }
    if (toolName === 'send_whatsapp_message') {
      return `Confirm WhatsApp message to ${String(args.contact || 'unknown')}: "${String(args.message || '')}"?`;
    }
    return `Confirm sensitive action "${toolName}"?`;
  }

  private refreshTaskStatus(task: AgentTask): void {
    const now = new Date().toISOString();
    task.updatedAt = now;

    if (task.pendingSlot) {
      task.status = 'awaiting_clarification';
      return;
    }
    if (task.steps.length === 0) {
      task.status =
        task.source === 'fallback' && task.reply.startsWith('AI provider unavailable')
          ? 'failed'
          : 'completed';
      return;
    }
    if (task.steps.some((s) => s.status === 'failed')) {
      task.status = 'failed';
      return;
    }
    if (task.steps.some((s) => s.status === 'awaiting_confirmation')) {
      task.status = 'awaiting_confirmation';
      return;
    }
    if (task.steps.some((s) => s.status === 'awaiting_device')) {
      task.status = 'awaiting_device';
      return;
    }
    if (task.steps.every((s) => s.status === 'cancelled' || s.status === 'skipped')) {
      task.status = 'cancelled';
      return;
    }
    if (task.steps.every((s) => s.status === 'completed')) {
      task.status = 'completed';
      return;
    }
    task.status = 'pending';
  }

  private composeReplyFromTask(task: AgentTask, baseReply: string): string {
    if (task.steps.length === 0) return baseReply;

    const executedSummaries = task.steps
      .filter((s) => s.status === 'completed' && s.result?.summary)
      .map((s) => s.result!.summary);

    const waitingConfirm = task.steps.find((s) => s.status === 'awaiting_confirmation');
    if (waitingConfirm) {
      return this.buildConfirmationPrompt(waitingConfirm.toolName, waitingConfirm.args);
    }

    const failedStep = task.steps.find((s) => s.status === 'failed');
    if (failedStep) {
      return failedStep.result?.summary || failedStep.error || `Step "${failedStep.toolName}" failed.`;
    }

    const waitingDevice = task.steps.find((s) => s.status === 'awaiting_device');
    if (waitingDevice) {
      return waitingDevice.result?.summary || baseReply;
    }

    if (executedSummaries.length > 0) {
      return executedSummaries.join(' ');
    }

    return baseReply;
  }

  public async runTask(input: {
    principalId: string;
    conversationId: string;
    message: string;
    locale?: string;
    confidenceThreshold?: number;
    pendingSlot?: PendingSlot;
    history?: ConversationTurn[];
    deviceId?: string;
    autoExecuteSafeTools?: boolean;
    requestId?: string;
  }): Promise<AgentTask> {
    const taskStartMs = Date.now();
    const traceId = this.observability.newTraceId();
    const autoExecute = input.autoExecuteSafeTools ?? true;

    // Track session owner for isolation across unrelated devices
    this.memory.repo.setConversationOwner(input.conversationId, input.principalId);

    const injectionScan = this.harness.scanPromptInjection(input.message);
    if (injectionScan.flagged) {
      this.logger?.warn('harness.prompt_injection_flagged', {
        traceId,
        risk: injectionScan.risk,
        reasons: injectionScan.reasons,
        principalId: input.principalId,
      });
    }

    // Fail closed for high-risk prompt injection before planning or tool execution.
    if (injectionScan.risk === 'high') {
      const now = new Date().toISOString();
      const taskId = `task_${crypto.randomUUID()}`;
      const blockedReason = this.harness.recordBlockedInjection({
        traceId,
        taskId,
        principalId: input.principalId,
        injectionScan,
      });
      const blockedTask: AgentTask = {
        id: taskId,
        principalId: input.principalId,
        conversationId: input.conversationId,
        deviceId: input.deviceId,
        inputMessage: input.message,
        status: 'failed',
        intent: 'blocked_prompt_injection',
        source: 'rule',
        reply: blockedReason,
        steps: [
          {
            id: 'step_1',
            index: 0,
            toolName: 'security_guard',
            args: {},
            reason: 'Fail-closed block for high-risk prompt injection before planning or tool execution.',
            status: 'failed',
            requiresConfirmation: false,
            attempts: 0,
            error: blockedReason,
            updatedAt: now,
          },
        ],
        createdAt: now,
        updatedAt: now,
      };
      this.tasks.set(blockedTask.id, blockedTask);
      this.traceByTask.set(blockedTask.id, traceId);
      this.memory.repo.upsertTask(blockedTask);
      this.memory.recordTurn(input.conversationId, 'user', input.message);
      this.memory.recordTurn(input.conversationId, 'assistant', blockedTask.reply);
      this.observability.recordTaskOutcome(blockedTask.status);
      this.observability.recordSpan({
        traceId,
        kind: 'task',
        name: blockedTask.intent,
        taskId: blockedTask.id,
        principalId: input.principalId,
        durationMs: Date.now() - taskStartMs,
        status: 'blocked',
        attributes: {
          status: blockedTask.status,
          source: blockedTask.source,
          stepCount: blockedTask.steps.length,
          injectionRisk: injectionScan.risk,
        },
      });
      this.memory.recordAudit({
        event: 'agent.task',
        principalId: input.principalId,
        taskId: blockedTask.id,
        outcome: 'denied',
        detail: `intent=${blockedTask.intent} injection=${injectionScan.risk}`,
      });
      return blockedTask;
    }

    const storedHistory =
      input.history && input.history.length > 0
        ? input.history
        : this.memory
            .getRecentTurns(input.conversationId, 10)
            .map((t) => ({ role: t.role, content: t.content }));

    const planStart = Date.now();
    const plan = await this.planner.plan({
      message: input.message,
      locale: input.locale,
      confidenceThreshold: input.confidenceThreshold,
      pendingSlot: input.pendingSlot,
      history: storedHistory,
      conversationId: input.conversationId,
    });
    this.observability.recordSpan({
      traceId,
      kind: 'plan',
      name: `planner:${plan.source}`,
      principalId: input.principalId,
      durationMs: Date.now() - planStart,
      status: 'ok',
      attributes: {
        intent: plan.intent,
        source: plan.source,
        provider: plan.provider ?? null,
        stepCount: plan.steps.length,
        injectionRisk: injectionScan.risk,
      },
    });

    const now = new Date().toISOString();
    const taskId = `task_${crypto.randomUUID()}`;
    const boundedSteps = this.harness.enforceMaxSteps(plan.steps, traceId, input.principalId, taskId);
    const steps: TaskStep[] = boundedSteps.map((planned, index) => {
      const def = this.tools.get(planned.toolName);
      return {
        id: `step_${index + 1}`,
        index,
        toolName: planned.toolName,
        args: planned.args,
        reason: planned.reason,
        status: 'pending',
        requiresConfirmation: Boolean(def?.requiresConfirmation),
        attempts: 0,
        updatedAt: now,
      };
    });

    const safePlanReply = this.harness.sanitizeOutput(plan.reply).text;
    const task: AgentTask = {
      id: taskId,
      principalId: input.principalId,
      conversationId: input.conversationId,
      deviceId: input.deviceId,
      inputMessage: input.message,
      status: 'running',
      intent: plan.intent,
      confidence: plan.confidence,
      source: plan.source,
      provider: plan.provider,
      reply: safePlanReply,
      steps,
      pendingSlot: plan.pendingSlot,
      legacyAction: plan.legacyAction,
      legacyActionData: plan.legacyActionData,
      createdAt: now,
      updatedAt: now,
    };

    this.tasks.set(task.id, task);
    this.traceByTask.set(task.id, traceId);

    // Execute loop through the dedicated AgentHarness
    if (autoExecute) {
      await this.executeRemainingSteps(task, traceId, injectionScan, input.requestId);
    }

    this.refreshTaskStatus(task);
    task.reply = this.harness.sanitizeOutput(this.composeReplyFromTask(task, safePlanReply)).text;
    this.memory.repo.upsertTask(task);

    // Save short-term conversation context (never dumps tool secrets)
    this.memory.recordTurn(input.conversationId, 'user', input.message);
    this.memory.recordTurn(input.conversationId, 'assistant', task.reply);

    this.observability.recordTaskOutcome(task.status);
    this.observability.recordSpan({
      traceId,
      kind: 'task',
      name: task.intent,
      taskId: task.id,
      principalId: input.principalId,
      durationMs: Date.now() - taskStartMs,
      status:
        task.status === 'failed'
          ? 'failed'
          : task.status === 'awaiting_confirmation' || task.status === 'awaiting_device'
          ? 'pending'
          : 'ok',
      attributes: {
        status: task.status,
        source: task.source,
        stepCount: task.steps.length,
        injectionRisk: injectionScan.risk,
      },
    });

    this.memory.recordAudit({
      event: 'agent.task',
      principalId: input.principalId,
      taskId: task.id,
      outcome: task.status === 'failed' ? 'failed' : task.status === 'awaiting_confirmation' ? 'pending' : 'ok',
      detail: `intent=${task.intent} source=${task.source} steps=${task.steps.length} injection=${injectionScan.risk}`,
    });

    this.logger?.info('agent.task.completed', {
      requestId: input.requestId,
      traceId,
      taskId: task.id,
      status: task.status,
      intent: task.intent,
      source: task.source,
      stepCount: task.steps.length,
    });

    return task;
  }

  private async executeRemainingSteps(
    task: AgentTask,
    traceId: string,
    injectionScan: InjectionScanResult = { flagged: false, risk: 'none', reasons: [] },
    requestId?: string
  ): Promise<void> {
    for (const step of task.steps) {
      if (step.status !== 'pending') continue;
      if (this.cancelledTasks.has(task.id)) break;

      const authz = this.harness.authorizeStep({
        traceId,
        task,
        step,
        injectionScan,
      });
      if (!authz.allowed) {
        step.status = 'failed';
        step.error = authz.reason;
        step.updatedAt = new Date().toISOString();
        break;
      }
      step.args = authz.normalizedArgs;

      if (authz.requiresConfirmation && !step.confirmationId) {
        const prompt = this.buildConfirmationPrompt(step.toolName, step.args);
        const confirmation = this.confirmations.create({
          taskId: task.id,
          stepId: step.id,
          principalId: task.principalId,
          toolName: step.toolName,
          args: step.args,
          prompt,
        });
        step.status = 'awaiting_confirmation';
        step.confirmationId = confirmation.id;
        step.updatedAt = new Date().toISOString();
        break;
      }

      const result = await this.harness.executeStep({
        traceId,
        task,
        step,
        defaultCity: this.defaultCity,
        requestId,
        isCancelled: () => this.cancelledTasks.has(task.id),
      });
      step.result = result;
      step.updatedAt = new Date().toISOString();

      if (result.status === 'awaiting_device') {
        step.status = 'awaiting_device';
        break;
      }
      if (!result.ok || result.status === 'failed') {
        step.status = 'failed';
        step.error = result.error || result.summary;
        break;
      }
      step.status = 'completed';
    }
  }

  public async handleConfirmationDecision(
    confirmationId: string,
    principalId: string,
    approved: boolean,
    reason?: string,
    requestId?: string
  ): Promise<
    | { ok: true; task: AgentTask }
    | { ok: false; statusCode: number; code: string; message: string }
  > {
    const resolved = this.confirmations.resolve(confirmationId, principalId, approved, reason);
    if (!resolved.ok) {
      const statusCode =
        resolved.code === 'NOT_FOUND'
          ? 404
          : resolved.code === 'FORBIDDEN'
          ? 403
          : resolved.code === 'EXPIRED'
          ? 410
          : 409;
      return { ok: false, statusCode, code: resolved.code, message: resolved.message };
    }

    const task = this.getTask(resolved.record.taskId, principalId);
    if (!task) {
      return { ok: false, statusCode: 404, code: 'TASK_NOT_FOUND', message: 'Associated task not found.' };
    }

    const step = task.steps.find((s) => s.id === resolved.record.stepId);
    if (!step) {
      return { ok: false, statusCode: 404, code: 'STEP_NOT_FOUND', message: 'Associated step not found.' };
    }

    const traceId = this.traceByTask.get(task.id) ?? this.observability.newTraceId();
    this.observability.recordSpan({
      traceId,
      kind: 'confirmation',
      name: step.toolName,
      taskId: task.id,
      stepId: step.id,
      principalId,
      durationMs: 0,
      status: approved ? 'ok' : 'blocked',
      attributes: { approved },
    });

    if (!approved) {
      step.status = 'cancelled';
      step.error = reason || 'Cancelled by user.';
      step.updatedAt = new Date().toISOString();
      for (const s of task.steps) {
        if (s.index > step.index && s.status === 'pending') {
          s.status = 'skipped';
          s.updatedAt = new Date().toISOString();
        }
      }
      this.refreshTaskStatus(task);
      task.reply = `Action cancelled: ${step.toolName}.`;
      this.memory.repo.upsertTask(task);
      this.memory.recordAudit({
        event: 'confirmation.rejected',
        principalId,
        taskId: task.id,
        toolName: step.toolName,
        outcome: 'denied',
        detail: reason || 'user_rejected',
      });
      return { ok: true, task };
    }

    // Approved: execute this step (with confirmationId already attached) and any subsequent pending steps
    step.status = 'pending';
    await this.executeRemainingSteps(task, traceId, undefined, requestId);
    this.refreshTaskStatus(task);
    task.reply = this.harness.sanitizeOutput(this.composeReplyFromTask(task, task.reply)).text;
    this.memory.repo.upsertTask(task);

    this.memory.recordAudit({
      event: 'confirmation.approved',
      principalId,
      taskId: task.id,
      toolName: step.toolName,
      outcome: task.status === 'failed' ? 'failed' : 'ok',
    });

    return { ok: true, task };
  }

  public recordDeviceToolResult(input: {
    taskId: string;
    stepId: string;
    deviceId: string;
    principalId: string;
    success: boolean;
    output?: Record<string, unknown>;
    error?: string;
    verified?: boolean;
    verificationDetail?: string;
  }): { ok: true; task: AgentTask } | { ok: false; statusCode: number; message: string } {
    const task = this.getTask(input.taskId, input.principalId);
    if (!task) {
      return { ok: false, statusCode: 404, message: 'Task not found.' };
    }
    if (task.deviceId && task.deviceId !== input.deviceId) {
      return { ok: false, statusCode: 403, message: 'Device ID does not match the task target device.' };
    }
    const step = task.steps.find((s) => s.id === input.stepId);
    if (!step) {
      return { ok: false, statusCode: 404, message: 'Step not found.' };
    }
    if (step.status !== 'awaiting_device') {
      return {
        ok: false,
        statusCode: 409,
        message: `Step is not awaiting device execution (status: ${step.status}).`,
      };
    }

    const verified = input.verified ?? input.success;
    const stepOk = input.success && verified;
    step.status = stepOk ? 'completed' : 'failed';
    step.error = input.error;
    step.result = {
      ok: stepOk,
      status: stepOk ? 'executed' : 'failed',
      summary: stepOk
        ? `Android device "${input.deviceId}" completed "${step.toolName}" (verified).`
        : `Android device "${input.deviceId}" failed or could not verify "${step.toolName}": ${input.error || input.verificationDetail || 'Unverified outcome'}.`,
      data: input.output,
      error: input.error,
      verification: {
        verified,
        detail:
          input.verificationDetail ||
          (stepOk ? 'Confirmed by Android client.' : 'Not verified on Android client.'),
      },
    };
    step.updatedAt = new Date().toISOString();

    const traceId = this.traceByTask.get(task.id) ?? this.observability.newTraceId();
    this.observability.recordSpan({
      traceId,
      kind: 'device_callback',
      name: step.toolName,
      taskId: task.id,
      stepId: step.id,
      principalId: input.principalId,
      durationMs: 0,
      status: stepOk ? 'ok' : 'failed',
      attributes: { deviceId: input.deviceId, success: input.success, verified },
    });

    // Multi-step progression fix: if step succeeded & next step requires confirmation,
    // synchronously create the confirmation and advance to awaiting_confirmation!
    if (stepOk) {
      const nextStep = task.steps.find((s) => s.index > step.index && s.status === 'pending');
      if (nextStep) {
        const validation = this.tools.validateArgs(nextStep.toolName, nextStep.args);
        if (!validation.ok) {
          nextStep.status = 'failed';
          nextStep.error = validation.error;
          nextStep.updatedAt = new Date().toISOString();
        } else {
          nextStep.args = validation.args;
          if (nextStep.requiresConfirmation && !nextStep.confirmationId) {
            const prompt = this.buildConfirmationPrompt(nextStep.toolName, nextStep.args);
            const confirmation = this.confirmations.create({
              taskId: task.id,
              stepId: nextStep.id,
              principalId: task.principalId,
              toolName: nextStep.toolName,
              args: nextStep.args,
              prompt,
            });
            nextStep.status = 'awaiting_confirmation';
            nextStep.confirmationId = confirmation.id;
            nextStep.updatedAt = new Date().toISOString();
          }
        }
      }
    }

    this.refreshTaskStatus(task);
    task.reply = this.harness.sanitizeOutput(this.composeReplyFromTask(task, step.result.summary)).text;
    this.memory.repo.upsertTask(task);
    this.observability.recordTaskOutcome(task.status);
    return { ok: true, task };
  }

  /**
   * Optional async continuation after recordDeviceToolResult if the next pending step
   * does NOT require confirmation (e.g., auto-executable server follow-up).
   */
  public async advancePendingStepsIfReady(taskId: string, principalId: string, requestId?: string): Promise<AgentTask | null> {
    const task = this.getTask(taskId, principalId);
    if (!task || task.status !== 'pending') return task;
    const traceId = this.traceByTask.get(task.id) ?? this.observability.newTraceId();
    await this.executeRemainingSteps(task, traceId, undefined, requestId);
    this.refreshTaskStatus(task);
    task.reply = this.harness.sanitizeOutput(this.composeReplyFromTask(task, task.reply)).text;
    this.memory.repo.upsertTask(task);
    return task;
  }
}
