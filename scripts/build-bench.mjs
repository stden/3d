import { isBuiltin } from 'node:module';
import { build } from 'vite';

await build({
  configFile: false,
  logLevel: 'silent',
  build: {
    outDir: new URL('../dist-bench', import.meta.url).pathname,
    emptyOutDir: true,
    ssr: new URL('../benchmarks/run.ts', import.meta.url).pathname,
    target: 'node22',
    sourcemap: false,
    rolldownOptions: {
      external: (id) =>
        isBuiltin(id) ||
        id.includes('node_modules') ||
        (!id.startsWith('.') && !id.startsWith('/')),
      output: {
        format: 'es',
        entryFileNames: 'run.mjs',
      },
    },
  },
});
