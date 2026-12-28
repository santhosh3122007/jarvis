import type { BrainReply } from './types';
import { formatDuration, parseDurationSeconds } from './classifier';

export interface RulesMemoryHooks {
  getMemory: (key: string) => Promise<string | null> | string | null;
  setMemory: (key: string, value: string) => Promise<void> | void;
  deleteMemory: (key: string) => Promise<void> | void;
  addNote: (text: string) => Promise<void> | void;
  memoryEnabled?: boolean;
}

export function formatCurrentTime(): string {
  const now = new Date();
  const h24 = now.getHours();
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const min = now.getMinutes().toString().padStart(2, '0');
  const period = h24 >= 12 ? 'PM' : 'AM';
  return `The time is ${h12}:${min} ${period}`;
}

export function formatCurrentDate(): string {
  const now = new Date();
  return `Today is ${now.toLocaleDateString(undefined, {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })}.`;
}

export function evaluateSimpleExpression(expression: string): number {
  const cleaned = expression.replace(/x/gi, '*').replace(/\s+/g, '');
  if (!/^[\d+\-*/().]+$/.test(cleaned)) {
    throw new Error('Invalid characters');
  }
  let pos = 0;

  function parseExpression(): number {
    let val = parseTerm();
    while (pos < cleaned.length && (cleaned[pos] === '+' || cleaned[pos] === '-')) {
      const op = cleaned[pos++];
      const right = parseTerm();
      val = op === '+' ? val + right : val - right;
    }
    return val;
  }

  function parseTerm(): number {
    let val = parseFactor();
    while (pos < cleaned.length && (cleaned[pos] === '*' || cleaned[pos] === '/')) {
      const op = cleaned[pos++];
      const right = parseFactor();
      if (op === '/' && right === 0) throw new Error('Division by zero');
      val = op === '*' ? val * right : val / right;
    }
    return val;
  }

  function parseFactor(): number {
    if (cleaned[pos] === '(') {
      pos++;
      const val = parseExpression();
      if (cleaned[pos] !== ')') throw new Error('Unbalanced parentheses');
      pos++;
      return val;
    }
    let sign = 1;
    if (cleaned[pos] === '-') {
      sign = -1;
      pos++;
    } else if (cleaned[pos] === '+') {
      pos++;
    }
    const start = pos;
    while (pos < cleaned.length && /[\d.]/.test(cleaned[pos])) {
      pos++;
    }
    if (start === pos) throw new Error('Expected number');
    const num = Number(cleaned.slice(start, pos));
    if (!Number.isFinite(num)) throw new Error('Invalid number');
    return sign * num;
  }

  const result = parseExpression();
  if (pos !== cleaned.length) throw new Error('Unexpected trailing input');
  return result;
}

export async function applyDeterministicRules(
  message: string,
  hooks: RulesMemoryHooks
): Promise<BrainReply | null> {
  const raw = message.trim();
  const normalized = raw.toLowerCase().replace(/[^a-z0-9\s]/g, '').trim();
  const lower = raw.toLowerCase();

  // Time (English + Tanglish)
  if (
    new Set([
      'what is the time',
      'whats the time',
      'what time is it',
      'tell me the time',
      'time',
      'time enna',
      'mani enna',
      'ipo time enna',
      'ippo time enna',
      'ippo mani enna',
    ]).has(normalized)
  ) {
    return { text: formatCurrentTime(), source: 'rule', intent: 'time' };
  }

  // Date / Day (English + Tanglish)
  if (
    new Set([
      'what is the date',
      'whats the date',
      'today date',
      'todays date',
      'what day is it',
      'date',
      'enna date',
      'innaiku enna date',
      'innaiku enna naal',
    ]).has(normalized)
  ) {
    return { text: formatCurrentDate(), source: 'rule', intent: 'date' };
  }

  // Greetings (English + Tanglish)
  if (
    new Set([
      'hello',
      'hi',
      'hey',
      'hello jarvis',
      'hi jarvis',
      'hey jarvis',
      'vanakkam',
      'vanakkam jarvis',
      'good morning',
      'good afternoon',
      'good evening',
      'kaalai vanakkam',
    ]).has(normalized)
  ) {
    const savedName = await hooks.getMemory('user_name');
    const nameSuffix = savedName ? ` ${savedName}` : '';
    return {
      text: normalized.includes('vanakkam')
        ? `Vanakkam${nameSuffix}! Epdi help pannalam?`
        : `Hello${nameSuffix}! How can I help?`,
      source: 'rule',
      intent: 'hello',
    };
  }

  // Tanglish / English small talk
  if (
    new Set([
      'epdi iruka',
      'eppadi iruka',
      'eppadi irukinga',
      'how are you',
      'how are you jarvis',
    ]).has(normalized)
  ) {
    return {
      text: normalized.includes('iruk')
        ? 'Nalla iruken! Ungalukku enna help venum?'
        : 'Running smoothly and ready to help. What do you need?',
      source: 'rule',
      intent: 'small_talk',
    };
  }

  if (new Set(['thanks', 'thank you', 'nandri', 'romba nandri', 'thanks jarvis']).has(normalized)) {
    return {
      text: normalized.includes('nandri') ? 'Paravala! Always ready to help.' : "You're welcome.",
      source: 'rule',
      intent: 'thanks',
    };
  }

  if (new Set(['good night', 'bye', 'goodbye', 'poi tu varen', 'poitu varen']).has(normalized)) {
    return {
      text: 'Standing by. Have a great rest!',
      source: 'rule',
      intent: 'goodbye',
    };
  }

  // Timers (English + Tanglish)
  if (
    new Set([
      'cancel timer',
      'cancel timers',
      'stop timer',
      'stop timers',
      'clear timer',
      'clear timers',
      'timer stop pannu',
      'timer cancel pannu',
    ]).has(normalized)
  ) {
    return {
      text: 'Cleared active timers.',
      action: 'cancel_timers',
      source: 'rule',
      intent: 'cancel_timers',
    };
  }

  const timerMatch = lower.match(
    /(?:set\s+(?:a\s+)?timer\s+(?:for\s+)?|start\s+(?:a\s+)?timer\s+(?:for\s+)?|timer\s+(?:for\s+)?|countdown\s+(?:for\s+)?)(.+)/i
  );
  if (timerMatch) {
    const durationSec = parseDurationSeconds(timerMatch[1]);
    if (durationSec) {
      const labelMatch = raw.match(/(?:for|named|called|label)\s+(.+)$/i);
      const possibleLabel = labelMatch?.[1]?.trim() || '';
      const cleanLabel =
        possibleLabel && !/^\d+\s*(?:h|hr|hrs|hour|hours|m|min|mins|minute|minutes|s|sec|secs|second|seconds)\b/i.test(possibleLabel)
          ? possibleLabel
          : `Timer (${formatDuration(durationSec)})`;
      return {
        text: `Timer started for ${formatDuration(durationSec)}.`,
        action: 'start_timer',
        actionData: {
          seconds: String(durationSec),
          label: cleanLabel,
        },
        source: 'rule',
        intent: 'timer',
      };
    }
  }

  // Relative reminders ("remind me in 10 minutes to stretch")
  const remindInMatch = raw.match(
    /remind\s+me\s+in\s+([\d.\s]+(?:hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?:\s+and\s+[\d.\s]+(?:minutes?|mins?|m|seconds?|secs?|s))?)\s+(?:to\s+|about\s+)?(.+)/i
  );
  if (remindInMatch) {
    const durationSec = parseDurationSeconds(remindInMatch[1]);
    const text = remindInMatch[2].trim();
    if (durationSec && text) {
      const whenIso = new Date(Date.now() + durationSec * 1000).toISOString();
      return {
        text: `Reminder set in ${formatDuration(durationSec)}: ${text}`,
        action: 'create_reminder',
        actionData: {
          text,
          whenAt: whenIso,
        },
        source: 'rule',
        intent: 'reminder',
      };
    }
  }

  // Memory management
  if (normalized === 'forget my name' || normalized === 'en peru marandhuru') {
    await hooks.deleteMemory('user_name');
    return { text: 'I forgot your name.', source: 'rule', intent: 'forget_name' };
  }

  if (normalized === 'what do you remember') {
    return {
      text: 'I can export and list remembered facts from the Memory screen.',
      source: 'rule',
      intent: 'memory_help',
    };
  }

  const rememberMatch = lower.match(
    /^(?:remember(?:\s+my\s+name)?(?:\s+(?:is|as))?|my\s+name\s+is|call\s+me|en\s+peru)\s+(.+)$/i
  );
  if (rememberMatch) {
    const name = raw.slice(raw.length - rememberMatch[1].length).trim();
    if (name && name.toLowerCase() !== 'enna' && hooks.memoryEnabled !== false) {
      await hooks.setMemory('user_name', name);
      return {
        text: `I'll remember your name as ${name}.`,
        source: 'rule',
        intent: 'remember_name',
      };
    }
  }

  if (
    new Set([
      'whats my name',
      'what is my name',
      'tell me my name',
      'en peru enna',
      'ennoda peru enna',
    ]).has(normalized)
  ) {
    const name = await hooks.getMemory('user_name');
    return {
      text: name ? `Your name is ${name}.` : "I don't know your name yet.",
      source: 'rule',
      intent: 'recall_name',
      action: 'recall_name',
    };
  }

  const noteMatch = lower.match(
    /^(?:take\s+a\s+note|take\s+note|write\s+down|remember\s+to|save\s+a\s+note|note\s+pannu)\s*(?:that\s+|to\s+)?(.+)$/i
  );
  if (noteMatch) {
    const noteText = raw.slice(raw.length - noteMatch[1].length).trim();
    if (noteText) {
      return {
        text: `Preparing to save note: ${noteText}`,
        action: 'create_note',
        actionData: {
          text: noteText,
        },
        source: 'rule',
        intent: 'take_note',
      };
    }
  }

  if (lower.includes('open youtube music') || lower.includes('open youtube')) {
    const appName = lower.includes('music') ? 'YouTube Music' : 'YouTube';
    return {
      text: `Opening ${appName}`,
      action: 'open_app',
      actionData: { app: appName },
      source: 'rule',
      intent: 'open_app',
    };
  }

  const mathMatch = lower.match(
    /^(?:calculate|compute)\s+(.+)$|^(?:what\s+is)\s+([\d.+\-*/x ()]+)$/i
  );
  if (mathMatch) {
    const expr = (mathMatch[1] || mathMatch[2] || '').trim();
    if (expr && /[\d]/.test(expr)) {
      try {
        const result = evaluateSimpleExpression(expr);
        const formatted = Number.isInteger(result)
          ? String(result)
          : String(Number(result.toFixed(6)));
        return {
          text: `The result is ${formatted}`,
          source: 'rule',
          intent: 'calculate',
        };
      } catch {
        // Fall through
      }
    }
  }

  return null;
}
