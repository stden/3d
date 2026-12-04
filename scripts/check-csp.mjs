import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const distDir = new URL('../dist', import.meta.url).pathname;

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...walk(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

const files = walk(distDir);
const violations = [];

const htmlPath = join(distDir, 'index.html');
const html = readFileSync(htmlPath, 'utf8');

const inlineScriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
for (const match of html.matchAll(inlineScriptRe)) {
  const attrs = match[1] ?? '';
  const body = match[2] ?? '';
  if (/\bsrc\s*=/i.test(attrs)) continue;
  if (/type\s*=\s*["']application\/ld\+json["']/i.test(attrs)) {
    try {
      JSON.parse(body);
    } catch {
      violations.push('dist/index.html contains malformed JSON-LD <script type="application/ld+json">');
    }
    continue;
  }
  if (/\S/.test(body)) {
    violations.push('dist/index.html contains an executable inline <script> block');
  }
}

if (/<style\b/i.test(html)) {
  violations.push('dist/index.html contains an inline <style> tag');
}
if (/\sstyle\s*=/i.test(html)) {
  violations.push('dist/index.html contains an inline style= attribute');
}

const htmlWithoutJsonLd = html.replace(
  /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi,
  '',
);

if (/\bsrc\s*=\s*["']https?:\/\//i.test(htmlWithoutJsonLd)) {
  violations.push('dist/index.html contains an external http(s):// src reference');
}

for (const match of htmlWithoutJsonLd.matchAll(
  /<([a-z0-9-]+)\b([^>]*\bhref\s*=\s*["']https?:\/\/[^"']*["'][^>]*)>/gi,
)) {
  const tag = (match[1] ?? '').toLowerCase();
  const attrs = match[2] ?? '';
  const isSeoLink = tag === 'link' && /\brel\s*=\s*["'](?:canonical|alternate)["']/i.test(attrs);
  if (!isSeoLink) {
    violations.push(`dist/index.html contains disallowed external href in <${tag}>`);
  }
}

const requiredSeoFiles = [
  'robots.txt',
  'sitemap.xml',
  'site.webmanifest',
  'og-cover.png',
  'apple-touch-icon.png',
  'icon-512.png',
];

for (const seoFile of requiredSeoFiles) {
  if (!existsSync(join(distDir, seoFile))) {
    violations.push(`dist/${seoFile} is missing`);
  }
}

for (const file of files) {
  if (!/\.(html|js|css|svg)$/i.test(file)) continue;
  const content = readFileSync(file, 'utf8');
  if (/data:(font|image|text|application)\//i.test(content)) {
    violations.push(`${relative(distDir, file)} contains an embedded data: URI`);
  }
}

if (violations.length > 0) {
  console.error('CSP audit failed:\n' + violations.map((v) => `  - ${v}`).join('\n'));
  process.exit(1);
}

console.log(`CSP audit passed (${files.length} dist files checked)`);
