import crypto from 'node:crypto';

export type SpanKind = 'task' | 'plan' | 'tool' | 'llm' | 'confirmation' | 'device_callback' | 'harness_block';

export interface TraceSpan {
  spanId: string;
  traceId: string;
  parentSpanId?: string;
  kind: SpanKind;
  name: string;
  taskId?: string;
  stepId?: string;
  principalId: string;
  startedAt: string;
  durationMs: number;
  status: 'ok' | 'blocked' | 'failed' | 'pending';
  attributes: Record<string, string | number | boolean | null>;
}

export interface ToolMetricBucket {
  calls: number;
  successes: number;
  failures: number;
  blocked: number;
  awaitingDevice: number;
  verificationFailures: number;
  totalDurationMs: number;
  avgDurationMs: number;
}

export interface ObservabilityMetrics {
  uptimeSec: number;
  tasks: {
    total: number;
    completed: number;
    failed: number;
    cancelled: number;
    awaitingConfirmation: number;
    awaitingDevice: number;
    completionRate: number;
  };
  harness: {
    promptInjectionsDetected: number;
    toolBlocks: number;
    outputRedactions: number;
    maxIterationBlocks: number;
  };
  tools: Record<string, ToolMetricBucket>;
  tracesRetained: number;
}

const SECRET_TEXT_PATTERN = /(Bearer\s+[A-Za-z0-9\-._~+/]+=*|AIza[0-9A-Za-z_-]{20,}|gsk_[0-9A-Za-z]{16,}|sk-[0-9A-Za-z]{16,})/gi;
const SENSITIVE_ATTR_KEY = /(token|secret|password|authorization|api_?key|message|phone|cookie|body)/i;

function sanitizeAttributes(
  raw?: Record<string, string | number | boolean | null>
): Record<string, string | number | boolean | null> {
  if (!raw) return {};
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (SENSITIVE_ATTR_KEY.test(k)) {
      out[k] = '[REDACTED]';
    } else if (typeof v === 'string') {
      out[k] = v.replace(SECRET_TEXT_PATTERN, '[REDACTED]').slice(0, 240);
    } else {
      out[k] = v;
    }
  }
  return out;
}

/**
 * In-process structured execution tracer & metrics collector.
 * Strictly redacts credentials, tokens, API keys, and private message contents.
 * Compatible with external exporters (LangSmith / Arize Phoenix / OTLP) via getTraces().
 */
export class ObservabilityTracker {
  private readonly maxSpans: number;
  private readonly startedAtMs = Date.now();
  private spans: TraceSpan[] = [];

  private readonly taskCounters = {
    total: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
    awaitingConfirmation: 0,
    awaitingDevice: 0,
  };

  private readonly harnessCounters = {
    promptInjectionsDetected: 0,
    toolBlocks: 0,
    outputRedactions: 0,
    maxIterationBlocks: 0,
  };

  private readonly toolBuckets = new Map<string, Omit<ToolMetricBucket, 'avgDurationMs'>>();

  constructor(maxSpans = 500) {
    this.maxSpans = maxSpans;
  }

  public newTraceId(): string {
    return `tr_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  }

  public recordSpan(input: {
    traceId: string;
    parentSpanId?: string;
    kind: SpanKind;
    name: string;
    taskId?: string;
    stepId?: string;
    principalId: string;
    durationMs: number;
    status: 'ok' | 'blocked' | 'failed' | 'pending';
    attributes?: Record<string, string | number | boolean | null>;
  }): TraceSpan {
    const span: TraceSpan = {
      spanId: `sp_${crypto.randomUUID().slice(0, 12)}`,
      traceId: input.traceId,
      parentSpanId: input.parentSpanId,
      kind: input.kind,
      name: input.name,
      taskId: input.taskId,
      stepId: input.stepId,
      principalId: input.principalId,
      startedAt: new Date(Date.now() - Math.max(0, input.durationMs)).toISOString(),
      durationMs: Math.max(0, Math.round(input.durationMs)),
      status: input.status,
      attributes: sanitizeAttributes(input.attributes),
    };
    this.spans.unshift(span);
    if (this.spans.length > this.maxSpans) {
      this.spans.length = this.maxSpans;
    }
    return span;
  }

  public recordTaskOutcome(status: string): void {
    this.taskCounters.total++;
    if (status === 'completed') this.taskCounters.completed++;
    else if (status === 'failed') this.taskCounters.failed++;
    else if (status === 'cancelled') this.taskCounters.cancelled++;
    else if (status === 'awaiting_confirmation') this.taskCounters.awaitingConfirmation++;
    else if (status === 'awaiting_device') this.taskCounters.awaitingDevice++;
  }

  public recordHarnessEvent(kind: 'prompt_injection' | 'tool_block' | 'output_redaction' | 'max_iterations'): void {
    if (kind === 'prompt_injection') this.harnessCounters.promptInjectionsDetected++;
    else if (kind === 'tool_block') this.harnessCounters.toolBlocks++;
    else if (kind === 'output_redaction') this.harnessCounters.outputRedactions++;
    else if (kind === 'max_iterations') this.harnessCounters.maxIterationBlocks++;
  }

  public recordToolCall(
    toolName: string,
    outcome: 'ok' | 'failed' | 'blocked' | 'awaiting_device',
    durationMs: number,
    verificationFailed = false
  ): void {
    const bucket = this.toolBuckets.get(toolName) ?? {
      calls: 0,
      successes: 0,
      failures: 0,
      blocked: 0,
      awaitingDevice: 0,
      verificationFailures: 0,
      totalDurationMs: 0,
    };
    bucket.calls++;
    bucket.totalDurationMs += Math.max(0, Math.round(durationMs));
    if (outcome === 'ok') bucket.successes++;
    else if (outcome === 'failed') bucket.failures++;
    else if (outcome === 'blocked') bucket.blocked++;
    else if (outcome === 'awaiting_device') bucket.awaitingDevice++;
    if (verificationFailed) bucket.verificationFailures++;
    this.toolBuckets.set(toolName, bucket);
  }

  public getTraces(options?: { limit?: number; taskId?: string; principalId?: string }): TraceSpan[] {
    const limit = Math.max(1, Math.min(200, options?.limit ?? 50));
    return this.spans
      .filter((s) => {
        if (options?.taskId && s.taskId !== options.taskId) return false;
        if (options?.principalId && s.principalId !== options.principalId) return false;
        return true;
      })
      .slice(0, limit);
  }

  public getMetrics(): ObservabilityMetrics {
    const terminal = this.taskCounters.completed + this.taskCounters.failed;
    const tools: Record<string, ToolMetricBucket> = {};
    for (const [name, b] of this.toolBuckets.entries()) {
      tools[name] = {
        ...b,
        avgDurationMs: b.calls > 0 ? Math.round(b.totalDurationMs / b.calls) : 0,
      };
    }
    return {
      uptimeSec: Math.round((Date.now() - this.startedAtMs) / 1000),
      tasks: {
        ...this.taskCounters,
        completionRate: terminal > 0 ? Number((this.taskCounters.completed / terminal).toFixed(4)) : 1,
      },
      harness: { ...this.harnessCounters },
      tools,
      tracesRetained: this.spans.length,
    };
  }

  public reset(): void {
    this.spans = [];
    this.taskCounters.total = 0;
    this.taskCounters.completed = 0;
    this.taskCounters.failed = 0;
    this.taskCounters.cancelled = 0;
    this.taskCounters.awaitingConfirmation = 0;
    this.taskCounters.awaitingDevice = 0;
    this.harnessCounters.promptInjectionsDetected = 0;
    this.harnessCounters.toolBlocks = 0;
    this.harnessCounters.outputRedactions = 0;
    this.harnessCounters.maxIterationBlocks = 0;
    this.toolBuckets.clear();
  }
}
