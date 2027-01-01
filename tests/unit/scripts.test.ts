import type * as FsModule from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const DIST_DIR = new URL('../../dist', import.meta.url).pathname;
const EXIT_SENTINEL = new Error('PROCESS_EXIT_1');

interface ViteBuildConfig {
  build: {
    outDir: string;
    ssr: string;
    rolldownOptions: {
      external: (id: string) => boolean;
    };
  };
}

async function mockVirtualDist(files: Record<string, string>): Promise<void> {
  const actualFs = await vi.importActual<typeof FsModule>('node:fs');
  const fileMap = new Map<string, string>();
  const dirEntries = new Map<string, Set<string>>([[DIST_DIR, new Set<string>()]]);

  for (const [relPath, content] of Object.entries(files)) {
    const fullPath = join(DIST_DIR, relPath);
    fileMap.set(fullPath, content);

    let child = fullPath;
    let parent = dirname(child);
    while (child !== DIST_DIR) {
      let entries = dirEntries.get(parent);
      if (!entries) {
        entries = new Set<string>();
        dirEntries.set(parent, entries);
      }
      const name = child.slice(parent.length + 1);
      entries.add(name);
      child = parent;
      parent = dirname(child);
    }
  }

  const isVirtualPath = (p: FsModule.PathLike): p is string =>
    typeof p === 'string' && (p === DIST_DIR || p.startsWith(`${DIST_DIR}/`));

  vi.doMock('node:fs', () => ({
    ...actualFs,
    existsSync: (p: FsModule.PathLike) =>
      isVirtualPath(p) ? fileMap.has(p) || dirEntries.has(p) : actualFs.existsSync(p),
    readdirSync: (p: FsModule.PathLike) => {
      if (isVirtualPath(p)) {
        return [...(dirEntries.get(p) ?? [])];
      }
      return actualFs.readdirSync(p);
    },
    statSync: (p: FsModule.PathLike) => {
      if (isVirtualPath(p)) {
        return { isDirectory: () => dirEntries.has(p) };
      }
      return actualFs.statSync(p);
    },
    readFileSync: (p: FsModule.PathOrFileDescriptor, ...rest: unknown[]) => {
      if (typeof p === 'string' && isVirtualPath(p)) {
        return fileMap.get(p) ?? '';
      }
      return (actualFs.readFileSync as (...args: unknown[]) => unknown)(p, ...rest);
    },
  }));
}

afterEach(() => {
  vi.resetModules();
  vi.doUnmock('node:fs');
  vi.doUnmock('vite');
  vi.restoreAllMocks();
});

describe('scripts/build-bench.mjs', () => {
  it('configures Vite SSR bundle and marks builtins, node_modules, and bare packages external', async () => {
    let capturedConfig: ViteBuildConfig | undefined;
    const buildSpy = vi.fn((config: ViteBuildConfig) => {
      capturedConfig = config;
      return Promise.resolve();
    });

    vi.doMock('vite', () => ({ build: buildSpy }));

    await import('../../scripts/build-bench.mjs');

    expect(buildSpy).toHaveBeenCalledTimes(1);
    expect(capturedConfig).toBeDefined();

    const external = capturedConfig!.build.rolldownOptions.external;
    expect(external('node:fs')).toBe(true);
    expect(external('/repo/node_modules/tinybench/dist/index.js')).toBe(true);
    expect(external('tinybench')).toBe(true);
    expect(external('./physics.bench')).toBe(false);
    expect(external('/srv/benchmarks/run.ts')).toBe(false);
  });
});

describe('scripts/check-csp.mjs', () => {
  it('passes when dist HTML, assets, and required SEO files satisfy CSP rules', async () => {
    await mockVirtualDist({
      'index.html': [
        '<!doctype html><html><head>',
        '<link rel="canonical" href="https://3d.hara.center/" />',
        '<link rel="alternate" hreflang="ru" href="https://3d.hara.center/" />',
        '<script type="application/ld+json">{"@context":"https://schema.org"}</script>',
        '<script type="module" src="/assets/app.js"></script>',
        '<script>   </script>',
        '</head><body></body></html>',
      ].join(''),
      'assets/app.js': 'console.log("ok");',
      'assets/main.css': 'body{color:#fff}',
      'robots.txt': 'User-agent: *\nAllow: /\n',
      'sitemap.xml': '<urlset />',
      'site.webmanifest': '{}',
      'og-cover.png': 'png',
      'apple-touch-icon.png': 'png',
      'icon-512.png': 'png',
    });

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);

    await import('../../scripts/check-csp.mjs');

    expect(exitSpy).not.toHaveBeenCalled();
    expect(logSpy).toHaveBeenCalledWith('CSP audit passed (9 dist files checked)');
  });

  it('exits with code 1 and reports all CSP, external link, SEO, and data URI violations', async () => {
    await mockVirtualDist({
      'index.html': [
        '<!doctype html><html><head>',
        '<script type="application/ld+json">{bad json</script>',
        '<script>window.evil = 1;</script>',
        '<style>body{margin:0}</style>',
        '<link rel="stylesheet" href="https://evil.example/a.css" />',
        '</head><body>',
        '<div style="color:red"></div>',
        '<img src="https://evil.example/a.png" />',
        '<a href="https://evil.example/">link</a>',
        '</body></html>',
      ].join(''),
      'assets/app.js': 'const icon = "data:image/png;base64,AAAA";',
    });

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw EXIT_SENTINEL;
    });

    await expect(import('../../scripts/check-csp.mjs')).rejects.toThrow(EXIT_SENTINEL);
    expect(exitSpy).toHaveBeenCalledWith(1);

    const report = String(errSpy.mock.calls[0]?.[0] ?? '');
    expect(report).toContain('malformed JSON-LD');
    expect(report).toContain('executable inline <script>');
    expect(report).toContain('inline <style> tag');
    expect(report).toContain('inline style= attribute');
    expect(report).toContain('external http(s):// src');
    expect(report).toContain('disallowed external href in <link>');
    expect(report).toContain('disallowed external href in <a>');
    expect(report).toContain('dist/robots.txt is missing');
    expect(report).toContain('assets/app.js contains an embedded data: URI');
  });
});
