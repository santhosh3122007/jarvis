import { GoogleGenAI } from '@google/genai';
import type { Logger } from '../logger.js';
import {
  LLMError,
  sanitizeConversationHistory,
  sleep,
  type LLMProvider,
  type LLMRequest,
  type LLMResponse,
  type LLMStreamEvent,
} from './types.js';

export interface GeminiProviderOptions {
  apiKey: string;
  model: string;
  timeoutMs: number;
  maxRetries: number;
  clientOverride?: {
    interactions: {
      create: (params: Record<string, unknown>) => Promise<unknown>;
    };
  };
  logger?: Logger;
}

function buildInput(request: LLMRequest): string | Array<Record<string, unknown>> {
  const history = sanitizeConversationHistory(request.history);
  if (history.length === 0) {
    return request.message;
  }
  return [
    ...history.map((h) => ({
      type: h.role === 'assistant' ? 'model_output' : 'user_input',
      content: [{ type: 'text', text: h.content }],
    })),
    {
      type: 'user_input',
      content: [{ type: 'text', text: request.message }],
    },
  ];
}

function getHttpStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const candidate = err as { status?: number; statusCode?: number; code?: number };
  if (typeof candidate.status === 'number') return candidate.status;
  if (typeof candidate.statusCode === 'number') return candidate.statusCode;
  if (typeof candidate.code === 'number') return candidate.code;
  return undefined;
}

export class GeminiProvider implements LLMProvider {
  public readonly name = 'gemini' as const;
  public readonly model: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly logger?: Logger;
  private readonly client: {
    interactions: {
      create: (params: Record<string, unknown>) => Promise<unknown>;
    };
  } | null;

  constructor(options: GeminiProviderOptions) {
    this.apiKey = options.apiKey.trim();
    this.model = options.model.trim() || 'gemini-helium';
    this.timeoutMs = options.timeoutMs;
    this.maxRetries = options.maxRetries;
    this.logger = options.logger;

    if (options.clientOverride) {
      this.client = options.clientOverride;
    } else if (this.apiKey) {
      this.client = new GoogleGenAI({
        apiKey: this.apiKey,
        httpOptions: {
          headers: { 'User-Agent': 'aistudio-build' },
          timeout: this.timeoutMs,
        },
      }) as unknown as {
        interactions: { create: (params: Record<string, unknown>) => Promise<unknown> };
      };
    } else {
      this.client = null;
    }
  }

  public isConfigured(): boolean {
    return this.client !== null;
  }

  private mapError(err: unknown): LLMError {
    if (err instanceof LLMError) return err;
    const status = getHttpStatus(err);
    const message = err instanceof Error ? err.message : String(err);

    if (status === 401 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(message)) {
      return new LLMError('Gemini authentication failed. Verify GEMINI_API_KEY in Secrets.', {
        code: 'AUTH_FAILED',
        provider: 'gemini',
        statusCode: 502,
        retryable: false,
        cause: err,
      });
    }
    if (status === 429 || /RESOURCE_EXHAUSTED|rate limit/i.test(message)) {
      return new LLMError('Gemini quota or rate limit reached. Please retry shortly.', {
        code: 'RATE_LIMITED',
        provider: 'gemini',
        statusCode: 429,
        retryable: true,
        cause: err,
      });
    }
    if (status === 404 || /NOT_FOUND/i.test(message)) {
      return new LLMError(`Gemini model "${this.model}" was not found.`, {
        code: 'INVALID_MODEL',
        provider: 'gemini',
        statusCode: 502,
        retryable: false,
        cause: err,
      });
    }
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError' || /timeout/i.test(message))) {
      return new LLMError('Gemini request timed out.', {
        code: 'TIMEOUT',
        provider: 'gemini',
        statusCode: 504,
        retryable: true,
        cause: err,
      });
    }

    this.logger?.warn('llm.gemini.error', { status: status ?? null, name: err instanceof Error ? err.name : 'unknown' });
    return new LLMError('Gemini upstream request failed.', {
      code: 'UPSTREAM_ERROR',
      provider: 'gemini',
      statusCode: 502,
      retryable: (status ?? 500) >= 500,
      cause: err,
    });
  }

  public async generate(request: LLMRequest): Promise<LLMResponse> {
    if (!this.client) {
      throw new LLMError('Gemini provider is not configured.', {
        code: 'NOT_CONFIGURED',
        provider: 'gemini',
        statusCode: 503,
        retryable: false,
      });
    }

    const start = Date.now();
    let lastError: LLMError | null = null;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      if (attempt > 0) {
        const delayMs = Math.min(2000, 250 * 2 ** (attempt - 1));
        await sleep(delayMs);
      }

      try {
        const params: Record<string, unknown> = {
          model: this.model,
          input: buildInput(request),
          system_instruction: request.systemPrompt,
          store: false,
        };
        if (request.jsonSchema) {
          params.response_format = {
            type: 'text',
            mime_type: 'application/json',
            schema: request.jsonSchema,
          };
        }

        const interaction = (await this.client.interactions.create(params)) as {
          output_text?: string;
          usage?: { input_tokens?: number; output_tokens?: number };
        };

        const text = interaction.output_text?.trim();
        if (!text) {
          throw new LLMError('Gemini returned an empty response.', {
            code: 'EMPTY_RESPONSE',
            provider: 'gemini',
            statusCode: 502,
            retryable: false,
          });
        }

        return {
          text,
          provider: 'gemini',
          model: this.model,
          latencyMs: Date.now() - start,
          usage: {
            inputTokens: interaction.usage?.input_tokens,
            outputTokens: interaction.usage?.output_tokens,
          },
        };
      } catch (err) {
        lastError = this.mapError(err);
        if (!lastError.retryable || attempt >= this.maxRetries) {
          throw lastError;
        }
      }
    }

    throw (
      lastError ??
      new LLMError('Gemini request failed.', {
        code: 'UPSTREAM_ERROR',
        provider: 'gemini',
        statusCode: 502,
      })
    );
  }

  public async *stream(request: LLMRequest): AsyncGenerator<LLMStreamEvent, void, unknown> {
    if (!this.client) {
      throw new LLMError('Gemini provider is not configured.', {
        code: 'NOT_CONFIGURED',
        provider: 'gemini',
        statusCode: 503,
      });
    }

    const start = Date.now();
    let streamResult: AsyncIterable<{
      event_type?: string;
      delta?: { type?: string; text?: string };
    }>;

    try {
      streamResult = (await this.client.interactions.create({
        model: this.model,
        input: buildInput(request),
        system_instruction: request.systemPrompt,
        stream: true,
        store: false,
      })) as AsyncIterable<{
        event_type?: string;
        delta?: { type?: string; text?: string };
      }>;
    } catch (err) {
      throw this.mapError(err);
    }

    yield { type: 'start', provider: 'gemini', model: this.model };

    let fullText = '';
    try {
      for await (const event of streamResult) {
        if (event.event_type === 'step.delta' && event.delta?.type === 'text' && event.delta.text) {
          fullText += event.delta.text;
          yield { type: 'delta', text: event.delta.text, provider: 'gemini' };
        }
      }
    } catch (err) {
      throw this.mapError(err);
    }

    yield {
      type: 'done',
      text: fullText,
      provider: 'gemini',
      model: this.model,
      latencyMs: Date.now() - start,
    };
  }
}
