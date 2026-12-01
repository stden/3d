import { mkdirSync } from 'node:fs';
import { build } from 'esbuild';

mkdirSync(new URL('../dist-bench', import.meta.url), { recursive: true });

await build({
  entryPoints: [new URL('../benchmarks/run.ts', import.meta.url).pathname],
  outfile: new URL('../dist-bench/run.mjs', import.meta.url).pathname,
  bundle: true,
  platform: 'node',
  format: 'esm',
  packages: 'external',
  target: 'node22',
  sourcemap: false,
  logLevel: 'silent',
});
