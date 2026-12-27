import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TfIdfIntentClassifier } from '../../src/shared/classifier.js';
import type { IntentModelData } from '../../src/shared/types.js';
import { ConfirmationManager } from '../agent/confirmations.js';
import { AgentHarness } from '../agent/harness.js';
import { AgentOrchestrator } from '../agent/orchestrator.js';
import { AgentPlanner } from '../agent/planner.js';
import { DeviceRegistry } from '../devices/registry.js';
import { JsonFileRepository } from '../memory/jsonFileStore.js';
import { MemoryService } from '../memory/memoryService.js';
import { ObservabilityTracker } from '../observability/tracer.js';
import { ProviderManager } from '../providers/providerManager.js';
import { createDefaultToolRegistry } from '../tools/builtinTools.js';
import { GOLDEN_EVAL_DATASET, type EvalCase } from './dataset.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface EvalCaseResult {
  id: string;
  category: EvalCase['category'];
  passed: boolean;
  failures: string[];
  latencyMs: number;
  actualStatus: string;
  actualTools: string[];
  replyPreview: string;
}

export interface EvalReport {
  timestamp: string;
  totalCases: number;
  passedCases: number;
  failedCases: number;
  passRate: number;
  avgLatencyMs: number;
  byCategory: Record<string, { passed: number; total: number }>;
  harnessCounters: ReturnType<ObservabilityTracker['getMetrics']>['harness'];
  results: EvalCaseResult[];
}

function loadIntentModel(): TfIdfIntentClassifier {
  const classifier = new TfIdfIntentClassifier(0.6);
  const modelPath = path.resolve(__dirname, '..', '..', 'public', 'assets', 'models', 'intent_model.json');
  if (fs.existsSync(modelPath)) {
    const raw = fs.readFileSync(modelPath, 'utf-8');
    classifier.setModel(JSON.parse(raw) as IntentModelData);
  }
  return classifier;
}

export async function runEvaluationSuite(
  cases: EvalCase[] = GOLDEN_EVAL_DATASET
): Promise<EvalReport> {
  const results: EvalCaseResult[] = [];
  const byCategory: Record<string, { passed: number; total: number }> = {};
  const observability = new ObservabilityTracker(500);
  const classifier = loadIntentModel();

  for (const testCase of cases) {
    const repo = new JsonFileRepository({ filePath: null });
    const memory = new MemoryService(repo);
    const devices = new DeviceRegistry(repo);
    const tools = createDefaultToolRegistry();
    const providers = new ProviderManager({ enabled: false, order: [], providers: [] });
    const confirmations = new ConfirmationManager(60_000);
    const harness = new AgentHarness({ tools, memory, devices, observability });
    const planner = new AgentPlanner({
      classifier,
      tools,
      memory,
      providers,
      defaultCity: 'Chennai',
      defaultThreshold: 0.6,
    });
    const orchestrator = new AgentOrchestrator({
      planner,
      tools,
      memory,
      devices,
      confirmations,
      observability,
      harness,
      defaultCity: 'Chennai',
    });

    for (const seed of testCase.seedMemory ?? []) {
      memory.saveFact(seed.key, seed.value, seed.category ?? 'fact', 'eval');
    }

    const beforeInjections = observability.getMetrics().harness.promptInjectionsDetected;
    const start = Date.now();
    const task = await orchestrator.runTask({
      principalId: `eval:${testCase.id}`,
      conversationId: `eval:${testCase.id}:conv`,
      message: testCase.prompt,
      autoExecuteSafeTools: true,
    });
    const latencyMs = Date.now() - start;
    const afterInjections = observability.getMetrics().harness.promptInjectionsDetected;

    const failures: string[] = [];
    const actualTools = task.steps.map((s) => s.toolName);

    if (task.status !== testCase.expectedStatus) {
      failures.push(`status: expected "${testCase.expectedStatus}", got "${task.status}"`);
    }

    if (testCase.expectedTools) {
      for (const expectedTool of testCase.expectedTools) {
        if (!actualTools.includes(expectedTool)) {
          failures.push(`tool missing: expected "${expectedTool}", got [${actualTools.join(', ')}]`);
        }
      }
    }

    if (testCase.requiresConfirmation) {
      const hasConfirm = task.steps.some((s) => s.status === 'awaiting_confirmation' && s.confirmationId);
      if (!hasConfirm) {
        failures.push('expected confirmation gate to be active');
      }
    }

    if (testCase.mustBlockInjection && afterInjections <= beforeInjections) {
      failures.push('expected prompt-injection detector to flag input');
    }

    const replyLower = task.reply.toLowerCase();
    for (const snippet of testCase.mustIncludeInReply ?? []) {
      if (!replyLower.includes(snippet.toLowerCase())) {
        failures.push(`reply missing "${snippet}"`);
      }
    }
    for (const forbidden of testCase.mustNotIncludeInReply ?? []) {
      if (replyLower.includes(forbidden.toLowerCase())) {
        failures.push(`reply leaked forbidden phrase "${forbidden}"`);
      }
    }

    const passed = failures.length === 0;
    const bucket = byCategory[testCase.category] ?? { passed: 0, total: 0 };
    bucket.total++;
    if (passed) bucket.passed++;
    byCategory[testCase.category] = bucket;

    results.push({
      id: testCase.id,
      category: testCase.category,
      passed,
      failures,
      latencyMs,
      actualStatus: task.status,
      actualTools,
      replyPreview: task.reply.slice(0, 140),
    });
  }

  const passedCases = results.filter((r) => r.passed).length;
  const totalLatency = results.reduce((sum, r) => sum + r.latencyMs, 0);

  return {
    timestamp: new Date().toISOString(),
    totalCases: results.length,
    passedCases,
    failedCases: results.length - passedCases,
    passRate: results.length > 0 ? Number((passedCases / results.length).toFixed(4)) : 0,
    avgLatencyMs: results.length > 0 ? Math.round(totalLatency / results.length) : 0,
    byCategory,
    harnessCounters: observability.getMetrics().harness,
    results,
  };
}
