import { isSafeLocalLlmUrl } from '../config.js';
import {
  LLMError,
  sanitizeConversationHistory,
  type LLMProvider,
  type LLMRequest,
  type LLMResponse,
  type LLMStreamEvent,
} from './types.js';

export interface LocalProviderOptions {
  baseUrl: string;
  model: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

/**
 * Provider slot for a future self-hosted local LLM runtime (e.g. Ollama, llama.cpp, vLLM)
 * exposing an OpenAI-compatible /v1/chat/completions endpoint.
 */
export class LocalHttpProvider implements LLMProvider {
  public readonly name = 'local' as const;
  public readonly model: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: LocalProviderOptions) {
    this.baseUrl = options.baseUrl.trim().replace(/\/+$/, '');
    this.model = options.model.trim() || 'local-default';
    this.timeoutMs = options.timeoutMs;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  public isConfigured(): boolean {
    if (!this.baseUrl) return false;
    return isSafeLocalLlmUrl(this.baseUrl).safe;
  }

  public async generate(request: LLMRequest): Promise<LLMResponse> {
    if (!this.isConfigured()) {
      throw new LLMError('Local LLM provider is not configured.', {
        code: 'NOT_CONFIGURED',
        provider: 'local',
        statusCode: 503,
        retryable: false,
      });
    }

    const start = Date.now();
    const history = sanitizeConversationHistory(request.history);
    const messages = [
      { role: 'system', content: request.systemPrompt },
      ...history.map((h) => ({ role: h.role, content: h.content })),
      { role: 'user', content: request.message },
    ];

    try {
      const res = await this.fetchImpl(`${this.baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.model,
          messages,
          temperature: request.temperature ?? 0.5,
          stream: false,
        }),
        signal: AbortSignal.timeout(request.timeoutMs ?? this.timeoutMs),
      });
      if (!res.ok) {
        throw new LLMError(`Local LLM upstream error (HTTP ${res.status}).`, {
          code: 'UPSTREAM_ERROR',
          provider: 'local',
          statusCode: 502,
          retryable: res.status >= 500,
        });
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = data.choices?.[0]?.message?.content?.trim();
      if (!text) {
        throw new LLMError('Local LLM returned an empty response.', {
          code: 'EMPTY_RESPONSE',
          provider: 'local',
          statusCode: 502,
        });
      }
      return {
        text,
        provider: 'local',
        model: this.model,
        latencyMs: Date.now() - start,
      };
    } catch (err) {
      if (err instanceof LLMError) throw err;
      throw new LLMError('Could not reach local LLM endpoint.', {
        code: 'NETWORK_ERROR',
        provider: 'local',
        statusCode: 502,
        retryable: true,
        cause: err,
      });
    }
  }

  public async *stream(request: LLMRequest): AsyncGenerator<LLMStreamEvent, void, unknown> {
    const result = await this.generate(request);
    yield { type: 'start', provider: 'local', model: result.model };
    yield { type: 'delta', text: result.text, provider: 'local' };
    yield {
      type: 'done',
      text: result.text,
      provider: 'local',
      model: result.model,
      latencyMs: result.latencyMs,
    };
  }
}
