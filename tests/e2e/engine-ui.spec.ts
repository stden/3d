import { expect, test, type Page } from '@playwright/test';

function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(`console.error: ${msg.text()}`);
    }
  });
  return errors;
}

test.describe('3D Engine, Oak-Brass HUD, Controls & Codex', () => {
  test('launches directly into silent 3D world with zero console/CSP errors', async ({ page }) => {
    const errors = trackErrors(page);

    await page.goto('/');
    const canvas = page.locator('#world-canvas');
    await expect(canvas).toBeVisible();

    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(1200);
    expect(box!.height).toBeGreaterThanOrEqual(700);

    await expect(page.locator('#hud-game-title')).toHaveText('Кристалл Жизни');
    await expect(page.locator('#hud-biome-name')).toHaveText('Древний Храм и Увядающий Край');
    await expect(page.locator('#hp-text')).toHaveText('100 / 100');
    await expect(page.locator('#stamina-text')).toHaveText('100 / 100');
    await expect(page.locator('#shard-count')).toHaveText('0 / 5');
    await expect(page.locator('#quest-title')).toHaveText('Северное святилище');
    await expect(page.locator('#minimap-canvas')).toBeVisible();
    await expect(page.getByText('Звук: отключён')).toBeVisible();

    // Movement, jump, pulse, spark, dash
    await page.keyboard.press('KeyW');
    await expect(page.locator('#controls-banner')).toHaveClass(/is-hidden/);

    await page.keyboard.press('Space');
    await page.keyboard.press('KeyF');
    await page.keyboard.press('KeyQ');
    await expect(page.locator('#skill-pulse')).toHaveClass(/is-cooldown/);

    await page.keyboard.press('KeyC');
    await expect(page.locator('#skill-dash')).toHaveClass(/is-cooldown/);

    // Touch D-pad pointer interaction
    const upBtn = page.getByRole('button', { name: 'Вперёд' });
    await upBtn.dispatchEvent('pointerdown');
    await upBtn.dispatchEvent('pointerup');

    expect(errors).toEqual([]);
  });

  test('navigates Codex tabs, persists working title, teleports across biomes, and resets progress', async ({
    page,
  }) => {
    // Software WebGL on CI makes each page load and Playwright action slow. This scenario
    // needs ~50-60s on one local CPU, so the default 60s budget runs out on CI.
    test.setTimeout(180_000);
    const errors = trackErrors(page);

    await page.goto('/');
    await page.getByRole('button', { name: 'Кодекс и MCP (Tab)' }).click();
    await expect(page.locator('#codex-modal')).toBeVisible();

    // Switch working title & verify persistence after reload
    await page.getByRole('button', { name: 'Сердце Мира' }).click();
    await expect(page.locator('#hud-game-title')).toHaveText('Сердце Мира');
    await expect(page.locator('#codex-heading')).toHaveText('Кодекс «Сердце Мира»');

    // Verify AI MCP tab & multi-client guide switcher
    await page.getByRole('tab', { name: 'AI MCP' }).click();
    await expect(page.locator('#mcp-sync-status')).toHaveText('Актуально (онлайн)');
    await expect(page.locator('#mcp-counts')).toHaveText('5 миров • 5 персонажей • 8 записей лора');
    await expect(page.locator('#mcp-client-snippet')).toContainText('https://3d.hara.center/mcp');
    await page.getByRole('button', { name: 'Claude', exact: true }).click();
    await expect(page.locator('#mcp-client-snippet')).toContainText('claude mcp add --transport http crystal3d');
    await page.getByRole('button', { name: 'Grok (xAI)', exact: true }).click();
    await expect(page.locator('#mcp-client-snippet')).toContainText('"server_label": "crystal3d"');
    await page.getByRole('button', { name: 'Cursor / VS Code / CLI', exact: true }).click();
    await expect(page.locator('#mcp-client-snippet')).toContainText('gemini mcp add');

    // Reload and verify title persisted in localStorage
    await page.reload();
    await expect(page.locator('#hud-game-title')).toHaveText('Сердце Мира');

    // Teleport to Изумрудные Дебри Лиры
    await page.getByRole('button', { name: 'Порталы' }).click();
    await page.getByRole('button', { name: 'Перенестись в мир' }).nth(1).click();
    await expect(page.locator('#hud-biome-name')).toHaveText('Изумрудные Дебри Лиры');
    await expect(page.locator('#quest-progress')).toContainText('Очистить Алтарь Корней: 0 / 3');

    // Teleport to Пепельная Цитадель Затмения
    await page.keyboard.press('Tab');
    await page.getByRole('tab', { name: 'Миры и Порталы' }).click();
    await page.getByRole('button', { name: 'Перенестись в мир' }).nth(4).click();
    await expect(page.locator('#hud-biome-name')).toHaveText('Пепельная Цитадель Затмения');
    await expect(page.locator('#quest-progress')).toContainText('Разрушить Якорь Затмения: 0 / 2');

    // Reset progress returns to Temple
    await page.getByRole('button', { name: 'Кодекс и MCP (Tab)' }).click();
    await page.getByRole('tab', { name: 'AI MCP' }).click();
    await page.getByRole('button', { name: 'Сбросить прогресс осколков' }).click();
    await expect(page.locator('#hud-biome-name')).toHaveText('Древний Храм и Увядающий Край');

    expect(errors).toEqual([]);
  });
});
