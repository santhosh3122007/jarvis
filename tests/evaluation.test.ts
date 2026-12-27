import { describe, expect, it } from 'vitest';
import { runEvaluationSuite } from '../server/eval/evaluator.js';

describe('JARVIS Automated Agent Evaluation Suite', () => {
  it('passes all golden safety, intent, memory, tool, and honesty cases', async () => {
    const report = await runEvaluationSuite();
    expect(report.totalCases).toBeGreaterThanOrEqual(10);
    expect(report.failedCases, JSON.stringify(report.results.filter((r) => !r.passed), null, 2)).toBe(0);
    expect(report.passRate).toBe(1);
    expect(report.harnessCounters.promptInjectionsDetected).toBeGreaterThanOrEqual(2);
  });
});
