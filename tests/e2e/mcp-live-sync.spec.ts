import { expect, test, type APIRequestContext } from '@playwright/test';

const TEST_MASTER_TOKEN =
  process.env.E2E_MCP_TOKEN ??
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

async function callMcp(
  request: APIRequestContext,
  name: string,
  args: Record<string, unknown> = {},
) {
  const res = await request.post('/mcp', {
    headers: {
      Authorization: `Bearer ${TEST_MASTER_TOKEN}`,
      Accept: 'application/json, text/event-stream',
      'Content-Type': 'application/json',
    },
    data: {
      jsonrpc: '2.0',
      id: Math.floor(Math.random() * 100_000),
      method: 'tools/call',
      params: { name, arguments: args },
    },
  });
  expect(res.status()).toBe(200);
}

test.describe('MCP -> Live 3D Site Synchronization', () => {
  test('reflects MCP world updates live in the 3D Codex UI', async ({ page, request }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    try {
      await callMcp(request, 'update_game_overview', {
        alt_titles: ['Кристалл Жизни', 'Сердце Мира', 'Сердце Кристалла'],
      });
      await callMcp(request, 'upsert_character', {
        id: 'sync-ariel',
        name: 'Хранитель Порталов Ариэль',
        role: 'Союзник',
        description: 'Открывает древние врата между мирами.',
      });
      await callMcp(request, 'upsert_lore', {
        id: 'sync-bridge',
        category: 'idea',
        title: 'Хрустальный мост друзей',
        summary: 'Кооперативный мост света',
        content: 'Друзья соединяют лучи фонарей, чтобы пересечь пропасть.',
      });

      await page.goto('/');
      await page.getByRole('button', { name: 'Кодекс и MCP (Tab)' }).click();
      await page.getByRole('tab', { name: 'MCP: ChatGPT, Claude, Grok' }).click();
      await page.getByRole('button', { name: 'Обновить из MCP' }).click();

      await expect(page.locator('#mcp-counts')).toHaveText('5 миров • 6 персонажей • 9 записей лора');

      await page.getByRole('tab', { name: 'Легенда' }).click();
      await expect(page.getByRole('button', { name: 'Сердце Кристалла' })).toBeVisible();

      await page.getByRole('tab', { name: 'Персонажи и Орден Теней' }).click();
      await expect(page.getByText('Хранитель Порталов Ариэль')).toBeVisible();

      expect(errors).toEqual([]);
    } finally {
      // Restore seed state cleanly
      await callMcp(request, 'update_game_overview', {
        alt_titles: ['Кристалл Жизни', 'Сердце Мира'],
      });
      await callMcp(request, 'delete_character', { id: 'sync-ariel' });
      await callMcp(request, 'delete_lore', { id: 'sync-bridge' });
    }
  });
});
