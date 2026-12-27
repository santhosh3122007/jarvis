import type { ConversationTurn } from '../src/shared/types.js';
import { loadConfig } from './config.js';
import { createProviderManager } from './providers/providerManager.js';

export interface ProviderResult {
  reply: string;
  provider: 'groq' | 'gemini' | 'local';
  model: string;
}

/**
 * Backward-compatible wrapper delegating to the modular ProviderManager.
 * Throws explicit LLMError on failures instead of returning fake echo replies.
 */
export async function generateLlmReply(
  message: string,
  options?: { locale?: string; factsJson?: string; history?: ConversationTurn[] }
): Promise<ProviderResult> {
  const config = loadConfig();
  const manager = createProviderManager(config);
  const locale = options?.locale || 'en-US';
  const systemPrompt = [
    'You are JARVIS, a crisp, helpful personal assistant.',
    'Keep replies concise and practical.',
    'Match the user language naturally — if they write in Tanglish (Tamil in Latin script), reply clearly in Tanglish or simple English.',
    `Preferred locale: ${locale}.`,
    options?.factsJson ? `Use these saved facts only when relevant: ${options.factsJson}` : '',
  ]
    .filter(Boolean)
    .join(' ');

  const result = await manager.generate({
    message,
    systemPrompt,
    history: options?.history,
  });

  return {
    reply: result.text,
    provider: result.provider,
    model: result.model,
  };
}

export function isLlmConfigured(): boolean {
  const config = loadConfig();
  return createProviderManager(config).isAnyConfigured();
}
