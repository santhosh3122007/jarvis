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

export interface GroqProviderOptions {
  apiKey: string;
  model: string;
  timeoutMs: number;
  maxRetries: number;
  fetchImpl?: typeof fetch;
  logger?: Logger;
}

export class GroqProvider implements LLMProvider {
  public readonly name = 'groq' as const;
  public readonly model: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchImpl: typeof fetch;
  private readonly logger?: Logger;

  constructor(options: GroqProviderOptions) {
    this.apiKey = options.apiKey.trim();
    this.model = options.model.trim() || 'llama-3.3-70b-versatile';
    this.timeoutMs = options.timeoutMs;
    this.maxRetries = options.maxRetries;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.logger = options.logger;
  }

  public isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  private mapHttpError(status: number, bodyText: string): LLMError {
    if (status === 401 || status === 403) {
      return new LLMError('Groq authentication failed. Verify GROQ_API_KEY.', {
        code: 'AUTH_FAILED',
        provider: 'groq',
        statusCode: 502,
        retryable: false,
      });
    }
    if (status === 429) {
      return new LLMError('Groq rate limit reached. Please retry shortly.', {
        code: 'RATE_LIMITED',
        provider: 'groq',
        statusCode: 429,
        retryable: true,
      });
    }
    if (status === 404) {
      return new LLMError(`Groq model "${this.model}" was not found.`, {
        code: 'INVALID_MODEL',
        provider: 'groq',
        statusCode: 502,
        retryable: false,
      });
    }
    const brief = bodyText.slice(0, 120);
    this.logger?.warn('llm.groq.http_error', { status, brief });
    return new LLMError(`Groq upstream error (HTTP ${status}).`, {
      code: 'UPSTREAM_ERROR',
      provider: 'groq',
      statusCode: 502,
      retryable: status >= 500,
    });
  }

  private buildBody(request: LLMRequest, stream: boolean): Record<string, unknown> {
    const history = sanitizeConversationHistory(request.history);
    const messages = [
      { role: 'system', content: request.systemPrompt },
      ...history.map((h) => ({ role: h.role, content: h.content })),
      { role: 'user', content: request.message },
    ];
    const body: Record<string, unknown> = {
      model: this.model,
      messages,
      temperature: request.temperature ?? 0.5,
      stream,
    };
    if (request.jsonSchema && !stream) {
      body.response_format = { type: 'json_object' };
    }
    return body;
  }

  public async generate(request: LLMRequest): Promise<LLMResponse> {
    if (!this.isConfigured()) {
      throw new LLMError('Groq provider is not configured.', {
        code: 'NOT_CONFIGURED',
        provider: 'groq',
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
        const response = await this.fetchImpl('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(this.buildBody(request, false)),
          signal: AbortSignal.timeout(request.timeoutMs ?? this.timeoutMs),
        });

        if (!response.ok) {
          const text = await response.text().catch(() => '');
          lastError = this.mapHttpError(response.status, text);
          if (lastError.retryable && attempt < this.maxRetries) continue;
          throw lastError;
        }

        const data = (await response.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        const content = data.choices?.[0]?.message?.content?.trim();
        if (!content) {
          throw new LLMError('Groq returned an empty response.', {
            code: 'EMPTY_RESPONSE',
            provider: 'groq',
            statusCode: 502,
            retryable: false,
          });
        }

        return {
          text: content,
          provider: 'groq',
          model: this.model,
          latencyMs: Date.now() - start,
          usage: {
            inputTokens: data.usage?.prompt_tokens,
            outputTokens: data.usage?.completion_tokens,
          },
        };
      } catch (err) {
        if (err instanceof LLMError) {
          lastError = err;
          if (!err.retryable || attempt >= this.maxRetries) throw err;
          continue;
        }
        const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
        lastError = new LLMError(
          isTimeout ? 'Groq request timed out.' : 'Network error reaching Groq API.',
          {
            code: isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR',
            provider: 'groq',
            statusCode: isTimeout ? 504 : 502,
            retryable: true,
            cause: err,
          }
        );
        if (attempt >= this.maxRetries) throw lastError;
      }
    }

    throw (
      lastError ??
      new LLMError('Groq request failed.', {
        code: 'UPSTREAM_ERROR',
        provider: 'groq',
        statusCode: 502,
      })
    );
  }

  public async *stream(request: LLMRequest): AsyncGenerator<LLMStreamEvent, void, unknown> {
    if (!this.isConfigured()) {
      throw new LLMError('Groq provider is not configured.', {
        code: 'NOT_CONFIGURED',
        provider: 'groq',
        statusCode: 503,
      });
    }

    const start = Date.now();
    let response: Response;
    try {
      response = await this.fetchImpl('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(this.buildBody(request, true)),
        signal: AbortSignal.timeout(request.timeoutMs ?? this.timeoutMs),
      });
    } catch (err) {
      const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      throw new LLMError(
        isTimeout ? 'Groq streaming request timed out.' : 'Network error reaching Groq API.',
        {
          code: isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR',
          provider: 'groq',
          statusCode: isTimeout ? 504 : 502,
          retryable: true,
          cause: err,
        }
      );
    }

    if (!response.ok || !response.body) {
      const text = await response.text().catch(() => '');
      throw this.mapHttpError(response.status, text);
    }

    yield { type: 'start', provider: 'groq', model: this.model };

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try {
            const parsed = JSON.parse(payload) as {
              choices?: Array<{ delta?: { content?: string } }>;
            };
            const delta = parsed.choices?.[0]?.delta?.content;
            if (delta) {
              fullText += delta;
              yield { type: 'delta', text: delta, provider: 'groq' };
            }
          } catch {
            // Skip malformed SSE chunk
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    yield {
      type: 'done',
      text: fullText,
      provider: 'groq',
      model: this.model,
      latencyMs: Date.now() - start,
    };
  }
}
