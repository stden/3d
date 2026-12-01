import { expect, test } from '@playwright/test';

interface JsonLdNode {
  '@type'?: string;
  url?: string;
  name?: string;
  inLanguage?: string;
  isAccessibleForFree?: boolean;
}

interface JsonLdPayload {
  '@context'?: string;
  '@graph'?: JsonLdNode[];
}

test.describe('SEO metadata, structured data, and crawlability', () => {
  test('renders complete SEO meta tags, OpenGraph, Twitter Card, canonical, and JSON-LD without CSP errors', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });

    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    await expect(page).toHaveTitle(/Кристалл Жизни/);

    const description = await page
      .locator('meta[name="description"]')
      .getAttribute('content');
    expect(description).toBeTruthy();
    expect(description!.length).toBeGreaterThan(80);
    expect(description!.length).toBeLessThanOrEqual(200);

    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      'https://3d.hara.center/',
    );
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      'content',
      /index,\s*follow/,
    );
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      'href',
      '/site.webmanifest',
    );
    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
      'href',
      '/apple-touch-icon.png',
    );

    await expect(page.locator('meta[property="og:type"]')).toHaveAttribute(
      'content',
      'website',
    );
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
      'content',
      'https://3d.hara.center/',
    );
    await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute(
      'content',
      'ru_RU',
    );
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      'content',
      'https://3d.hara.center/og-cover.png',
    );
    await expect(page.locator('meta[property="og:image:width"]')).toHaveAttribute(
      'content',
      '1200',
    );
    await expect(page.locator('meta[property="og:image:height"]')).toHaveAttribute(
      'content',
      '630',
    );

    await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute(
      'content',
      'summary_large_image',
    );
    await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute(
      'content',
      'https://3d.hara.center/og-cover.png',
    );

    const ldJsonRaw = await page
      .locator('script[type="application/ld+json"]')
      .textContent();
    expect(ldJsonRaw).toBeTruthy();
    const ldJson = JSON.parse(ldJsonRaw!) as JsonLdPayload;
    expect(ldJson['@context']).toBe('https://schema.org');
    const types = (ldJson['@graph'] ?? []).map((item) => item['@type']);
    expect(types).toContain('WebSite');
    expect(types).toContain('VideoGame');

    await expect(page.locator('main')).toHaveCount(1);
    const h1 = page.locator('main h1');
    await expect(h1).toHaveCount(1);
    await expect(h1).toContainText('Кристалл Жизни');

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('serves robots.txt, sitemap.xml, site.webmanifest, and social/app PNG assets cleanly', async ({
    request,
  }) => {
    const robotsRes = await request.get('/robots.txt');
    expect(robotsRes.status()).toBe(200);
    const robotsText = await robotsRes.text();
    expect(robotsText).toContain('Allow: /');
    expect(robotsText).toContain('Disallow: /mcp');
    expect(robotsText).toContain('Sitemap: https://3d.hara.center/sitemap.xml');

    const sitemapRes = await request.get('/sitemap.xml');
    expect(sitemapRes.status()).toBe(200);
    expect(sitemapRes.headers()['content-type']).toContain('xml');
    const sitemapText = await sitemapRes.text();
    expect(sitemapText).toContain('<loc>https://3d.hara.center/</loc>');

    const manifestRes = await request.get('/site.webmanifest');
    expect(manifestRes.status()).toBe(200);
    const manifestJson = (await manifestRes.json()) as {
      short_name?: string;
      icons?: Array<{ src: string }>;
    };
    expect(manifestJson.short_name).toBe('Сердце Мира 3D');
    expect(manifestJson.icons?.some((icon) => icon.src === '/icon-512.png')).toBe(
      true,
    );

    for (const pngPath of [
      '/og-cover.png',
      '/apple-touch-icon.png',
      '/icon-512.png',
    ]) {
      const pngRes = await request.get(pngPath);
      expect(pngRes.status()).toBe(200);
      expect(pngRes.headers()['content-type']).toContain('image/png');
      const body = await pngRes.body();
      expect(body.byteLength).toBeGreaterThan(1000);
    }
  });
});
