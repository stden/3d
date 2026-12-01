import { randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Bench } from 'tinybench';
import { getWorldSnapshot, initDatabase, listLore } from '../server/db.js';
import { buildGameBibleMarkdown } from '../server/mcp.js';
import { safeEqual, sha256Base64Url } from '../server/oauth.js';
import type { BenchResultRow } from './physics.bench';

export async function runDbMcpBenchmarks(): Promise<BenchResultRow[]> {
  const tempDbPath = join(tmpdir(), `crystal3d-bench-${process.pid}-${Date.now()}.sqlite`);
  const db = initDatabase(tempDbPath);

  const verifier = randomBytes(32).toString('base64url');
  const challenge = sha256Base64Url(verifier);
  const masterToken = randomBytes(32).toString('hex');
  let sink = 0;

  const budgetsUs: Record<string, number> = {
    'SQLite getWorldSnapshot (/api/world)': 5_000,
    'SQLite listLore search (query="Орден")': 2_000,
    'MCP buildGameBibleMarkdown (export_game_bible)': 5_000,
    'OAuth PKCE S256 + timing-safe verify': 150,
  };

  try {
    const bench = new Bench({ time: 300, warmupTime: 80 });

    bench.add('SQLite getWorldSnapshot (/api/world)', () => {
      const snap = getWorldSnapshot(db);
      sink += snap.biomes.length + snap.characters.length + snap.lore.length;
    });

    bench.add('SQLite listLore search (query="Орден")', () => {
      const entries = listLore(db, { query: 'Орден' });
      sink += entries.length;
    });

    bench.add('MCP buildGameBibleMarkdown (export_game_bible)', () => {
      const md = buildGameBibleMarkdown(db);
      sink += md.length;
    });

    bench.add('OAuth PKCE S256 + timing-safe verify', () => {
      const computed = sha256Base64Url(verifier);
      const ok = safeEqual(computed, challenge) && safeEqual(masterToken, masterToken);
      sink += ok ? 1 : 0;
    });

    await bench.run();

    if (!Number.isFinite(sink)) {
      throw new Error('DB/MCP benchmark produced invalid sink');
    }

    return bench.tasks.map((task) => {
      const res = task.result;
      if (res.state !== 'completed') {
        throw new Error(`DB/MCP benchmark "${task.name}" did not complete: ${res.state}`);
      }
      const meanUs = res.latency.mean * 1000;
      const p99Us = res.latency.p99 * 1000;
      const budgetUs = budgetsUs[task.name] ?? 10_000;
      return {
        suite: 'db-mcp',
        name: task.name,
        opsPerSec: res.throughput.mean,
        meanUs,
        p99Us,
        samples: res.latency.samplesCount,
        budgetUs,
        passed: meanUs <= budgetUs,
      };
    });
  } finally {
    db.close();
    for (const suffix of ['', '-wal', '-shm']) {
      rmSync(`${tempDbPath}${suffix}`, { force: true });
    }
  }
}
