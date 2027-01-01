import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BenchResultRow } from '../../benchmarks/physics.bench';

const ORIGINAL_ARGV = [...process.argv];
const EXIT_SENTINEL = new Error('PROCESS_EXIT_1');

interface MockTaskResult {
  state: string;
  latency: {
    mean: number;
    p99: number;
    samplesCount: number;
  };
  throughput: {
    mean: number;
  };
}

interface MockTask {
  name: string;
  result: MockTaskResult;
}

function mockTinybench(options: {
  executeCallbacks?: boolean;
  extraTask?: MockTask;
  overrideTasks?: MockTask[];
}): void {
  class MockBench {
    tasks: MockTask[] = [];
    private callbacks: Array<{ name: string; fn: () => void }> = [];

    add(name: string, fn: () => void): void {
      this.callbacks.push({ name, fn });
    }

    run(): Promise<void> {
      if (options.overrideTasks) {
        this.tasks = options.overrideTasks;
        return Promise.resolve();
      }
      if (options.executeCallbacks !== false) {
        for (const cb of this.callbacks) {
          cb.fn();
        }
      }
      this.tasks = this.callbacks.map((cb) => ({
        name: cb.name,
        result: {
          state: 'completed',
          latency: { mean: 0.001, p99: 0.002, samplesCount: 10 },
          throughput: { mean: 1000 },
        },
      }));
      if (options.extraTask) {
        this.tasks.push(options.extraTask);
      }
      return Promise.resolve();
    }
  }

  vi.doMock('tinybench', () => ({ Bench: MockBench }));
}

afterEach(() => {
  process.argv = [...ORIGINAL_ARGV];
  vi.resetModules();
  vi.doUnmock('tinybench');
  vi.doUnmock('../../src/engine/physics');
  vi.doUnmock('../../server/mcp.js');
  vi.doUnmock('../../benchmarks/physics.bench');
  vi.doUnmock('../../benchmarks/db-mcp.bench');
  vi.restoreAllMocks();
});

describe('benchmarks/physics.bench.ts and benchmarks/db-mcp.bench.ts', () => {
  it('runs physics and db-mcp benchmark suites and falls back to default budgets for unknown tasks', async () => {
    mockTinybench({
      extraTask: {
        name: 'unlisted-task',
        result: {
          state: 'completed',
          latency: { mean: 12, p99: 15, samplesCount: 5 },
          throughput: { mean: 80 },
        },
      },
    });

    const { runPhysicsBenchmarks } = await import('../../benchmarks/physics.bench');
    const { runDbMcpBenchmarks } = await import('../../benchmarks/db-mcp.bench');

    const physicsRows = await runPhysicsBenchmarks();
    expect(physicsRows).toHaveLength(4);
    expect(physicsRows[0]?.suite).toBe('physics');
    expect(physicsRows[0]?.passed).toBe(true);
    expect(physicsRows[3]?.budgetUs).toBe(5_000);
    expect(physicsRows[3]?.passed).toBe(false);

    const dbRows = await runDbMcpBenchmarks();
    expect(dbRows).toHaveLength(5);
    expect(dbRows[0]?.suite).toBe('db-mcp');
    expect(dbRows[0]?.passed).toBe(true);
    expect(dbRows[4]?.budgetUs).toBe(10_000);
    expect(dbRows[4]?.passed).toBe(false);
  });

  it('throws when physics benchmark accumulates a non-finite sink and exercises onFallPenalty noop', async () => {
    mockTinybench({});
    vi.doMock('../../src/engine/physics', () => ({
      FIXED_DT: 1 / 60,
      sampleIslandHeight: () => Number.NaN,
      stepCharacterPhysics: (
        _state: unknown,
        _moveDir: unknown,
        _sprinting: boolean,
        _wantsJump: boolean,
        _colliders: unknown,
        _dt: number,
        onFallPenalty: () => void,
      ) => {
        onFallPenalty();
        return { jumped: false };
      },
    }));

    const { runPhysicsBenchmarks } = await import('../../benchmarks/physics.bench');
    await expect(runPhysicsBenchmarks()).rejects.toThrow('Benchmark produced non-finite value');
  });

  it('throws when db-mcp benchmark accumulates a non-finite sink', async () => {
    mockTinybench({});
    vi.doMock('../../server/mcp.js', () => ({
      buildGameBibleMarkdown: () => ({ length: Number.NaN }),
    }));

    const { runDbMcpBenchmarks } = await import('../../benchmarks/db-mcp.bench');
    await expect(runDbMcpBenchmarks()).rejects.toThrow('DB/MCP benchmark produced invalid sink');
  });

  it('throws when either benchmark reports a non-completed task state', async () => {
    mockTinybench({
      overrideTasks: [
        {
          name: 'broken',
          result: {
            state: 'errored',
            latency: { mean: 0, p99: 0, samplesCount: 0 },
            throughput: { mean: 0 },
          },
        },
      ],
    });

    const { runPhysicsBenchmarks } = await import('../../benchmarks/physics.bench');
    const { runDbMcpBenchmarks } = await import('../../benchmarks/db-mcp.bench');

    await expect(runPhysicsBenchmarks()).rejects.toThrow(
      'Physics benchmark "broken" did not complete: errored',
    );
    await expect(runDbMcpBenchmarks()).rejects.toThrow('DB/MCP benchmark "broken" did not complete: errored');
  });
});

describe('benchmarks/run.ts', () => {
  const passingPhysicsRow: BenchResultRow = {
    suite: 'physics',
    name: 'sampleIslandHeight',
    opsPerSec: 120_000,
    meanUs: 8.33,
    p99Us: 12.5,
    samples: 100,
    budgetUs: 25,
    passed: true,
  };

  const passingDbRow: BenchResultRow = {
    suite: 'db-mcp',
    name: 'getWorldSnapshot',
    opsPerSec: 2_000,
    meanUs: 500,
    p99Us: 800,
    samples: 50,
    budgetUs: 5_000,
    passed: true,
  };

  it('prints formatted table output when all benchmarks pass without --json', async () => {
    process.argv = ['node', 'run.ts'];
    vi.doMock('../../benchmarks/physics.bench', () => ({
      runPhysicsBenchmarks: () => Promise.resolve([passingPhysicsRow]),
    }));
    vi.doMock('../../benchmarks/db-mcp.bench', () => ({
      runDbMcpBenchmarks: () => Promise.resolve([passingDbRow]),
    }));

    const tableSpy = vi.spyOn(console, 'table').mockImplementation(() => {});
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);

    await import('../../benchmarks/run');

    expect(exitSpy).not.toHaveBeenCalled();
    expect(tableSpy).toHaveBeenCalledTimes(1);
    const rows = tableSpy.mock.calls[0]?.[0] as Array<Record<string, string | number>>;
    expect(rows).toHaveLength(2);
    expect(rows[0]?.Status).toBe('PASS');
    expect(rows[0]?.['16.67ms frame']).toMatch(/%$/);
    expect(rows[1]?.['16.67ms frame']).toBe('—');
  });

  it('prints JSON output when --json is passed', async () => {
    process.argv = ['node', 'run.ts', '--json'];
    vi.doMock('../../benchmarks/physics.bench', () => ({
      runPhysicsBenchmarks: () => Promise.resolve([passingPhysicsRow]),
    }));
    vi.doMock('../../benchmarks/db-mcp.bench', () => ({
      runDbMcpBenchmarks: () => Promise.resolve([passingDbRow]),
    }));

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    await import('../../benchmarks/run');

    expect(logSpy).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(String(logSpy.mock.calls[0]?.[0])) as BenchResultRow[];
    expect(parsed).toEqual([passingPhysicsRow, passingDbRow]);
  });

  it('reports failed status and exits with code 1 when any benchmark exceeds its budget', async () => {
    const failingDbRow: BenchResultRow = {
      ...passingDbRow,
      meanUs: 9_500,
      passed: false,
    };

    process.argv = ['node', 'run.ts'];
    vi.doMock('../../benchmarks/physics.bench', () => ({
      runPhysicsBenchmarks: () => Promise.resolve([passingPhysicsRow]),
    }));
    vi.doMock('../../benchmarks/db-mcp.bench', () => ({
      runDbMcpBenchmarks: () => Promise.resolve([failingDbRow]),
    }));

    const tableSpy = vi.spyOn(console, 'table').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw EXIT_SENTINEL;
    });

    await expect(import('../../benchmarks/run')).rejects.toThrow(EXIT_SENTINEL);
    expect(exitSpy).toHaveBeenCalledWith(1);
    const rows = tableSpy.mock.calls[0]?.[0] as Array<Record<string, string | number>>;
    expect(rows[0]?.Status).toBe('PASS');
    expect(rows[1]?.Status).toBe('FAIL');
    expect(String(errSpy.mock.calls[0]?.[0])).toContain('Benchmark budget exceeded for 1 task(s)');
  });
});
