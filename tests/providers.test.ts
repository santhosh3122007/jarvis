import { describe, expect, it, vi } from 'vitest';
import { GeminiProvider } from '../server/providers/geminiProvider.js';
import { GroqProvider } from '../server/providers/groqProvider.js';
import { ProviderManager } from '../server/providers/providerManager.js';
import { LLMError } from '../server/providers/types.js';

describe('LLM Providers & ProviderManager', () => {
  it('returns Groq response when configured and healthy', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Vanakkam Santhosh!' } }],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const groq = new GroqProvider({
      apiKey: 'test-key',
      model: 'llama-3.3-70b-versatile',
      timeoutMs: 2000,
      maxRetries: 1,
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await groq.generate({
      message: 'vanakkam',
      systemPrompt: 'You are JARVIS.',
    });

    expect(result.provider).toBe('groq');
    expect(result.text).toBe('Vanakkam Santhosh!');
    expect(result.usage?.inputTokens).toBe(10);
  });

  it('retries Groq on HTTP 429 and succeeds on second attempt', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('rate limited', { status: 429 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ choices: [{ message: { content: 'Recovered ok' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

    const groq = new GroqProvider({
      apiKey: 'test-key',
      model: 'llama-3.3-70b-versatile',
      timeoutMs: 2000,
      maxRetries: 1,
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await groq.generate({ message: 'hi', systemPrompt: 'sys' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.text).toBe('Recovered ok');
  });

  it('falls back from failing Groq provider to healthy Gemini provider', async () => {
    const groqFetch = vi.fn().mockResolvedValue(new Response('bad key', { status: 401 }));
    const groq = new GroqProvider({
      apiKey: 'bad-key',
      model: 'llama-3.3-70b-versatile',
      timeoutMs: 2000,
      maxRetries: 0,
      fetchImpl: groqFetch as typeof fetch,
    });

    const gemini = new GeminiProvider({
      apiKey: 'mock-gemini',
      model: 'gemini-helium',
      timeoutMs: 2000,
      maxRetries: 0,
      clientOverride: {
        interactions: {
          create: vi.fn().mockResolvedValue({
            output_text: 'Reply from Gemini fallback',
            usage: { input_tokens: 8, output_tokens: 4 },
          }),
        },
      },
    });

    const manager = new ProviderManager({
      enabled: true,
      order: ['groq', 'gemini'],
      providers: [groq, gemini],
    });

    const result = await manager.generate({ message: 'hello', systemPrompt: 'sys' });
    expect(result.provider).toBe('gemini');
    expect(result.text).toBe('Reply from Gemini fallback');
  });

  it('throws explicit LLMError instead of faking a reply when all providers fail', async () => {
    const groq = new GroqProvider({
      apiKey: 'bad-key',
      model: 'llama-3.3-70b-versatile',
      timeoutMs: 2000,
      maxRetries: 0,
      fetchImpl: vi.fn().mockRejectedValue(new Error('network down')) as typeof fetch,
    });
    const gemini = new GeminiProvider({
      apiKey: 'bad-gemini',
      model: 'gemini-helium',
      timeoutMs: 2000,
      maxRetries: 0,
      clientOverride: {
        interactions: {
          create: vi.fn().mockRejectedValue(Object.assign(new Error('API_KEY_INVALID'), { status: 401 })),
        },
      },
    });

    const manager = new ProviderManager({
      enabled: true,
      order: ['groq', 'gemini'],
      providers: [groq, gemini],
    });

    await expect(manager.generate({ message: 'hi', systemPrompt: 'sys' })).rejects.toThrow(LLMError);
  });

  it('blocks calls when LLM_ENABLED is false', async () => {
    const gemini = new GeminiProvider({
      apiKey: 'mock',
      model: 'gemini-helium',
      timeoutMs: 2000,
      maxRetries: 0,
      clientOverride: {
        interactions: { create: vi.fn().mockResolvedValue({ output_text: 'nope' }) },
      },
    });
    const manager = new ProviderManager({
      enabled: false,
      order: ['gemini'],
      providers: [gemini],
    });

    await expect(manager.generate({ message: 'hi', systemPrompt: 'sys' })).rejects.toMatchObject({
      code: 'DISABLED',
      statusCode: 503,
    });
  });

  it('streams text deltas from Gemini Interactions API', async () => {
    async function* fakeStream() {
      yield { event_type: 'step.delta', delta: { type: 'text', text: 'Hello ' } };
      yield { event_type: 'step.delta', delta: { type: 'text', text: 'JARVIS' } };
    }

    const gemini = new GeminiProvider({
      apiKey: 'mock',
      model: 'gemini-helium',
      timeoutMs: 2000,
      maxRetries: 0,
      clientOverride: {
        interactions: { create: vi.fn().mockResolvedValue(fakeStream()) },
      },
    });

    const events = [];
    for await (const ev of gemini.stream({ message: 'hi', systemPrompt: 'sys' })) {
      events.push(ev);
    }

    expect(events[0].type).toBe('start');
    expect(events.filter((e) => e.type === 'delta').map((e) => (e as { text: string }).text).join('')).toBe('Hello JARVIS');
    expect(events[events.length - 1].type).toBe('done');
  });
});
