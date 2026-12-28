import {
  TfIdfIntentClassifier,
  extractCityFromWeatherQuery,
  extractSlots,
  getMissingSlot,
} from '../shared/classifier';
import { applyDeterministicRules, formatCurrentTime } from '../shared/rules';
import { fetchWeatherBriefData } from '../shared/weather';
import type {
  BrainReply,
  ConversationTurn,
  IntentModelData,
  IntentScore,
  JarvisSettings,
  PendingSlot,
  Slots,
} from '../shared/types';
import { memoryRepo, notesRepo, settingsStorage } from './storage';

let sharedClassifier: TfIdfIntentClassifier | null = null;
let modelLoadPromise: Promise<TfIdfIntentClassifier> | null = null;

export async function getClassifier(threshold: number): Promise<TfIdfIntentClassifier> {
  if (sharedClassifier && sharedClassifier.isLoaded()) {
    sharedClassifier.threshold = threshold;
    return sharedClassifier;
  }
  if (!modelLoadPromise) {
    modelLoadPromise = fetch('/assets/models/intent_model.json')
      .then((res) => {
        if (!res.ok) throw new Error('Failed to load intent_model.json');
        return res.json() as Promise<IntentModelData>;
      })
      .then((data) => {
        sharedClassifier = new TfIdfIntentClassifier(threshold, data);
        return sharedClassifier;
      })
      .catch(() => {
        sharedClassifier = new TfIdfIntentClassifier(threshold);
        return sharedClassifier;
      });
  }
  const c = await modelLoadPromise;
  c.threshold = threshold;
  return c;
}

export interface ClassifierInspection {
  modelLoaded: boolean;
  ruleMatched: string | null;
  ruleReply: string | null;
  predictedIntent: string;
  topConfidence: number;
  scores: IntentScore[];
  slots: Slots;
  missingSlot: string | null;
}

export async function inspectMessage(
  message: string,
  threshold: number
): Promise<ClassifierInspection> {
  const classifier = await getClassifier(threshold);
  const trimmed = message.trim();
  if (!trimmed) {
    return {
      modelLoaded: classifier.isLoaded(),
      ruleMatched: null,
      ruleReply: null,
      predictedIntent: 'unknown',
      topConfidence: 0,
      scores: classifier.getLabels().map((intent) => ({ intent, confidence: 0 })),
      slots: { time: null, app: null, contact: null, name: null, note: null },
      missingSlot: null,
    };
  }

  // Dry-run rules without mutating storage
  const ruleReply = await applyDeterministicRules(trimmed, {
    getMemory: (key) => memoryRepo.getValue(key),
    setMemory: () => {},
    deleteMemory: () => {},
    addNote: () => {},
    memoryEnabled: false,
  });

  const prediction = classifier.predict(trimmed);
  const slots = extractSlots(trimmed);
  const missing = getMissingSlot(prediction.intent, slots);

  return {
    modelLoaded: classifier.isLoaded(),
    ruleMatched: ruleReply?.intent ?? null,
    ruleReply: ruleReply?.text ?? null,
    predictedIntent: prediction.intent,
    topConfidence: prediction.topScores?.[0]?.confidence ?? prediction.confidence,
    scores: prediction.topScores ?? [],
    slots,
    missingSlot: missing?.slot ?? null,
  };
}

async function fetchWeatherBrief(city: string): Promise<BrainReply> {
  const weather = await fetchWeatherBriefData(city);
  return {
    text: weather.summary,
    source: 'classifier',
    intent: 'weather',
  };
}

function buildAuthHeaders(token: string): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const trimmed = token.trim();
  if (trimmed) {
    headers['Authorization'] = `Bearer ${trimmed}`;
  }
  return headers;
}

async function tryServerLlm(
  message: string,
  settings: JarvisSettings,
  history?: ConversationTurn[]
): Promise<{ reply: string | null; error?: string }> {
  if (!settings.llmEnabled) return { reply: null };
  if (settingsStorage.getDailyLlmCalls() >= 100) {
    return { reply: null, error: 'Daily client LLM cap reached.' };
  }
  settingsStorage.incrementDailyLlmCalls();

  try {
    const factsJson = settings.useMemoryInAi ? memoryRepo.exportJson() : '';
    const res = await fetch('/api/llm', {
      method: 'POST',
      headers: buildAuthHeaders(settings.backendToken),
      body: JSON.stringify({
        message,
        locale: settings.inputLocale,
        factsJson,
        history,
      }),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      return { reply: null, error: errBody.error || `AI request failed (${res.status}).` };
    }
    const data = (await res.json()) as { reply?: string | null };
    return { reply: data.reply?.trim() || null };
  } catch {
    return { reply: null, error: 'Could not reach the backend AI endpoint.' };
  }
}

const CANCEL_WORDS = new Set(['cancel', 'never mind', 'nevermind', 'stop', 'abort', 'forget it']);

function resolveOnDeviceIntent(
  intent: string,
  slots: Slots,
  message: string,
  settings: JarvisSettings,
  confidence?: number
): Promise<BrainReply> | BrainReply {
  switch (intent) {
    case 'time':
      return { text: formatCurrentTime(), source: 'classifier', intent: 'time', confidence };
    case 'open_app':
      return {
        text: `Opening ${slots.app}`,
        action: 'open_app',
        actionData: { app: slots.app || '' },
        source: 'classifier',
        intent: 'open_app',
        confidence,
      };
    case 'alarm':
      return {
        text: `Alarm set for ${slots.time}`,
        action: 'set_alarm',
        actionData: { time: slots.time || '' },
        source: 'classifier',
        intent: 'alarm',
        confidence,
      };
    case 'call':
      if (!settings.allowCalls) {
        return {
          text: 'Calls are disabled in Settings.',
          source: 'classifier',
          intent: 'call',
          confidence,
        };
      }
      return {
        text: `Call ${slots.contact}?`,
        action: 'confirm_call',
        actionData: { contact: slots.contact || '' },
        source: 'classifier',
        intent: 'call',
        confidence,
      };
    case 'take_note':
      if (slots.note) {
        notesRepo.add(slots.note);
        return {
          text: `Note saved: ${slots.note}`,
          source: 'classifier',
          intent: 'take_note',
          confidence,
        };
      }
      break;
    case 'remember_name':
      if (slots.name) {
        if (settings.memoryEnabled) {
          memoryRepo.setValue('user_name', slots.name);
        }
        return {
          text: `I'll remember your name as ${slots.name}.`,
          source: 'classifier',
          intent: 'remember_name',
          confidence,
        };
      }
      break;
    case 'recall_name': {
      const name = memoryRepo.getValue('user_name');
      return {
        text: name ? `Your name is ${name}.` : "I don't know your name yet.",
        source: 'classifier',
        intent: 'recall_name',
        confidence,
      };
    }
    case 'weather': {
      const city = extractCityFromWeatherQuery(message, settings.defaultCity);
      return fetchWeatherBrief(city).then((brief) => ({ ...brief, confidence }));
    }
    case 'briefing':
      return fetchWeatherBrief(settings.defaultCity).then((weather) => {
        const count = notesRepo.listAll().length;
        return {
          text: `${formatCurrentTime()}. ${weather.text} You have ${count} saved note(s).`,
          source: 'classifier',
          intent: 'briefing',
          confidence,
        };
      });
    case 'hello': {
      const savedName = memoryRepo.getValue('user_name');
      return {
        text: savedName ? `Hello ${savedName}! How can I help?` : 'Hello! How can I help?',
        source: 'classifier',
        intent: 'hello',
        confidence,
      };
    }
  }

  return {
    text: "I didn't understand that. Try 'what's the time', 'open YouTube', or 'take a note buy milk'",
    source: 'fallback',
    confidence,
  };
}

export async function handleOnDeviceMessage(
  message: string,
  settings: JarvisSettings,
  pendingSlot?: PendingSlot | null,
  history?: ConversationTurn[]
): Promise<BrainReply> {
  const trimmed = message.trim();
  if (pendingSlot) {
    if (CANCEL_WORDS.has(trimmed.toLowerCase())) {
      return { text: 'Okay, cancelled.', source: 'rule' };
    }
    const filledSlots: Slots = {
      time: null,
      app: null,
      contact: null,
      name: null,
      note: null,
      [pendingSlot.slot]: trimmed,
    };
    return await resolveOnDeviceIntent(pendingSlot.intent, filledSlots, trimmed, settings, 1);
  }

  const ruleReply = await applyDeterministicRules(trimmed, {
    getMemory: (key) => memoryRepo.getValue(key),
    setMemory: (key, value) => memoryRepo.setValue(key, value),
    deleteMemory: (key) => memoryRepo.deleteByKey(key),
    addNote: (text) => {
      notesRepo.add(text);
    },
    memoryEnabled: settings.memoryEnabled,
  });

  if (ruleReply) {
    if (ruleReply.action === 'create_note' && ruleReply.actionData?.text) {
      try {
        notesRepo.add(ruleReply.actionData.text);
        return {
          ...ruleReply,
          text: `Note saved: ${ruleReply.actionData.text}`,
        };
      } catch {
        return {
          text: 'Failed to save note locally.',
          source: 'rule',
          intent: 'take_note',
        };
      }
    }
    return ruleReply;
  }

  const classifier = await getClassifier(settings.intentConfidence);
  const prediction = classifier.predict(trimmed, settings.intentConfidence);

  if (prediction.intent === 'unknown' || prediction.confidence < settings.intentConfidence) {
    const llmResult = await tryServerLlm(trimmed, settings, history);
    if (llmResult.reply) {
      return { text: llmResult.reply, source: 'llm' };
    }
    if (llmResult.error) {
      return {
        text: llmResult.error,
        source: 'fallback',
        confidence: prediction.confidence,
      };
    }
    return {
      text: "I didn't understand that. Try 'what's the time', 'set timer for 2 minutes', or 'take a note buy milk'",
      source: 'fallback',
      confidence: prediction.confidence,
    };
  }

  const slots = extractSlots(trimmed);
  const missing = getMissingSlot(prediction.intent, slots);
  if (missing) {
    return {
      text: missing.prompt,
      source: 'classifier',
      intent: prediction.intent,
      confidence: prediction.confidence,
      pendingSlot: { intent: prediction.intent, slot: missing.slot },
    };
  }

  return await resolveOnDeviceIntent(
    prediction.intent,
    slots,
    trimmed,
    settings,
    prediction.confidence
  );
}

export async function checkBackendHealth(): Promise<{
  ok: boolean;
  llmConfigured?: boolean;
  tokenRequired?: boolean;
}> {
  try {
    const res = await fetch('/api/health', { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return { ok: false };
    const data = (await res.json()) as {
      status?: string;
      llmConfigured?: boolean;
      tokenRequired?: boolean;
    };
    return {
      ok: data.status === 'ok',
      llmConfigured: data.llmConfigured,
      tokenRequired: data.tokenRequired,
    };
  } catch {
    return { ok: false };
  }
}

export async function handleBackendMessage(
  message: string,
  settings: JarvisSettings,
  pendingSlot?: PendingSlot | null,
  history?: ConversationTurn[]
): Promise<BrainReply> {
  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: buildAuthHeaders(settings.backendToken),
      body: JSON.stringify({
        message,
        confidenceThreshold: settings.intentConfidence,
        locale: settings.inputLocale,
        pendingSlot: pendingSlot || undefined,
        history,
      }),
      signal: AbortSignal.timeout(25000),
    });

    if (res.status === 401) {
      return {
        text: 'Wrong or missing backend token. Check the JARVIS token in Settings.',
        source: 'backend',
      };
    }
    if (res.status === 429) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      return {
        text: body.error || 'Rate limit reached. Please wait a moment and retry.',
        source: 'backend',
      };
    }
    if (res.status === 503) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      return {
        text: body.error || 'Backend service is currently unavailable.',
        source: 'backend',
      };
    }
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      return {
        text: body.error || 'Backend mode could not reach the server.',
        source: 'backend',
      };
    }
    const data = (await res.json()) as {
      reply?: string;
      action?: BrainReply['action'];
      actionData?: Record<string, string>;
      source?: BrainReply['source'];
      intent?: string;
      confidence?: number;
      pendingSlot?: PendingSlot;
      taskId?: string;
      status?: string;
      provider?: string;
      schemaVersion?: number;
    };
    return {
      text: data.reply || 'No reply',
      action: data.action,
      actionData: data.actionData,
      source: data.source || 'backend',
      intent: data.intent,
      confidence: data.confidence,
      pendingSlot: data.pendingSlot,
      taskId: data.taskId,
      status: data.status,
      provider: data.provider,
      schemaVersion: data.schemaVersion,
    };
  } catch {
    return {
      text: 'Backend is unreachable. Switch to On-device mode or check server health.',
      source: 'backend',
    };
  }
}
