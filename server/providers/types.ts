import type { ConversationTurn } from '../../src/shared/types.js';

export type ProviderName = 'groq' | 'gemini' | 'local';

export type LLMErrorCode =
  | 'DISABLED'
  | 'NOT_CONFIGURED'
  | 'AUTH_FAILED'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'INVALID_MODEL'
  | 'EMPTY_RESPONSE'
  | 'UPSTREAM_ERROR'
  | 'ALL_PROVIDERS_FAILED';

export class LLMError extends Error {
  public readonly code: LLMErrorCode;
  public readonly provider: ProviderName | 'manager';
  public readonly statusCode: number;
  public readonly retryable: boolean;

  constructor(
    message: string,
    options: {
      code: LLMErrorCode;
      provider: ProviderName | 'manager';
      statusCode?: number;
      retryable?: boolean;
      cause?: unknown;
    }
  ) {
    super(message, options.cause ? { cause: options.cause } : undefined);
    this.name = 'LLMError';
    this.code = options.code;
    this.provider = options.provider;
    this.statusCode = options.statusCode ?? 502;
    this.retryable = options.retryable ?? false;
  }
}

export interface LLMRequest {
  message: string;
  systemPrompt: string;
  history?: ConversationTurn[];
  temperature?: number;
  jsonSchema?: Record<string, unknown>;
  timeoutMs?: number;
}

export interface LLMResponse {
  text: string;
  provider: ProviderName;
  model: string;
  latencyMs: number;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
  };
}

export type LLMStreamEvent =
  | { type: 'start'; provider: ProviderName; model: string }
  | { type: 'delta'; text: string; provider: ProviderName }
  | { type: 'done'; text: string; provider: ProviderName; model: string; latencyMs: number }
  | { type: 'error'; code: LLMErrorCode; message: string; provider: ProviderName | 'manager' };

export interface LLMProvider {
  readonly name: ProviderName;
  readonly model: string;
  isConfigured(): boolean;
  generate(request: LLMRequest): Promise<LLMResponse>;
  stream(request: LLMRequest): AsyncGenerator<LLMStreamEvent, void, unknown>;
}

export function sanitizeConversationHistory(history?: ConversationTurn[]): ConversationTurn[] {
  if (!Array.isArray(history)) return [];
  return history
    .filter(
      (turn): turn is ConversationTurn =>
        Boolean(turn) &&
        (turn.role === 'user' || turn.role === 'assistant') &&
        typeof turn.content === 'string' &&
        turn.content.trim().length > 0
    )
    .slice(-10)
    .map((turn) => ({
      role: turn.role,
      content: turn.content.trim().slice(0, 1500),
    }));
}

export async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}
