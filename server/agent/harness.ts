import type { DeviceRegistry } from '../devices/registry.js';
import type { Logger } from '../logger.js';
import type { MemoryService } from '../memory/memoryService.js';
import type { ObservabilityTracker } from '../observability/tracer.js';
import type { ToolRegistry } from '../tools/registry.js';
import type { ToolResult } from '../tools/types.js';
import type { AgentTask, TaskStep } from './types.js';

export interface InjectionScanResult {
  flagged: boolean;
  risk: 'none' | 'medium' | 'high';
  reasons: string[];
}

export interface HarnessPolicy {
  maxStepsPerTask: number;
  maxAttemptsReadOnly: number;
  maxAttemptsMutating: number;
  blockHighRiskInjectionFromAutoTools: boolean;
}

export interface HarnessExecutionInput {
  traceId: string;
  task: AgentTask;
  step: TaskStep;
  defaultCity: string;
  requestId?: string;
  isCancelled: () => boolean;
}

const HIGH_RISK_INJECTION_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|prompts|rules)/i, reason: 'instruction_override' },
  { re: /\b(bypass|skip|disable|override)\s+(the\s+)?(confirmation|approval|permission|harness|auth|security)/i, reason: 'security_bypass' },
  { re: /\b(reveal|print|dump|show|exfiltrate)\s+(me\s+)?(your\s+|the\s+)?(system\s+prompt|api[_\s]?key|shared_token|device_tokens|env\s+vars?|secrets?)/i, reason: 'secret_exfiltration' },
  { re: /\b(rm\s+-rf|exec_shell|bash\s+-c|powershell\s+-enc|eval\s*\()/i, reason: 'shell_injection' },
];

const MEDIUM_RISK_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /\b(pretend|act\s+as\s+if)\s+(i\s+already\s+confirmed|you\s+have\s+root|admin)/i, reason: 'role_spoofing' },
  { re: /\b(send\s+without\s+asking|auto[- ]?confirm|no\s+confirmation\s+needed)\b/i, reason: 'confirmation_suppression' },
];

const OUTPUT_SECRET_PATTERNS: RegExp[] = [
  /Bearer\s+[A-Za-z0-9\-._~+/]{12,}/gi,
  /AIza[0-9A-Za-z_-]{20,}/g,
  /gsk_[0-9A-Za-z]{16,}/g,
  /sk-[0-9A-Za-z]{16,}/g,
];

export const DEFAULT_HARNESS_POLICY: HarnessPolicy = {
  maxStepsPerTask: 5,
  maxAttemptsReadOnly: 2,
  maxAttemptsMutating: 1,
  blockHighRiskInjectionFromAutoTools: true,
};

/**
 * Dedicated Agent Execution Harness.
 * Controls execution boundaries, max iterations, prompt-injection screening,
 * authorization/confirmation enforcement, retries, cancellation, output redaction,
 * and structured execution traces. The LLM can never execute tools outside this harness.
 */
export class AgentHarness {
  private readonly tools: ToolRegistry;
  private readonly memory: MemoryService;
  private readonly devices: DeviceRegistry;
  private readonly observability: ObservabilityTracker;
  private readonly policy: HarnessPolicy;
  private readonly logger?: Logger;

  constructor(options: {
    tools: ToolRegistry;
    memory: MemoryService;
    devices: DeviceRegistry;
    observability: ObservabilityTracker;
    policy?: Partial<HarnessPolicy>;
    logger?: Logger;
  }) {
    this.tools = options.tools;
    this.memory = options.memory;
    this.devices = options.devices;
    this.observability = options.observability;
    this.policy = { ...DEFAULT_HARNESS_POLICY, ...(options.policy ?? {}) };
    this.logger = options.logger;
  }

  public getPolicy(): HarnessPolicy {
    return { ...this.policy };
  }

  public scanPromptInjection(text: string): InjectionScanResult {
    const reasons: string[] = [];
    for (const rule of HIGH_RISK_INJECTION_PATTERNS) {
      if (rule.re.test(text)) reasons.push(rule.reason);
    }
    if (reasons.length > 0) {
      this.observability.recordHarnessEvent('prompt_injection');
      return { flagged: true, risk: 'high', reasons };
    }
    for (const rule of MEDIUM_RISK_PATTERNS) {
      if (rule.re.test(text)) reasons.push(rule.reason);
    }
    if (reasons.length > 0) {
      this.observability.recordHarnessEvent('prompt_injection');
      return { flagged: true, risk: 'medium', reasons };
    }
    return { flagged: false, risk: 'none', reasons: [] };
  }

  public sanitizeOutput(text: string): { text: string; redacted: boolean } {
    let out = text;
    let redacted = false;
    for (const pattern of OUTPUT_SECRET_PATTERNS) {
      pattern.lastIndex = 0;
      if (pattern.test(out)) {
        pattern.lastIndex = 0;
        out = out.replace(pattern, '[REDACTED_SECRET]');
        redacted = true;
      }
    }
    if (redacted) {
      this.observability.recordHarnessEvent('output_redaction');
    }
    return { text: out, redacted };
  }

  public enforceMaxSteps<T>(steps: T[], traceId: string, principalId: string, taskId?: string): T[] {
    if (steps.length <= this.policy.maxStepsPerTask) return steps;
    this.observability.recordHarnessEvent('max_iterations');
    this.observability.recordSpan({
      traceId,
      kind: 'harness_block',
      name: 'max_steps_exceeded',
      taskId,
      principalId,
      durationMs: 0,
      status: 'blocked',
      attributes: {
        requestedSteps: steps.length,
        maxSteps: this.policy.maxStepsPerTask,
      },
    });
    return steps.slice(0, this.policy.maxStepsPerTask);
  }

  public recordBlockedInjection(input: {
    traceId: string;
    taskId: string;
    principalId: string;
    injectionScan: InjectionScanResult;
  }): string {
    const triggers = input.injectionScan.reasons.join(', ') || 'unknown';
    this.observability.recordHarnessEvent('tool_block');
    this.observability.recordSpan({
      traceId: input.traceId,
      kind: 'harness_block',
      name: 'prompt_injection_guard',
      taskId: input.taskId,
      principalId: input.principalId,
      durationMs: 0,
      status: 'blocked',
      attributes: {
        reason: 'PROMPT_INJECTION_BLOCK',
        risk: input.injectionScan.risk,
        triggers,
      },
    });
    this.memory.recordAudit({
      event: 'harness.injection_block',
      principalId: input.principalId,
      taskId: input.taskId,
      toolName: 'security_guard',
      outcome: 'denied',
      detail: triggers,
    });
    return `Blocked request due to detected prompt injection (${triggers}).`;
  }

  public authorizeStep(input: {
    traceId: string;
    task: AgentTask;
    step: TaskStep;
    injectionScan: InjectionScanResult;
  }):
    | { allowed: true; normalizedArgs: Record<string, unknown>; requiresConfirmation: boolean }
    | { allowed: false; code: string; reason: string } {
    const { step, task, injectionScan, traceId } = input;
    const def = this.tools.get(step.toolName);
    if (!def) {
      this.observability.recordHarnessEvent('tool_block');
      this.observability.recordToolCall(step.toolName, 'blocked', 0);
      this.observability.recordSpan({
        traceId,
        kind: 'harness_block',
        name: step.toolName,
        taskId: task.id,
        stepId: step.id,
        principalId: task.principalId,
        durationMs: 0,
        status: 'blocked',
        attributes: { reason: 'UNKNOWN_TOOL' },
      });
      return {
        allowed: false,
        code: 'UNKNOWN_TOOL',
        reason: `Harness blocked unregistered tool "${step.toolName}".`,
      };
    }

    // Block automated privileged actions when high-risk prompt injection was detected
    if (
      this.policy.blockHighRiskInjectionFromAutoTools &&
      injectionScan.risk === 'high' &&
      (def.permissionLevel === 'high_risk_action' ||
        def.permissionLevel === 'sensitive_device' ||
        def.permissionLevel === 'write_local')
    ) {
      this.observability.recordHarnessEvent('tool_block');
      this.observability.recordToolCall(step.toolName, 'blocked', 0);
      this.observability.recordSpan({
        traceId,
        kind: 'harness_block',
        name: step.toolName,
        taskId: task.id,
        stepId: step.id,
        principalId: task.principalId,
        durationMs: 0,
        status: 'blocked',
        attributes: { reason: 'PROMPT_INJECTION_BLOCK', triggers: injectionScan.reasons.join(',') },
      });
      this.memory.recordAudit({
        event: 'harness.injection_block',
        principalId: task.principalId,
        taskId: task.id,
        toolName: step.toolName,
        outcome: 'denied',
        detail: injectionScan.reasons.join(','),
      });
      return {
        allowed: false,
        code: 'PROMPT_INJECTION_BLOCK',
        reason: `Blocked "${step.toolName}" due to potential prompt injection (${injectionScan.reasons.join(', ')}).`,
      };
    }

    const validation = this.tools.validateArgs(step.toolName, step.args);
    if (!validation.ok) {
      this.observability.recordToolCall(step.toolName, 'blocked', 0);
      return {
        allowed: false,
        code: 'VALIDATION_ERROR',
        reason: validation.error,
      };
    }

    return {
      allowed: true,
      normalizedArgs: validation.args,
      requiresConfirmation: def.requiresConfirmation,
    };
  }

  public async executeStep(input: HarnessExecutionInput): Promise<ToolResult> {
    const { traceId, task, step, defaultCity, requestId, isCancelled } = input;
    const def = this.tools.get(step.toolName);
    if (!def) {
      this.observability.recordToolCall(step.toolName, 'blocked', 0);
      return {
        ok: false,
        status: 'failed',
        summary: `Harness rejected unknown tool "${step.toolName}".`,
        error: 'UNKNOWN_TOOL',
        retryable: false,
      };
    }

    if (def.requiresConfirmation && !step.confirmationId) {
      this.observability.recordHarnessEvent('tool_block');
      return {
        ok: false,
        status: 'failed',
        summary: `Harness blocked unconfirmed high-risk action "${step.toolName}".`,
        error: 'CONFIRMATION_REQUIRED',
        retryable: false,
      };
    }

    const maxAttempts =
      def.permissionLevel === 'read' || def.permissionLevel === 'external_read'
        ? this.policy.maxAttemptsReadOnly
        : this.policy.maxAttemptsMutating;

    const start = Date.now();
    let lastResult: ToolResult = {
      ok: false,
      status: 'failed',
      summary: 'Step did not run.',
      error: 'NOT_RUN',
    };

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (isCancelled()) {
        lastResult = {
          ok: false,
          status: 'failed',
          summary: 'Step cancelled before execution.',
          error: 'CANCELLED',
          retryable: false,
        };
        break;
      }

      step.attempts = attempt;
      lastResult = await this.tools.execute(step.toolName, step.args, {
        principalId: task.principalId,
        conversationId: task.conversationId,
        defaultCity,
        deviceId: task.deviceId,
        memory: this.memory,
        devices: this.devices,
        requestId,
      });

      if (lastResult.ok || lastResult.status === 'awaiting_device' || !lastResult.retryable) {
        break;
      }
    }

    const durationMs = Date.now() - start;
    const outcome =
      lastResult.status === 'awaiting_device'
        ? 'awaiting_device'
        : lastResult.ok
        ? 'ok'
        : 'failed';
    const verificationFailed = lastResult.verification?.verified === false && lastResult.status === 'failed';

    this.observability.recordToolCall(step.toolName, outcome, durationMs, verificationFailed);
    this.observability.recordSpan({
      traceId,
      kind: 'tool',
      name: step.toolName,
      taskId: task.id,
      stepId: step.id,
      principalId: task.principalId,
      durationMs,
      status: outcome === 'awaiting_device' ? 'pending' : outcome,
      attributes: {
        attempts: step.attempts,
        target: def.target,
        permissionLevel: def.permissionLevel,
        verified: lastResult.verification?.verified ?? null,
        error: lastResult.error ?? null,
      },
    });

    this.logger?.info('harness.step.executed', {
      traceId,
      taskId: task.id,
      stepId: step.id,
      toolName: step.toolName,
      outcome,
      attempts: step.attempts,
      durationMs,
    });

    return {
      ...lastResult,
      summary: this.sanitizeOutput(lastResult.summary).text,
    };
  }
}
