import { createHash, randomBytes } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

// This test exceeded the global 60s budget on CI (local runs: 10-40s). Only the time budget changes;
// the assertions are unchanged.
const AXE_TABS_TIMEOUT_MS = 180_000;

test.describe('Accessibility (WCAG 2.0 A/AA)', () => {
  test('main 3D HUD and all Codex tabs pass Axe WCAG A/AA without console errors', async ({ page }) => {
    test.setTimeout(AXE_TABS_TIMEOUT_MS);
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        errors.push(`console.error: ${msg.text()}`);
      }
    });

    await page.goto('/');
    await expect(page.locator('#hud-game-title')).toHaveText('Кристалл Жизни');

    const hudAudit = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(hudAudit.violations).toEqual([]);

    await page.locator('#btn-open-codex').click();
    await expect(page.locator('#codex-modal')).toBeVisible();

    for (const tab of ['legend', 'worlds', 'shadows', 'mcp']) {
      await page.locator(`.codex-tab[data-tab="${tab}"]`).click();
      await expect(page.locator(`.codex-tab[data-tab="${tab}"]`)).toHaveAttribute('aria-selected', 'true');
      const tabAudit = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
      expect(tabAudit.violations).toEqual([]);
    }

    expect(errors).toEqual([]);
  });

  test('OAuth 2.1 consent page passes Axe WCAG A/AA without console errors', async ({
    page,
    request,
    baseURL,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        errors.push(`console.error: ${msg.text()}`);
      }
    });

    const redirectUri = `${baseURL}/oauth-callback`;
    const regRes = await request.post('/register', {
      data: {
        client_name: 'A11y Audit Client',
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: 'none',
      },
    });
    expect(regRes.status()).toBe(201);
    const client = (await regRes.json()) as { client_id: string };

    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');

    const authUrl = new URL('/authorize', baseURL);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', client.client_id);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('code_challenge', challenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    authUrl.searchParams.set('state', 'a11y_state');
    authUrl.searchParams.set('scope', 'mcp');
    authUrl.searchParams.set('resource', `${baseURL}/mcp`);

    await page.goto(authUrl.toString(), { waitUntil: 'domcontentloaded' });
    await expect(page.locator('form')).toBeVisible();

    const oauthAudit = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(oauthAudit.violations).toEqual([]);
    expect(errors).toEqual([]);
  });
});
