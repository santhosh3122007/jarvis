import type { ServerConfig } from '../config.js';
import type { Logger } from '../logger.js';
import type { ApiUsageMonitor } from '../observability/usageMonitor.js';
import { GeminiProvider } from './geminiProvider.js';
import { GroqProvider } from './groqProvider.js';
import { LocalHttpProvider } from './localProviderStub.js';
import {
  LLMError,
  type LLMProvider,
  type LLMRequest,
  type LLMResponse,
  type LLMStreamEvent,
  type ProviderName,
} from './types.js';

export interface ProviderStatus {
  name: ProviderName;
  configured: boolean;
  model: string;
}

export interface ProviderUsageStats {
  totalCalls: number;
  totalSuccesses: number;
  totalFailures: number;
  totalFallbacks: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  byProvider: Record<
    string,
    { calls: number; failures: number; inputTokens: number; outputTokens: number }
  >;
}

export class ProviderManager {
  private readonly providers = new Map<ProviderName, LLMProvider>();
  private readonly order: ProviderName[];
  private readonly enabled: boolean;
  private readonly logger?: Logger;
  private readonly usageMonitor?: ApiUsageMonitor;
  private readonly usage: ProviderUsageStats = {
    totalCalls: 0,
    totalSuccesses: 0,
    totalFailures: 0,
    totalFallbacks: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    byProvider: {},
  };

  constructor(options: {
    enabled: boolean;
    order: string[];
    providers: LLMProvider[];
    logger?: Logger;
    usageMonitor?: ApiUsageMonitor;
  }) {
    this.enabled = options.enabled;
    this.logger = options.logger;
    this.usageMonitor = options.usageMonitor;

    for (const provider of options.providers) {
      this.providers.set(provider.name, provider);
      this.usage.byProvider[provider.name] = {
        calls: 0,
        failures: 0,
        inputTokens: 0,
        outputTokens: 0,
      };
    }

    const validOrder: ProviderName[] = [];
    for (const candidate of options.order) {
      const normalized = candidate as ProviderName;
      if (this.providers.has(normalized) && !validOrder.includes(normalized)) {
        validOrder.push(normalized);
      }
    }
    for (const name of this.providers.keys()) {
      if (!validOrder.includes(name)) validOrder.push(name);
    }
    this.order = validOrder;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public isAnyConfigured(): boolean {
    return Array.from(this.providers.values()).some((p) => p.isConfigured());
  }

  public getStatuses(): ProviderStatus[] {
    return this.order.map((name) => {
      const provider = this.providers.get(name)!;
      return {
        name: provider.name,
        configured: provider.isConfigured(),
        model: provider.model,
      };
    });
  }

  public getUsageStats(): ProviderUsageStats {
    return {
      ...this.usage,
      byProvider: Object.fromEntries(
        Object.entries(this.usage.byProvider).map(([k, v]) => [k, { ...v }])
      ),
    };
  }

  private resolveCandidates(preferred?: ProviderName): LLMProvider[] {
    if (!this.enabled) {
      throw new LLMError('LLM features are disabled on the server (LLM_ENABLED=false).', {
        code: 'DISABLED',
        provider: 'manager',
        statusCode: 503,
        retryable: false,
      });
    }

    if (preferred) {
      const specific = this.providers.get(preferred);
      if (!specific || !specific.isConfigured()) {
        throw new LLMError(`Requested provider "${preferred}" is not configured.`, {
          code: 'NOT_CONFIGURED',
          provider: preferred,
          statusCode: 503,
          retryable: false,
        });
      }
      return [specific];
    }

    const configured = this.order
      .map((name) => this.providers.get(name))
      .filter((p): p is LLMProvider => Boolean(p && p.isConfigured()));

    if (configured.length === 0) {
      throw new LLMError('No LLM provider is configured on the server.', {
        code: 'NOT_CONFIGURED',
        provider: 'manager',
        statusCode: 503,
        retryable: false,
      });
    }
    return configured;
  }

  public async generate(request: LLMRequest, preferred?: ProviderName): Promise<LLMResponse> {
    const candidates = this.resolveCandidates(preferred);
    const failures: Array<{ provider: ProviderName; code: string; message: string }> = [];
    this.usage.totalCalls++;

    for (let i = 0; i < candidates.length; i++) {
      const provider = candidates[i];
      if (i > 0) {
        this.usage.totalFallbacks++;
        this.usageMonitor?.recordFallback(candidates[i - 1].name, provider.name);
      }
      const bucket = this.usage.byProvider[provider.name] ?? {
        calls: 0,
        failures: 0,
        inputTokens: 0,
        outputTokens: 0,
      };
      bucket.calls++;
      this.usage.byProvider[provider.name] = bucket;

      try {
        const result = await provider.generate(request);
        const inTok = result.usage?.inputTokens ?? 0;
        const outTok = result.usage?.outputTokens ?? 0;
        bucket.inputTokens += inTok;
        bucket.outputTokens += outTok;
        this.usage.totalInputTokens += inTok;
        this.usage.totalOutputTokens += outTok;
        this.usage.totalSuccesses++;
        this.usageMonitor?.recordSuccess({
          provider: result.provider,
          inputTokens: inTok,
          outputTokens: outTok,
        });
        this.logger?.info('llm.generate.ok', {
          provider: result.provider,
          model: result.model,
          latencyMs: result.latencyMs,
          inputTokens: inTok,
          outputTokens: outTok,
        });
        return result;
      } catch (err) {
        bucket.failures++;
        const llmErr =
          err instanceof LLMError
            ? err
            : new LLMError('Unexpected LLM provider failure.', {
                code: 'UPSTREAM_ERROR',
                provider: provider.name,
                statusCode: 502,
                cause: err,
              });
        failures.push({
          provider: provider.name,
          code: llmErr.code,
          message: llmErr.message,
        });
        this.usageMonitor?.recordFailure({
          provider: provider.name,
          code: llmErr.code,
          isRateLimit: llmErr.code === 'RATE_LIMITED',
        });
        this.logger?.warn('llm.generate.failed', {
          provider: provider.name,
          code: llmErr.code,
          statusCode: llmErr.statusCode,
        });
      }
    }

    this.usage.totalFailures++;
    const allRateLimited = failures.every((f) => f.code === 'RATE_LIMITED');
    const summary = failures.map((f) => `${f.provider}: ${f.message}`).join(' | ');
    throw new LLMError(`All LLM providers failed (${summary}).`, {
      code: allRateLimited ? 'RATE_LIMITED' : 'ALL_PROVIDERS_FAILED',
      provider: 'manager',
      statusCode: allRateLimited ? 429 : 502,
      retryable: allRateLimited,
    });
  }

  public async *stream(
    request: LLMRequest,
    preferred?: ProviderName
  ): AsyncGenerator<LLMStreamEvent, void, unknown> {
    let candidates: LLMProvider[];
    try {
      candidates = this.resolveCandidates(preferred);
    } catch (err) {
      const llmErr = err instanceof LLMError ? err : new LLMError('LLM unavailable', { code: 'UPSTREAM_ERROR', provider: 'manager' });
      yield { type: 'error', code: llmErr.code, message: llmErr.message, provider: llmErr.provider };
      return;
    }

    const failures: string[] = [];
    for (const provider of candidates) {
      let emittedDelta = false;
      try {
        for await (const event of provider.stream(request)) {
          if (event.type === 'delta') emittedDelta = true;
          yield event;
        }
        return;
      } catch (err) {
        const llmErr =
          err instanceof LLMError
            ? err
            : new LLMError('Streaming failed.', {
                code: 'UPSTREAM_ERROR',
                provider: provider.name,
                cause: err,
              });
        failures.push(`${provider.name}: ${llmErr.message}`);
        this.logger?.warn('llm.stream.failed', {
          provider: provider.name,
          code: llmErr.code,
          emittedDelta,
        });
        if (emittedDelta) {
          yield {
            type: 'error',
            code: llmErr.code,
            message: `${provider.name} stream interrupted: ${llmErr.message}`,
            provider: provider.name,
          };
          return;
        }
      }
    }

    yield {
      type: 'error',
      code: 'ALL_PROVIDERS_FAILED',
      message: `All LLM providers failed (${failures.join(' | ')}).`,
      provider: 'manager',
    };
  }
}

export function createProviderManager(
  config: ServerConfig,
  logger?: Logger,
  usageMonitor?: ApiUsageMonitor
): ProviderManager {
  const groq = new GroqProvider({
    apiKey: config.groqApiKey,
    model: config.groqModel,
    timeoutMs: config.llmTimeoutMs,
    maxRetries: config.llmMaxRetries,
    logger,
  });
  const gemini = new GeminiProvider({
    apiKey: config.geminiApiKey,
    model: config.geminiModel,
    timeoutMs: config.llmTimeoutMs,
    maxRetries: config.llmMaxRetries,
    logger,
  });
  const local = new LocalHttpProvider({
    baseUrl: config.localLlmUrl,
    model: config.localLlmModel,
    timeoutMs: config.llmTimeoutMs,
  });

  return new ProviderManager({
    enabled: config.llmEnabled,
    order: config.llmProviderOrder,
    providers: [groq, gemini, local],
    logger,
    usageMonitor,
  });
}
