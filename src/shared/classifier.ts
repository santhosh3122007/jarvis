import type { IntentModelData, IntentPrediction, Slots } from './types';

export class TfIdfIntentClassifier {
  private model: IntentModelData | null = null;
  public threshold: number;

  constructor(threshold = 0.6, initialModel?: IntentModelData) {
    this.threshold = threshold;
    if (initialModel) {
      this.model = initialModel;
    }
  }

  public setModel(model: IntentModelData): void {
    this.model = model;
  }

  public isLoaded(): boolean {
    return this.model !== null;
  }

  public predict(message: string, thresholdOverride?: number): IntentPrediction {
    if (!this.model) {
      return { intent: 'unknown', confidence: 0 };
    }

    const effectiveThreshold =
      typeof thresholdOverride === 'number' && Number.isFinite(thresholdOverride)
        ? Math.max(0.1, Math.min(0.99, thresholdOverride))
        : this.threshold;

    const model = this.model;
    const wordCfg = model.tfidf.word;
    const charCfg = model.tfidf.char;

    const wordVector = wordCfg ? this.buildVector(message, wordCfg) : new Map<number, number>();
    const charVector = charCfg ? this.buildVector(message, charCfg) : new Map<number, number>();

    const wordOffset = 0;
    const charOffset = wordCfg ? Object.keys(wordCfg.vocabulary).length : 0;

    const logits: number[] = [];
    for (let labelIdx = 0; labelIdx < model.coefficients.length; labelIdx++) {
      let score = model.intercepts[labelIdx];
      const row = model.coefficients[labelIdx];

      for (const [idx, val] of wordVector.entries()) {
        score += val * row[wordOffset + idx];
      }
      for (const [idx, val] of charVector.entries()) {
        score += val * row[charOffset + idx];
      }
      logits.push(score);
    }

    const maxLogit = Math.max(...logits);
    let sumExp = 0;
    let bestIdx = 0;
    let bestExp = -1;

    for (let i = 0; i < logits.length; i++) {
      const e = Math.exp(logits[i] - maxLogit);
      sumExp += e;
      if (e > bestExp) {
        bestExp = e;
        bestIdx = i;
      }
    }

    const confidence = sumExp > 0 ? bestExp / sumExp : 0;
    const allScores = logits
      .map((val, i) => ({
        intent: model.labels[i],
        confidence: sumExp > 0 ? Math.exp(val - maxLogit) / sumExp : 0,
      }))
      .sort((a, b) => b.confidence - a.confidence);

    if (confidence < effectiveThreshold) {
      return { intent: 'unknown', confidence, topScores: allScores };
    }

    return {
      intent: model.labels[bestIdx],
      confidence,
      topScores: allScores,
    };
  }

  public getLabels(): string[] {
    return this.model ? [...this.model.labels] : [];
  }

  private buildVector(message: string, config: NonNullable<IntentModelData['tfidf']['word']>): Map<number, number> {
    const vocabulary = config.vocabulary;
    const idf = config.idf;
    const [minN, maxN] = config.ngram_range;
    const counts = new Map<number, number>();

    if (config.analyzer === 'word') {
      const terms = message
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((v) => v.length > 0);

      for (let n = minN; n <= maxN; n++) {
        for (let i = 0; i + n <= terms.length; i++) {
          const term = terms.slice(i, i + n).join(' ');
          const index = vocabulary[term];
          if (index !== undefined) {
            counts.set(index, (counts.get(index) ?? 0) + 1);
          }
        }
      }
    } else if (config.analyzer === 'char_wb') {
      // Match scikit-learn char_wb: pad each whitespace-delimited token with spaces
      const words = message
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => w.length > 0);

      for (const word of words) {
        const padded = ` ${word} `;
        for (let n = minN; n <= maxN; n++) {
          for (let i = 0; i + n <= padded.length; i++) {
            const term = padded.slice(i, i + n);
            const index = vocabulary[term];
            if (index !== undefined) {
              counts.set(index, (counts.get(index) ?? 0) + 1);
            }
          }
        }
      }
    } else {
      const text = ` ${message} `;
      for (let n = minN; n <= maxN; n++) {
        for (let i = 0; i + n <= text.length; i++) {
          const term = text.slice(i, i + n).toLowerCase();
          const index = vocabulary[term];
          if (index !== undefined) {
            counts.set(index, (counts.get(index) ?? 0) + 1);
          }
        }
      }
    }

    const result = new Map<number, number>();
    let norm = 0;
    for (const [idx, tf] of counts.entries()) {
      const val = tf * idf[idx];
      result.set(idx, val);
      norm += val * val;
    }

    if (norm === 0) return result;
    const length = Math.sqrt(norm);
    for (const [idx, val] of result.entries()) {
      result.set(idx, val / length);
    }
    return result;
  }
}

export function extractSlots(message: string): Slots {
  const text = message.trim();

  const timeMatch = text.match(
    /\b(?:at|for)?\s*((?:[01]?\d|2[0-3])(?:[:.]\d{1,2})?\s*(?:a\.?m\.?|p\.?m\.?|morning|evening|night|noon)?)\b/i
  );
  const appMatch = text.match(/(?:open|launch|start)\s+(?:the\s+)?(?:app\s+)?(.+)/i);
  const contactMatch = text.match(/(?:call|phone|dial)\s+(?:my\s+)?(.+)/i);
  const nameMatch = text.match(
    /(?:remember(?:\s+my\s+name)?(?:\s+(?:is|as))?|my\s+name\s+(?:is|akku)?|call\s+me)\s+([A-Za-z][A-Za-z -]{1,30})/i
  );
  const noteMatch = text.match(
    /(?:take\s+a?\s*note|write\s+(?:this\s+)?down|remember\s+to|save\s+a?\s*note)\s*(?:that\s+|to\s+)?(.+)/i
  );

  return {
    time: timeMatch?.[1]?.trim() || null,
    app: appMatch?.[1]?.trim() || null,
    contact: contactMatch?.[1]?.trim() || null,
    name: nameMatch?.[1]?.trim() || null,
    note: noteMatch?.[1]?.trim() || null,
  };
}

const REQUIRED_SLOTS: Record<string, keyof Slots> = {
  alarm: 'time',
  open_app: 'app',
  call: 'contact',
  remember_name: 'name',
  take_note: 'note',
};

const FOLLOW_UP_PROMPTS: Record<keyof Slots, string> = {
  time: 'What time should I set it for?',
  app: 'Which app should I open?',
  contact: 'Who should I call?',
  name: 'What name should I remember?',
  note: 'What should I write in the note?',
};

export function getMissingSlot(
  intent: string,
  slots: Slots
): { slot: keyof Slots; prompt: string } | null {
  const required = REQUIRED_SLOTS[intent];
  if (required && !slots[required]) {
    return { slot: required, prompt: FOLLOW_UP_PROMPTS[required] };
  }
  return null;
}

export function getMissingSlotFollowUp(intent: string, slots: Slots): string | null {
  return getMissingSlot(intent, slots)?.prompt ?? null;
}

export function extractCityFromWeatherQuery(message: string, fallbackCity: string): string {
  const match = message.match(/\b(?:in|at|for)\s+([A-Za-z][A-Za-z\s-]{1,40})$/i);
  if (match && match[1]) {
    return match[1].trim();
  }
  return fallbackCity;
}

export function parseAlarmTime(raw: string): Date | null {
  const text = raw.trim().toLowerCase();
  if (!text) return null;

  const now = new Date();
  const target = new Date(now);
  target.setSeconds(0, 0);

  if (text.includes('noon')) {
    target.setHours(12, 0, 0, 0);
  } else if (text.includes('midnight')) {
    target.setHours(0, 0, 0, 0);
  } else {
    const match = text.match(/(\d{1,2})(?:[:.](\d{1,2}))?\s*(a\.?m\.?|p\.?m\.?|morning|evening|night)?/i);
    if (!match) return null;

    let hour = Number(match[1]);
    const minute = match[2] ? Number(match[2]) : 0;
    const suffix = (match[3] || '').replace(/\./g, '');

    if (hour > 23 || minute > 59) return null;

    if (suffix === 'pm' || suffix === 'evening' || suffix === 'night') {
      if (hour < 12) hour += 12;
      if (suffix === 'night' && hour === 12) hour = 0;
    } else if (suffix === 'am' || suffix === 'morning') {
      if (hour === 12) hour = 0;
    }

    target.setHours(hour, minute, 0, 0);
  }

  if (target.getTime() <= now.getTime()) {
    target.setDate(target.getDate() + 1);
  }
  return target;
}

export function parseDurationSeconds(raw: string): number | null {
  const text = raw.toLowerCase();
  let total = 0;
  let matched = false;

  const hourMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours|mani\s*neram)\b/);
  if (hourMatch) {
    total += Number(hourMatch[1]) * 3600;
    matched = true;
  }

  const minMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes|nimisham|nimidam)\b/);
  if (minMatch) {
    total += Number(minMatch[1]) * 60;
    matched = true;
  }

  const secMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds|nodigal|vinadi)\b/);
  if (secMatch) {
    total += Number(secMatch[1]);
    matched = true;
  }

  if (!matched || !Number.isFinite(total) || total <= 0) {
    return null;
  }

  return Math.max(1, Math.min(86400 * 7, Math.round(total)));
}

export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (h > 0) return `${h}:${pad(m)}:${pad(s)}`;
  return `${pad(m)}:${pad(s)}`;
}
