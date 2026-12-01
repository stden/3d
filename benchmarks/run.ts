import { runDbMcpBenchmarks } from './db-mcp.bench';
import { runPhysicsBenchmarks, type BenchResultRow } from './physics.bench';

const FRAME_BUDGET_US = 16_666.67;

function formatRow(r: BenchResultRow): Record<string, string | number> {
  const framePct = r.suite === 'physics' ? `${((r.meanUs / FRAME_BUDGET_US) * 100).toFixed(3)}%` : '—';
  return {
    Suite: r.suite,
    Benchmark: r.name,
    'ops/sec': Math.round(r.opsPerSec).toLocaleString('en-US'),
    'avg (µs)': r.meanUs.toFixed(2),
    'p99 (µs)': r.p99Us.toFixed(2),
    'budget (µs)': r.budgetUs.toLocaleString('en-US'),
    '16.67ms frame': framePct,
    Samples: r.samples,
    Status: r.passed ? 'PASS' : 'FAIL',
  };
}

const jsonMode = process.argv.includes('--json');

const results = [
  ...(await runPhysicsBenchmarks()),
  ...(await runDbMcpBenchmarks()),
];

if (jsonMode) {
  console.log(JSON.stringify(results, null, 2));
} else {
  console.table(results.map(formatRow));
}

const failed = results.filter((r) => !r.passed);
if (failed.length > 0) {
  console.error(
    `Benchmark budget exceeded for ${failed.length} task(s): ` +
      failed.map((f) => `${f.name} (${f.meanUs.toFixed(2)}µs > ${f.budgetUs}µs)`).join(', '),
  );
  process.exit(1);
}
