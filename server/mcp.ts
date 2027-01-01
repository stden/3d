import type { DatabaseSync } from 'node:sqlite';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import {
  getBiome,
  getProjectMeta,
  getWorldSnapshot,
  listBiomes,
  listCharacters,
  listLore,
  nowIso,
} from './db.js';
import { readBodyText, sendJson } from './oauth.js';

function textJson(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
  };
}

function textMarkdown(md: string) {
  return {
    content: [{ type: 'text' as const, text: md }],
  };
}

function toolError(message: string) {
  return {
    isError: true,
    content: [{ type: 'text' as const, text: message }],
  };
}

export function buildGameBibleMarkdown(db: DatabaseSync): string {
  const snap = getWorldSnapshot(db);
  const { meta, biomes, characters, lore } = snap;
  const lines: string[] = [
    `# ${meta.active_title}`,
    '',
    `**Альтернативные названия:** ${meta.alt_titles.join(' / ')}`,
    `**Жанр:** ${meta.genre}`,
    `**Кратко:** ${meta.tagline}`,
    '',
    '## Пролог и Легенда',
    meta.prologue,
    '',
    '## Кооператив и игровой цикл',
    meta.coop_summary,
    '',
    '## Главная цель игроков',
    meta.main_goal,
    '',
    '## Миры, Порталы и Биомы',
  ];

  for (const b of biomes) {
    lines.push(
      `### ${b.name} (\`${b.id}\`)`,
      `*${b.subtitle}* • Осколок: **${b.shard_name}**`,
      '',
      b.summary,
      `- **Атмосфера:** ${b.atmosphere}`,
      `- **Жители:** ${b.inhabitants}`,
      `- **Задания:** ${b.quests}`,
      `- **Противники:** ${b.enemies}`,
      `- **Ключевой NPC (${b.npc_name}):** «${b.npc_dialogue}»`,
      `- **Фрагмент тайны:** ${b.lore_fragment}`,
      '',
    );
  }

  lines.push('## Персонажи и Фракции');
  for (const c of characters) {
    lines.push(
      `### ${c.name} (${c.role})`,
      c.description,
      `- **Мотивация:** ${c.motivation}`,
      `- **Способности:** ${c.abilities}`,
      '',
    );
  }

  lines.push('## Лор, Механики и Орден Теней');
  for (const entry of lore) {
    lines.push(
      `### [${entry.category}] ${entry.title} (\`${entry.id}\`)`,
      `*${entry.summary}*`,
      '',
      entry.content,
      '',
    );
  }

  return lines.join('\n');
}

function createCrystalMcpServer(db: DatabaseSync): McpServer {
  const server = new McpServer({
    name: 'crystal3d-world',
    version: '1.0.0',
  });

  server.registerTool(
    'get_game_overview',
    {
      title: 'Обзор игры Кристалл Жизни / Сердце Мира',
      description:
        'Возвращает текущие рабочие названия игры, слоган, жанр, пролог, кооперативную концепцию, главную цель и статистику миров/персонажей/лора на сайте 3d.hara.center.',
      annotations: { readOnlyHint: true },
    },
    () => {
      const snap = getWorldSnapshot(db);
      return textJson({
        meta: snap.meta,
        stats: snap.stats,
        website: 'https://3d.hara.center',
      });
    },
  );

  server.registerTool(
    'update_game_overview',
    {
      title: 'Обновить концепт и названия игры',
      description:
        'Обновляет рабочее название (active_title), список альтернативных названий (alt_titles), слоган, жанр, описание кооператива, пролог или главную цель. Изменения сразу видны на https://3d.hara.center.',
      inputSchema: {
        active_title: z.string().min(1).max(120).optional().describe('Активное название игры'),
        alt_titles: z
          .array(z.string().min(1).max(120))
          .min(1)
          .max(10)
          .optional()
          .describe('Список рабочих вариантов названия'),
        tagline: z.string().min(1).max(500).optional().describe('Короткий слоган на главном экране'),
        genre: z.string().min(1).max(200).optional().describe('Жанр проекта'),
        coop_summary: z
          .string()
          .min(1)
          .max(2000)
          .optional()
          .describe('Описание кооперативного геймплея с друзьями'),
        prologue: z
          .string()
          .min(1)
          .max(4000)
          .optional()
          .describe('Предыстория катастрофы и раскола Кристалла'),
        main_goal: z.string().min(1).max(2000).optional().describe('Главная цель игроков'),
      },
      annotations: { idempotentHint: true },
    },
    (args) => {
      const current = getProjectMeta(db);
      const next = {
        active_title: args.active_title ?? current.active_title,
        alt_titles: args.alt_titles ?? current.alt_titles,
        tagline: args.tagline ?? current.tagline,
        genre: args.genre ?? current.genre,
        coop_summary: args.coop_summary ?? current.coop_summary,
        prologue: args.prologue ?? current.prologue,
        main_goal: args.main_goal ?? current.main_goal,
        updated_at: nowIso(),
      };
      db.prepare(
        `UPDATE project_meta
         SET active_title = ?, alt_titles_json = ?, tagline = ?, genre = ?, coop_summary = ?, prologue = ?, main_goal = ?, updated_at = ?
         WHERE id = 1`,
      ).run(
        next.active_title,
        JSON.stringify(next.alt_titles),
        next.tagline,
        next.genre,
        next.coop_summary,
        next.prologue,
        next.main_goal,
        next.updated_at,
      );
      return textJson({ updated: true, meta: getProjectMeta(db) });
    },
  );

  server.registerTool(
    'list_biomes',
    {
      title: 'Список миров и биомов',
      description: 'Возвращает все миры/биомы игры с осколками, жителями, заданиями и врагами.',
      annotations: { readOnlyHint: true },
    },
    () => {
      return textJson({ biomes: listBiomes(db) });
    },
  );

  server.registerTool(
    'get_biome',
    {
      title: 'Детали мира/биома',
      description:
        'Возвращает подробное описание одного биома по его id вместе со связанными персонажами и записями лора.',
      inputSchema: {
        id: z.string().min(1).describe('Идентификатор биома, например temple или emerald-wilds'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ id }) => {
      const biome = getBiome(db, id);
      if (!biome) return toolError(`Биом '${id}' не найден`);
      return textJson({
        biome,
        characters: listCharacters(db, { biome_id: id }),
        lore: listLore(db, { biome_id: id }),
      });
    },
  );

  server.registerTool(
    'upsert_biome',
    {
      title: 'Создать или обновить мир/биом',
      description:
        'Создаёт новый мир/биом или обновляет существующий. Позволяет добавлять биомы, менять обитателей, задания, врагов, осколок кристалла и палитру для 3D-сцены.',
      inputSchema: {
        id: z
          .string()
          .min(1)
          .max(64)
          .regex(/^[a-z0-9-]+$/)
          .describe('Slug биома (латиница, цифры, дефис)'),
        name: z.string().min(1).max(140).describe('Название мира/биома'),
        subtitle: z.string().min(1).max(160).optional(),
        summary: z.string().min(1).max(1500).optional(),
        atmosphere: z.string().min(1).max(1000).optional(),
        inhabitants: z.string().min(1).max(800).optional(),
        quests: z.string().min(1).max(1200).optional(),
        enemies: z.string().min(1).max(800).optional(),
        shard_name: z.string().min(1).max(140).optional(),
        npc_name: z.string().min(1).max(140).optional(),
        npc_dialogue: z.string().min(1).max(1000).optional(),
        lore_fragment: z.string().min(1).max(1200).optional(),
        accent_hex: z
          .string()
          .regex(/^#[0-9a-fA-F]{6}$/)
          .optional(),
        fog_hex: z
          .string()
          .regex(/^#[0-9a-fA-F]{6}$/)
          .optional(),
        order_index: z.number().int().min(0).max(999).optional(),
      },
      annotations: { idempotentHint: true },
    },
    (args) => {
      const existing = getBiome(db, args.id);
      const ts = nowIso();
      const merged = {
        id: args.id,
        name: args.name,
        subtitle: args.subtitle ?? existing?.subtitle ?? 'Новый мир за порталом',
        summary:
          args.summary ??
          existing?.summary ??
          'Неизведанный биом, куда попал один из осколков Кристалла Жизни.',
        atmosphere:
          args.atmosphere ??
          existing?.atmosphere ??
          'Таинственный свет, древние руины и следы магии портала.',
        inhabitants: args.inhabitants ?? existing?.inhabitants ?? 'Местные жители, ждущие помощи героев.',
        quests:
          args.quests ?? existing?.quests ?? 'Исследовать окрестности, помочь жителям и вернуть осколок.',
        enemies: args.enemies ?? existing?.enemies ?? 'Теневые стражи и порождения разлома.',
        shard_name: args.shard_name ?? existing?.shard_name ?? 'Неизвестный осколок',
        npc_name: args.npc_name ?? existing?.npc_name ?? 'Хранитель мира',
        npc_dialogue:
          args.npc_dialogue ??
          existing?.npc_dialogue ??
          'Путники, вы пришли вовремя — помогите нам остановить тень.',
        lore_fragment:
          args.lore_fragment ??
          existing?.lore_fragment ??
          'Свидетельства указывают на присутствие Ордена Теней.',
        accent_hex: args.accent_hex ?? existing?.accent_hex ?? '#63f0c8',
        fog_hex: args.fog_hex ?? existing?.fog_hex ?? '#0c1526',
        order_index: args.order_index ?? existing?.order_index ?? listBiomes(db).length,
      };

      db.prepare(
        `INSERT INTO biomes
         (id, name, subtitle, summary, atmosphere, inhabitants, quests, enemies, shard_name, npc_name, npc_dialogue, lore_fragment, accent_hex, fog_hex, order_index, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name,
           subtitle=excluded.subtitle,
           summary=excluded.summary,
           atmosphere=excluded.atmosphere,
           inhabitants=excluded.inhabitants,
           quests=excluded.quests,
           enemies=excluded.enemies,
           shard_name=excluded.shard_name,
           npc_name=excluded.npc_name,
           npc_dialogue=excluded.npc_dialogue,
           lore_fragment=excluded.lore_fragment,
           accent_hex=excluded.accent_hex,
           fog_hex=excluded.fog_hex,
           order_index=excluded.order_index,
           updated_at=excluded.updated_at`,
      ).run(
        merged.id,
        merged.name,
        merged.subtitle,
        merged.summary,
        merged.atmosphere,
        merged.inhabitants,
        merged.quests,
        merged.enemies,
        merged.shard_name,
        merged.npc_name,
        merged.npc_dialogue,
        merged.lore_fragment,
        merged.accent_hex,
        merged.fog_hex,
        merged.order_index,
        ts,
      );
      return textJson({ saved: true, biome: getBiome(db, merged.id) });
    },
  );

  server.registerTool(
    'delete_biome',
    {
      title: 'Удалить мир/биом',
      description: 'Удаляет биом по id (нельзя удалить последний оставшийся биом).',
      inputSchema: { id: z.string().min(1) },
      annotations: { destructiveHint: true },
    },
    ({ id }) => {
      const all = listBiomes(db);
      if (all.length <= 1) return toolError('Нельзя удалить последний биом мира');
      const res = db.prepare('DELETE FROM biomes WHERE id = ?').run(id);
      if (res.changes === 0) return toolError(`Биом '${id}' не найден`);
      return textJson({ deleted: true, id });
    },
  );

  server.registerTool(
    'list_characters',
    {
      title: 'Список персонажей и фракций',
      description:
        'Возвращает героев, спутников, местных жителей, злодеев и организации (опционально фильтр по role или biome_id).',
      inputSchema: {
        role: z.string().optional(),
        biome_id: z.string().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    (args) => {
      return textJson({ characters: listCharacters(db, args) });
    },
  );

  server.registerTool(
    'upsert_character',
    {
      title: 'Создать или обновить персонажа / фракцию',
      description:
        'Добавляет или редактирует героя, друга-спутника, NPC, злодея или организацию (например, лидера Ордена Теней).',
      inputSchema: {
        id: z
          .string()
          .min(1)
          .max(64)
          .regex(/^[a-z0-9-]+$/),
        name: z.string().min(1).max(140),
        role: z.string().min(1).max(100),
        biome_id: z.string().nullable().optional(),
        description: z.string().min(1).max(2000),
        motivation: z.string().min(1).max(1000).optional(),
        abilities: z.string().min(1).max(1000).optional(),
      },
      annotations: { idempotentHint: true },
    },
    (args) => {
      const existing = db.prepare('SELECT * FROM characters WHERE id = ?').get(args.id) as
        { motivation?: string; abilities?: string; biome_id?: string | null } | undefined;
      const ts = nowIso();
      db.prepare(
        `INSERT INTO characters (id, name, role, biome_id, description, motivation, abilities, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name,
           role=excluded.role,
           biome_id=excluded.biome_id,
           description=excluded.description,
           motivation=excluded.motivation,
           abilities=excluded.abilities,
           updated_at=excluded.updated_at`,
      ).run(
        args.id,
        args.name,
        args.role,
        args.biome_id === undefined ? (existing?.biome_id ?? null) : args.biome_id,
        args.description,
        args.motivation ?? existing?.motivation ?? 'Уточняется в ходе развития сюжета',
        args.abilities ?? existing?.abilities ?? 'Уникальные навыки и взаимодействие с порталами',
        ts,
      );
      const saved = db.prepare('SELECT * FROM characters WHERE id = ?').get(args.id);
      return textJson({ saved: true, character: saved });
    },
  );

  server.registerTool(
    'delete_character',
    {
      title: 'Удалить персонажа / фракцию',
      description: 'Удаляет персонажа или фракцию по id.',
      inputSchema: { id: z.string().min(1) },
      annotations: { destructiveHint: true },
    },
    ({ id }) => {
      const res = db.prepare('DELETE FROM characters WHERE id = ?').run(id);
      if (res.changes === 0) return toolError(`Персонаж '${id}' не найден`);
      return textJson({ deleted: true, id });
    },
  );

  server.registerTool(
    'list_lore',
    {
      title: 'Список легенд, механик, квестов и досье Ордена Теней',
      description:
        'Возвращает записи лора с фильтрами по category (legend, order_of_shadows, mechanic, quest, idea), biome_id или поиском query.',
      inputSchema: {
        category: z.string().optional(),
        biome_id: z.string().optional(),
        query: z.string().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    (args) => {
      return textJson({ entries: listLore(db, args) });
    },
  );

  server.registerTool(
    'upsert_lore',
    {
      title: 'Создать или обновить запись лора / квеста / идеи',
      description:
        'Добавляет или обновляет легенду, заметку по Ордену Теней, игровую механику, квест или новую геймдизайнерскую идею.',
      inputSchema: {
        id: z
          .string()
          .min(1)
          .max(64)
          .regex(/^[a-z0-9-]+$/),
        category: z
          .enum(['legend', 'order_of_shadows', 'mechanic', 'quest', 'idea'])
          .describe('Категория записи'),
        title: z.string().min(1).max(160),
        summary: z.string().min(1).max(400),
        content: z.string().min(1).max(4000),
        biome_id: z.string().nullable().optional(),
        tags: z.array(z.string().min(1).max(40)).max(12).optional(),
      },
      annotations: { idempotentHint: true },
    },
    (args) => {
      const ts = nowIso();
      db.prepare(
        `INSERT INTO lore_entries (id, category, title, summary, content, biome_id, tags_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           category=excluded.category,
           title=excluded.title,
           summary=excluded.summary,
           content=excluded.content,
           biome_id=excluded.biome_id,
           tags_json=excluded.tags_json,
           updated_at=excluded.updated_at`,
      ).run(
        args.id,
        args.category,
        args.title,
        args.summary,
        args.content,
        args.biome_id ?? null,
        JSON.stringify(args.tags ?? []),
        ts,
      );
      const saved = listLore(db).find((e) => e.id === args.id);
      return textJson({ saved: true, entry: saved });
    },
  );

  server.registerTool(
    'delete_lore',
    {
      title: 'Удалить запись лора',
      description: 'Удаляет запись лора по id.',
      inputSchema: { id: z.string().min(1) },
      annotations: { destructiveHint: true },
    },
    ({ id }) => {
      const res = db.prepare('DELETE FROM lore_entries WHERE id = ?').run(id);
      if (res.changes === 0) return toolError(`Запись '${id}' не найдена`);
      return textJson({ deleted: true, id });
    },
  );

  server.registerTool(
    'search_world',
    {
      title: 'Поиск по всему миру игры',
      description: 'Ищет по биомам, персонажам и записям лора по ключевому слову.',
      inputSchema: {
        query: z.string().min(1).max(120),
      },
      annotations: { readOnlyHint: true },
    },
    ({ query }) => {
      const q = query.trim().toLowerCase();
      const biomes = listBiomes(db).filter((b) =>
        [
          b.name,
          b.subtitle,
          b.summary,
          b.atmosphere,
          b.inhabitants,
          b.quests,
          b.enemies,
          b.shard_name,
          b.lore_fragment,
        ]
          .join(' ')
          .toLowerCase()
          .includes(q),
      );
      const characters = listCharacters(db).filter((c) =>
        [c.name, c.role, c.description, c.motivation, c.abilities].join(' ').toLowerCase().includes(q),
      );
      const lore = listLore(db, { query });
      return textJson({ query, biomes, characters, lore });
    },
  );

  server.registerTool(
    'export_game_bible',
    {
      title: 'Экспорт Game Bible в Markdown',
      description: 'Выгружает полную структурированную дизайн-документацию мира игры в формате Markdown.',
      annotations: { readOnlyHint: true },
    },
    () => {
      return textMarkdown(buildGameBibleMarkdown(db));
    },
  );

  return server;
}

export async function handleMcpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  db: DatabaseSync,
): Promise<void> {
  const method = (req.method ?? 'POST').toUpperCase();
  if (method !== 'POST') {
    sendJson(
      res,
      405,
      {
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Method not allowed in stateless MCP mode' },
        id: null,
      },
      { Allow: 'POST' },
    );
    return;
  }

  let rawBody: string;
  try {
    rawBody = await readBodyText(req, 512 * 1024);
  } catch {
    sendJson(res, 413, { jsonrpc: '2.0', error: { code: -32000, message: 'Payload too large' }, id: null });
    return;
  }

  let parsedBody: unknown;
  try {
    parsedBody = rawBody ? JSON.parse(rawBody) : undefined;
  } catch {
    sendJson(res, 400, {
      jsonrpc: '2.0',
      error: { code: -32700, message: 'Parse error: invalid JSON' },
      id: null,
    });
    return;
  }

  const server = createCrystalMcpServer(db);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });

  res.on('close', () => {
    void transport.close();
    void server.close();
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, parsedBody);
  } catch (err) {
    console.error('MCP transport error:', err);
    if (!res.headersSent) {
      sendJson(res, 500, {
        jsonrpc: '2.0',
        error: { code: -32603, message: 'Internal server error' },
        id: null,
      });
    }
  }
}
