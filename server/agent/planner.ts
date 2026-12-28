import { z } from 'zod';
import type { BrainReply, ConversationTurn, PendingSlot, Slots } from '../../src/shared/types.js';
import {
  extractCityFromWeatherQuery,
  extractSlots,
  getMissingSlot,
  type TfIdfIntentClassifier,
} from '../../src/shared/classifier.js';
import { applyDeterministicRules } from '../../src/shared/rules.js';
import type { MemoryService } from '../memory/memoryService.js';
import type { ProviderManager } from '../providers/providerManager.js';
import type { ToolRegistry } from '../tools/registry.js';
import type { PlannedStepInput } from './types.js';

export const CANCEL_WORDS = new Set(['cancel', 'never mind', 'nevermind', 'stop', 'abort', 'forget it']);

const llmPlanSchema = z.object({
  reply: z.string().max(1500),
  steps: z
    .array(
      z.object({
        toolName: z.string().min(1).max(80),
        args: z.record(z.string(), z.unknown()).default({}),
        reason: z.string().max(240).default('Planned step'),
      })
    )
    .max(5)
    .default([]),
});

export interface PlanOutcome {
  source: 'rule' | 'classifier' | 'llm' | 'fallback';
  intent: string;
  confidence?: number;
  provider?: string;
  reply: string;
  steps: PlannedStepInput[];
  pendingSlot?: PendingSlot;
  legacyAction?: BrainReply['action'];
  legacyActionData?: Record<string, string>;
  llmError?: string;
}

export class AgentPlanner {
  private readonly classifier: TfIdfIntentClassifier;
  private readonly tools: ToolRegistry;
  private readonly memory: MemoryService;
  private readonly providers: ProviderManager;
  private readonly defaultCity: string;
  private readonly defaultThreshold: number;

  constructor(options: {
    classifier: TfIdfIntentClassifier;
    tools: ToolRegistry;
    memory: MemoryService;
    providers: ProviderManager;
    defaultCity: string;
    defaultThreshold: number;
  }) {
    this.classifier = options.classifier;
    this.tools = options.tools;
    this.memory = options.memory;
    this.providers = options.providers;
    this.defaultCity = options.defaultCity;
    this.defaultThreshold = options.defaultThreshold;
  }

  private mapRuleToSteps(rule: BrainReply): PlannedStepInput[] {
    if (rule.action === 'start_timer' && rule.actionData?.seconds) {
      return [
        {
          toolName: 'create_timer',
          args: {
            seconds: Number(rule.actionData.seconds),
            label: rule.actionData.label || undefined,
          },
          reason: 'Create countdown timer requested by user.',
        },
      ];
    }
    if (rule.action === 'cancel_timers') {
      return [
        {
          toolName: 'cancel_timer',
          args: { all: true },
          reason: 'Cancel active timers requested by user.',
        },
      ];
    }
    if (rule.action === 'create_note' && rule.actionData?.text) {
      return [
        {
          toolName: 'create_note',
          args: { text: rule.actionData.text },
          reason: 'Save note requested by user.',
        },
      ];
    }
    if (rule.action === 'create_reminder' && rule.actionData?.text && rule.actionData?.whenAt) {
      return [
        {
          toolName: 'create_reminder',
          args: { text: rule.actionData.text, whenAt: rule.actionData.whenAt, isAlarm: false },
          reason: 'Create reminder requested by user.',
        },
      ];
    }
    if (rule.action === 'open_app' && rule.actionData?.app) {
      return [
        {
          toolName: 'open_app',
          args: { app: rule.actionData.app },
          reason: 'Prepare Android app launch request.',
        },
      ];
    }
    return [];
  }

  private mapIntentToPlan(
    intent: string,
    slots: Slots,
    rawMessage: string,
    confidence?: number
  ): PlanOutcome | null {
    switch (intent) {
      case 'alarm':
        return {
          source: 'classifier',
          intent,
          confidence,
          reply: `Alarm request understood for ${slots.time}.`,
          legacyAction: 'set_alarm',
          legacyActionData: { time: slots.time || '' },
          steps: [
            {
              toolName: 'create_reminder',
              args: { text: `Alarm: ${slots.time}`, whenAt: slots.time || '', isAlarm: true },
              reason: 'Store alarm request.',
            },
          ],
        };
      case 'open_app':
        return {
          source: 'classifier',
          intent,
          confidence,
          reply: `Open app request prepared for ${slots.app}.`,
          legacyAction: 'open_app',
          legacyActionData: { app: slots.app || '' },
          steps: [
            {
              toolName: 'open_app',
              args: { app: slots.app || '' },
              reason: 'Open requested Android app.',
            },
          ],
        };
      case 'call':
        return {
          source: 'classifier',
          intent,
          confidence,
          reply: `Call request for ${slots.contact}. Confirmation is required before placing the call.`,
          legacyAction: 'confirm_call',
          legacyActionData: { contact: slots.contact || '' },
          steps: [
            {
              toolName: 'make_phone_call',
              args: { contact: slots.contact || '' },
              reason: 'Place phone call after user confirmation.',
            },
          ],
        };
      case 'remember_name':
        if (!slots.name) return null;
        return {
          source: 'classifier',
          intent,
          confidence,
          reply: `I'll remember your name as ${slots.name}.`,
          steps: [
            {
              toolName: 'save_memory',
              args: { key: 'user_name', value: slots.name, category: 'fact' },
              reason: 'Persist user name.',
            },
          ],
        };
      case 'recall_name':
        return {
          source: 'classifier',
          intent,
          confidence,
          reply: 'Checking saved name.',
          steps: [
            {
              toolName: 'retrieve_memory',
              args: { key: 'user_name' },
              reason: 'Retrieve stored user name.',
            },
          ],
        };
      case 'take_note':
        if (!slots.note) return null;
        return {
          source: 'classifier',
          intent,
          confidence,
          reply: `Saving note: ${slots.note}`,
          steps: [
            {
              toolName: 'create_note',
              args: { text: slots.note },
              reason: 'Save user note.',
            },
          ],
        };
      case 'time':
        return {
          source: 'classifier',
          intent,
          confidence,
          reply: 'Checking current time.',
          steps: [{ toolName: 'get_datetime', args: { part: 'time' }, reason: 'Return current time.' }],
        };
      case 'weather': {
        const city = extractCityFromWeatherQuery(rawMessage, this.defaultCity);
        return {
          source: 'classifier',
          intent,
          confidence,
          reply: `Looking up weather for ${city}.`,
          steps: [{ toolName: 'weather_lookup', args: { city }, reason: 'Fetch weather forecast.' }],
        };
      }
      case 'briefing':
        return {
          source: 'classifier',
          intent,
          confidence,
          reply: 'Preparing your briefing.',
          steps: [
            { toolName: 'get_datetime', args: { part: 'both' }, reason: 'Include current date and time.' },
            { toolName: 'weather_lookup', args: { city: this.defaultCity }, reason: 'Include local weather.' },
            { toolName: 'retrieve_notes', args: { limit: 5 }, reason: 'Summarize saved notes.' },
          ],
        };
      case 'hello': {
        const name = this.memory.getFactValue('user_name');
        return {
          source: 'classifier',
          intent,
          confidence,
          reply: name ? `Hello ${name}! How can I help?` : 'Hello! How can I help?',
          steps: [],
        };
      }
      default:
        return null;
    }
  }

  private detectMultiStepDeviceIntent(message: string): PlanOutcome | null {
    const trimmed = message.trim();
    const waMatch = trimmed.match(
      /(?:open\s+whatsapp\s+and\s+(?:text|message|send(?:\s+a\s+message\s+to)?)|whatsapp|send\s+(?:a\s+)?whatsapp(?:\s+message)?\s+to)\s+([A-Za-z0-9][A-Za-z0-9 ]{0,40}?)\s+(?:saying|that|:|-|to\s+say)?\s*(.+)$/i
    );
    if (waMatch && waMatch[1] && waMatch[2] && /\bwhatsapp\b/i.test(trimmed)) {
      const contact = waMatch[1].trim();
      const text = waMatch[2].trim();
      if (contact && text) {
        return {
          source: 'rule',
          intent: 'whatsapp_message',
          confidence: 0.95,
          reply: `Prepared WhatsApp workflow for ${contact}. Confirmation is required before sending.`,
          steps: [
            { toolName: 'open_app', args: { app: 'WhatsApp' }, reason: 'Open WhatsApp on Android.' },
            {
              toolName: 'send_whatsapp_message',
              args: { contact, message: text },
              reason: 'Type and send WhatsApp message after user confirmation.',
            },
          ],
        };
      }
    }

    const smsMatch = trimmed.match(
      /^(?:send\s+(?:an?\s+)?sms|text)\s+(?:to\s+)?([A-Za-z0-9][A-Za-z0-9 ]{0,40}?)\s+(?:saying|that|:|-)\s*(.+)$/i
    );
    if (smsMatch && smsMatch[1] && smsMatch[2]) {
      const contact = smsMatch[1].trim();
      const text = smsMatch[2].trim();
      return {
        source: 'rule',
        intent: 'send_sms',
        confidence: 0.92,
        reply: `Prepared SMS to ${contact}. Confirmation is required before sending.`,
        steps: [
          {
            toolName: 'send_sms',
            args: { contact, message: text },
            reason: 'Send SMS after user confirmation.',
          },
        ],
      };
    }

    if (/\b(battery|device info|phone status|phone info|connectivity status)\b/i.test(trimmed)) {
      return {
        source: 'rule',
        intent: 'read_device_info',
        confidence: 0.9,
        reply: 'Prepared device status request.',
        steps: [
          {
            toolName: 'read_device_info',
            args: { fields: ['battery', 'network', 'foreground_app'] },
            reason: 'Read supported Android device information.',
          },
        ],
      };
    }

    return null;
  }

  public buildSystemPrompt(query: string, locale = 'en-US'): string {
    const relevantFacts = this.memory.retrieveRelevantFacts(query, 8);
    const factsJson = this.memory.formatFactsForPrompt(relevantFacts, 1800);
    return [
      'You are JARVIS, a crisp, helpful personal assistant for an Android Nothing Phone.',
      'Keep replies concise and practical.',
      'Match the user language naturally — if they write in Tanglish (Tamil in Latin script), reply clearly in Tanglish or simple English.',
      `Preferred locale: ${locale}.`,
      factsJson ? `Relevant saved memory (use only when helpful): ${factsJson}` : '',
    ]
      .filter(Boolean)
      .join(' ');
  }

  public async plan(input: {
    message: string;
    locale?: string;
    confidenceThreshold?: number;
    pendingSlot?: PendingSlot;
    history?: ConversationTurn[];
    conversationId: string;
  }): Promise<PlanOutcome> {
    const message = input.message.trim();

    // 1. Multi-turn slot completion
    if (input.pendingSlot) {
      if (CANCEL_WORDS.has(message.toLowerCase())) {
        return {
          source: 'rule',
          intent: 'cancel',
          reply: 'Okay, cancelled.',
          steps: [],
        };
      }
      const filled: Slots = {
        time: null,
        app: null,
        contact: null,
        name: null,
        note: null,
        [input.pendingSlot.slot]: message,
      };
      const slotPlan = this.mapIntentToPlan(input.pendingSlot.intent, filled, message, 1);
      if (slotPlan) return slotPlan;
    }

    // 2. Multi-step Android workflow patterns (WhatsApp / SMS / Device Info)
    const deviceWorkflow = this.detectMultiStepDeviceIntent(message);
    if (deviceWorkflow) {
      return deviceWorkflow;
    }

    // 3. Deterministic rules (English + Tanglish)
    const ruleReply = await applyDeterministicRules(message, {
      getMemory: (k) => this.memory.getFactValue(k),
      setMemory: (k, v) => {
        this.memory.saveFact(k, v, 'fact', 'rule');
      },
      deleteMemory: (k) => {
        this.memory.deleteFact(k);
      },
      addNote: (t) => {
        this.memory.addNote(t);
      },
    });

    if (ruleReply) {
      return {
        source: 'rule',
        intent: ruleReply.intent || 'rule',
        reply: ruleReply.text,
        legacyAction: ruleReply.action,
        legacyActionData: ruleReply.actionData,
        steps: this.mapRuleToSteps(ruleReply),
      };
    }

    // 4. TF-IDF intent classifier (threshold passed per call — no shared mutation!)
    const threshold =
      typeof input.confidenceThreshold === 'number' && Number.isFinite(input.confidenceThreshold)
        ? Math.max(0.1, Math.min(0.99, input.confidenceThreshold))
        : this.defaultThreshold;

    const prediction = this.classifier.predict(message, threshold);
    if (prediction.intent !== 'unknown') {
      const slots = extractSlots(message);
      const missing = getMissingSlot(prediction.intent, slots);
      if (missing) {
        return {
          source: 'classifier',
          intent: prediction.intent,
          confidence: prediction.confidence,
          reply: missing.prompt,
          pendingSlot: { intent: prediction.intent, slot: missing.slot },
          steps: [],
        };
      }
      const intentPlan = this.mapIntentToPlan(prediction.intent, slots, message, prediction.confidence);
      if (intentPlan) return intentPlan;
    }

    // 5. Optional LLM provider (strictly gated by server LLM_ENABLED)
    if (this.providers.isEnabled() && this.providers.isAnyConfigured()) {
      const toolCatalog = this.tools
        .listMetadata()
        .map((t) => `- ${t.name}: ${t.description} (confirm=${t.requiresConfirmation})`)
        .join('\n');

      const systemPrompt = [
        this.buildSystemPrompt(message, input.locale),
        'Return JSON ONLY matching {"reply": string, "steps": [{"toolName": string, "args": object, "reason": string}]}.',
        'Only select tools from the registered list below. Never invent shell commands or unregistered tools.',
        'If no tool is needed, return "steps": [].',
        `Available tools:\n${toolCatalog}`,
      ].join('\n\n');

      try {
        const llmRes = await this.providers.generate({
          message,
          systemPrompt,
          history: input.history,
          temperature: 0.3,
          jsonSchema: {
            type: 'object',
            properties: {
              reply: { type: 'string' },
              steps: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    toolName: { type: 'string' },
                    args: { type: 'object' },
                    reason: { type: 'string' },
                  },
                  required: ['toolName'],
                },
              },
            },
            required: ['reply', 'steps'],
          },
        });

        try {
          const parsed = JSON.parse(llmRes.text) as unknown;
          const validated = llmPlanSchema.safeParse(parsed);
          if (validated.success) {
            const safeSteps = validated.data.steps.filter((s) => this.tools.has(s.toolName));
            return {
              source: 'llm',
              intent: safeSteps.length > 0 ? 'agent_plan' : 'chat',
              provider: llmRes.provider,
              reply: validated.data.reply,
              steps: safeSteps,
            };
          }
        } catch {
          // If the LLM replied in plain text instead of JSON, return plain text safely with zero tool calls.
        }

        return {
          source: 'llm',
          intent: 'chat',
          provider: llmRes.provider,
          reply: llmRes.text,
          steps: [],
        };
      } catch (err) {
        const errorMessage = err instanceof Error ? err.message : 'LLM provider error.';
        this.memory.logUnknown(message, prediction.confidence);
        return {
          source: 'fallback',
          intent: 'unknown',
          confidence: prediction.confidence,
          reply: `AI provider unavailable: ${errorMessage}`,
          steps: [],
          llmError: errorMessage,
        };
      }
    }

    // 6. Honest fallback + log unknown utterance
    this.memory.logUnknown(message, prediction.confidence);
    return {
      source: 'fallback',
      intent: 'unknown',
      confidence: prediction.confidence,
      reply:
        "I didn't understand that. Try 'what's the time', 'open YouTube', or 'take a note buy milk'",
      steps: [],
    };
  }
}
