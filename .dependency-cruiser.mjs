/** @type {import('dependency-cruiser').IConfiguration} */
export default {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Modular graph in src/ and server/ must remain acyclic.',
      from: {},
      to: {
        circular: true,
      },
    },
    {
      name: 'no-client-to-server',
      severity: 'error',
      comment: 'Browser code in src/ must not import Node server/ modules.',
      from: { path: '^src/' },
      to: { path: '^server/' },
    },
    {
      name: 'no-server-to-client',
      severity: 'error',
      comment: 'Server modules in server/ must not import browser src/ modules.',
      from: { path: '^server/' },
      to: { path: '^src/' },
    },
    {
      name: 'no-engine-to-main',
      severity: 'error',
      comment: '3D engine modules in src/engine/ must remain decoupled from DOM entrypoint src/main.ts.',
      from: { path: '^src/engine/' },
      to: { path: '^src/main\\.ts$' },
    },
    {
      name: 'no-data-to-engine-or-main',
      severity: 'error',
      comment: 'Static world/client data modules in src/data/ must not depend on src/engine/ or src/main.ts.',
      from: { path: '^src/data/' },
      to: { path: '^src/(?:engine/|main\\.ts$)' },
    },
    {
      name: 'no-orphans',
      severity: 'error',
      comment: 'Every module under src/ and server/ should be reachable or explicitly excluded.',
      from: {
        orphan: true,
        pathNot: ['(^|/)types\\.ts$'],
      },
      to: {},
    },
  ],
  options: {
    doNotFollow: {
      path: 'node_modules',
    },
    tsPreCompilationDeps: true,
    tsConfig: {
      fileName: 'tsconfig.test.json',
    },
  },
};
