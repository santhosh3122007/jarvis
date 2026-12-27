import { runEvaluationSuite } from './evaluator.js';

async function main() {
  const report = await runEvaluationSuite();
  console.log(JSON.stringify(report, null, 2));
  if (report.failedCases > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('Evaluation failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
