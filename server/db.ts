import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { BiomeRecord, CharacterRecord, LoreEntryRecord, ProjectMeta, WorldSnapshot } from './types.js';

export function nowIso(): string {
  return new Date().toISOString();
}

export function initDatabase(dbPath: string): DatabaseSync {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- DB_PATH comes from trusted server config
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS project_meta (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      active_title TEXT NOT NULL,
      alt_titles_json TEXT NOT NULL,
      tagline TEXT NOT NULL,
      genre TEXT NOT NULL,
      coop_summary TEXT NOT NULL,
      prologue TEXT NOT NULL,
      main_goal TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS biomes (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      subtitle TEXT NOT NULL,
      summary TEXT NOT NULL,
      atmosphere TEXT NOT NULL,
      inhabitants TEXT NOT NULL,
      quests TEXT NOT NULL,
      enemies TEXT NOT NULL,
      shard_name TEXT NOT NULL,
      npc_name TEXT NOT NULL,
      npc_dialogue TEXT NOT NULL,
      lore_fragment TEXT NOT NULL,
      accent_hex TEXT NOT NULL,
      fog_hex TEXT NOT NULL,
      order_index INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS characters (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      biome_id TEXT NULL,
      description TEXT NOT NULL,
      motivation TEXT NOT NULL,
      abilities TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS lore_entries (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      content TEXT NOT NULL,
      biome_id TEXT NULL,
      tags_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS oauth_clients (
      client_id TEXT PRIMARY KEY,
      client_secret_hash TEXT NULL,
      client_name TEXT NOT NULL,
      redirect_uris_json TEXT NOT NULL,
      token_endpoint_auth_method TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS oauth_codes (
      code_hash TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      redirect_uri TEXT NOT NULL,
      code_challenge TEXT NOT NULL,
      scope TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS oauth_tokens (
      token_hash TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      client_id TEXT NOT NULL,
      scope TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
  `);

  seedIfEmpty(db);
  return db;
}

function seedIfEmpty(db: DatabaseSync): void {
  const ts = nowIso();

  const metaCount = db.prepare('SELECT COUNT(*) AS cnt FROM project_meta').get() as { cnt: number };
  if (metaCount.cnt === 0) {
    db.prepare(
      `INSERT INTO project_meta
       (id, active_title, alt_titles_json, tagline, genre, coop_summary, prologue, main_goal, updated_at)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      'Кристалл Жизни',
      JSON.stringify(['Кристалл Жизни', 'Сердце Мира']),
      '3D-кооперативное приключение о спасении увядающего мира, путешествиях через порталы и тайном заговоре Ордена Теней.',
      '3D Co-op Action-Adventure / Портальное фэнтези',
      'Совместное путешествие главного героя и друзей по разным мирам: исследование уникальных биомов, помощь местным жителям, сражения, испытания и поэтапное возрождение родной планеты.',
      'По отрывкам легенд и историям, передающимся стариками, на родной мир героя обрушивается метеоритный удар. В результате катастрофы главный источник жизни планеты — Кристалл Жизни — оказывается под угрозой, а в древний храм через магический портал проникает загадочный злодей и разбивает кристалл на множество осколков. Осколки разлетаются по разным мирам через сеть порталов. Без Кристалла Жизни родной мир начинает медленно умирать: природа увядает, животные исчезают, а свет уступает место тьме.',
      'Собрать все разбросанные осколки в иных мирах, раскрыть и остановить планы Ордена Теней и восстановить Кристалл Жизни в древнем храме, чтобы вернуть жизнь родному миру.',
      ts,
    );
  }

  const biomeCount = db.prepare('SELECT COUNT(*) AS cnt FROM biomes').get() as { cnt: number };
  if (biomeCount.cnt === 0) {
    const insertBiome = db.prepare(
      `INSERT INTO biomes
       (id, name, subtitle, summary, atmosphere, inhabitants, quests, enemies, shard_name, npc_name, npc_dialogue, lore_fragment, accent_hex, fog_hex, order_index, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    const biomes: Array<Omit<BiomeRecord, 'updated_at'>> = [
      {
        id: 'temple',
        name: 'Древний Храм и Увядающий Край',
        subtitle: 'Родной мир • Алтарь Кристалла',
        summary:
          'Колыбель мира, где хранился Кристалл Жизни. После метеоритного удара и вторжения из портала земля треснула, деревья увяли, а небо затянули пепельные сумерки.',
        atmosphere:
          'Монументальные рунные колонны, расколотый алтарь в центре святилища, редкие метеоры в сумеречном небе и древние портальные арки.',
        inhabitants: 'Старейшины Храма, последние звери-хранители рощи и духи предков.',
        quests:
          'Очистить внешнее святилище от первого разведчика теней, активировать портальные кольца и вернуть все 5 осколков на Алтарь.',
        enemies: 'Теневой Страж-разведчик (авангард Ордена Теней).',
        shard_name: 'Осколок Первого Света',
        npc_name: 'Старейшина Варен',
        npc_dialogue:
          'Без Кристалла Жизни наш мир гаснет с каждым днём. Возьми Свет и открой порталы — осколки зовут тебя и твоих друзей.',
        lore_fragment:
          'Старейшины помнят: метеоритный ливень лишь отвлёк стражу — истинный удар пришёл из магического разлома внутри самого Храма.',
        accent_hex: '#46f0c8',
        fog_hex: '#2b3f5c',
        order_index: 0,
      },
      {
        id: 'emerald-wilds',
        name: 'Изумрудные Дебри Лиры',
        subtitle: 'Мир I • Живой биолюминесцентный лес',
        summary:
          'Первобытные джунгли гигантских светящихся крон и поющих корней, куда упал зелёный осколок, пробудив буйный рост — но вслед за ним пришла теневая гниль.',
        atmosphere:
          'Изумрудное сияние мха, парящие споры, древние каменные тотемы и корни-мосты над туманными ущельями.',
        inhabitants: 'Хранители Корней, лесные мастера-травники и светляки-проводники.',
        quests:
          'Помочь Хранителям Корней очистить три источника сока жизни и выманить теневого зверя из рощи.',
        enemies: 'Плетуны Мрака, заражённые шипастые гончие и Часовой Зарослей.',
        shard_name: 'Осколок Ростка',
        npc_name: 'Лира, Страж Корней',
        npc_dialogue:
          'Осколок упал в сердце нашей рощи и вдохнул силу, но за ним явились тени в масках. Прогони стража, и лес отдаст свет.',
        lore_fragment:
          'На листьях остались ожоги того же тёмного портала, что открылся в Храме — разведчики Ордена уже искали осколки заранее.',
        accent_hex: '#3be88d',
        fog_hex: '#264a40',
        order_index: 1,
      },
      {
        id: 'wind-archipelago',
        name: 'Хрустальный Архипелаг Ветров',
        subtitle: 'Мир II • Парящие небесные острова',
        summary:
          'Гряда парящих каменных платформ и ветряных шпилей над облачным океаном. Местные жители удерживают острова в небе с помощью поющих кристаллов.',
        atmosphere:
          'Прозрачный лазурный воздух, звучащие резонансные арки, потоки ветра и древние небесные обсерватории.',
        inhabitants: 'Небесные Ремесленники, капитаны воздушных парусов и ветряные соколы.',
        quests:
          'Настроить резонансные шпили архипелага вместе с друзьями и сокрушить заслон теней на вершине маяка.',
        enemies: 'Буревые фантомы и Страж Вихревого Портала.',
        shard_name: 'Осколок Вихря',
        npc_name: 'Мастер Аэрон',
        npc_dialogue:
          'Небесные башни сбились с ритма, когда осколок прошил облака! Срази стража у маяка, и ветры снова понесут наши паруса.',
        lore_fragment:
          'Звёздные карты архипелага фиксируют искусственное искривление метеоритной траектории за три дня до удара по родному миру.',
        accent_hex: '#4ad2ff',
        fog_hex: '#3a5d84',
        order_index: 2,
      },
      {
        id: 'sunken-echo',
        name: 'Затопленный Город Эха',
        subtitle: 'Мир III • Подводно-коралловые руины',
        summary:
          'Полузатопленная цитадель древних зодчих с воздушными куполами и светящимися коралловыми арками, хранящая память о прежних циклах Кристалла.',
        atmosphere:
          'Глубокий сапфировый полумрак, пульсирующие водные блики, жемчужные обелиски и эхо забытых песен.',
        inhabitants: 'Летописцы Глубин, ныряльщики-искатели и поющие медузы-хранители.',
        quests:
          'Расшифровать каменные барельефы о прошлом расколе, зажечь три жемчужных маяка и одолеть Стража Глубин.',
        enemies: 'Глубинные мимики, теневые скаты и Костяной Левиафан.',
        shard_name: 'Осколок Глубины',
        npc_name: 'Летописец Ноа',
        npc_dialogue:
          'Вода помнит то, что забыли наверху: Кристалл пытались расколоть и в древности. Найди нашу печать — и Орден Теней выдаст себя.',
        lore_fragment:
          'Скрижали Города Эха впервые называют имя заговорщиков — «Орден Теней», собирающий ядра умирающих миров.',
        accent_hex: '#6d9bff',
        fog_hex: '#244260',
        order_index: 3,
      },
      {
        id: 'ash-citadel',
        name: 'Пепельная Цитадель Затмения',
        subtitle: 'Мир IV • Бастион Ордена Теней',
        summary:
          'Вулканические шпили и базальтовые мосты, где Орден Теней возвёл портальный якорь, чтобы перехватывать осколки и направить энергию Кристалла на собственный ритуал.',
        atmosphere:
          'Багряные угли в воздухе, обсидиановые обелиски с фиолетовыми рунами, грозовые всполохи и гул кузниц Затмения.',
        inhabitants: 'Пленные хранители порталов и отступники, знающие тайну ритуала.',
        quests:
          'Прорваться через обсидиановые укрепления, разрушить Якорь Затмения и вырвать последний осколок у Командора Теней.',
        enemies: 'Инквизиторы Ордена Теней, обсидиановые големы и Предвестник Затмения.',
        shard_name: 'Осколок Пламени',
        npc_name: 'Пленница Селена',
        npc_dialogue:
          'Метеорит был лишь прикрытием! Орден Теней годами готовил портал в ваш Храм, чтобы забрать Сердце Мира для своего Владыки.',
        lore_fragment:
          'Главная цель Ордена Теней — не просто уничтожить родной мир, а перековать осколки Кристалла в ключ к абсолютной власти над порталами.',
        accent_hex: '#ff6f59',
        fog_hex: '#462c34',
        order_index: 4,
      },
    ];

    for (const b of biomes) {
      insertBiome.run(
        b.id,
        b.name,
        b.subtitle,
        b.summary,
        b.atmosphere,
        b.inhabitants,
        b.quests,
        b.enemies,
        b.shard_name,
        b.npc_name,
        b.npc_dialogue,
        b.lore_fragment,
        b.accent_hex,
        b.fog_hex,
        b.order_index,
        ts,
      );
    }
  }

  const charCount = db.prepare('SELECT COUNT(*) AS cnt FROM characters').get() as { cnt: number };
  if (charCount.cnt === 0) {
    const insertChar = db.prepare(
      `INSERT INTO characters (id, name, role, biome_id, description, motivation, abilities, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const chars: Array<Omit<CharacterRecord, 'updated_at'>> = [
      {
        id: 'hero',
        name: 'Главный герой (Хранитель Искры)',
        role: 'Протагонист',
        biome_id: 'temple',
        description:
          'Юный странник с фонарём первого света, сохранившим отблеск Кристалла Жизни в момент катастрофы.',
        motivation: 'Спасти умирающий родной мир, вернуть природу и животных, объединить друзей.',
        abilities: 'Импульс Света, активация древних порталов, резонанс с осколками Кристалла.',
      },
      {
        id: 'companions',
        name: 'Друзья-спутники (Отряд Искателей)',
        role: 'Кооперативные союзники',
        biome_id: 'temple',
        description:
          'Друзья главного героя — игроки, проходящие путешествие плечом к плечу: каждый открывает свой стиль поддержки, боя и решения головоломок.',
        motivation: 'Не дать тьме поглотить общий дом и прикрывать друг друга в неизведанных биомах.',
        abilities: 'Совместная активация рунных механизмов, перекрёстные удары светом, разведка.',
      },
      {
        id: 'elder-varen',
        name: 'Старейшина Варен',
        role: 'Хранитель преданий',
        biome_id: 'temple',
        description:
          'Мудрый наставник уцелевшей общины у Древнего Храма. Передаёт героям легенды о прежних эпохах Кристалла.',
        motivation: 'Сохранить память о мире до катастрофы и направить искателей к первым порталам.',
        abilities: 'Чтение древних рун, расшифровка осколков и хроник.',
      },
      {
        id: 'shadow-breaker',
        name: 'Загадочный Разрушитель',
        role: 'Ключевой антагонист',
        biome_id: 'ash-citadel',
        description:
          'Воин в плаще из живой тени, ворвавшийся в Древний Храм через магический портал сразу после метеоритного удара и расколовший Кристалл.',
        motivation: 'Исполнить первую фазу плана Ордена Теней — рассеять осколки и ослабить защиту миров.',
        abilities: 'Клинок Разлома, мгновенные портальные скачки, призыв теневых стражей.',
      },
      {
        id: 'order-of-shadows',
        name: 'Орден Теней',
        role: 'Тайная организация',
        biome_id: 'ash-citadel',
        description:
          'Могущественный союз магов затмения и исказителей порталов. Разрушение Кристалла было не случайностью, а частью их многоходового замысла.',
        motivation: 'Перехватить осколки Кристалла Жизни и подчинить себе сеть порталов между мирами.',
        abilities: 'Искривление метеоритов, установка Якорей Затмения, порча живых биомов.',
      },
    ];
    for (const c of chars) {
      insertChar.run(c.id, c.name, c.role, c.biome_id, c.description, c.motivation, c.abilities, ts);
    }
  }

  const loreCount = db.prepare('SELECT COUNT(*) AS cnt FROM lore_entries').get() as { cnt: number };
  if (loreCount.cnt === 0) {
    const insertLore = db.prepare(
      `INSERT INTO lore_entries (id, category, title, summary, content, biome_id, tags_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const entries: Array<Omit<LoreEntryRecord, 'updated_at'>> = [
      {
        id: 'legend-meteor',
        category: 'legend',
        title: 'Метеоритный удар и тишина неба',
        summary: 'Предание стариков о ночи, когда небо раскололось над Древним Храмом.',
        content:
          'По отрывкам легенд, передающимся стариками, над родным миром вспыхнул огненный дождь. Метеоритный удар сотряс горы, открыв путь к самому сердцу святилища — Кристаллу Жизни.',
        biome_id: 'temple',
        tags: ['пролог', 'легенда', 'метеорит'],
      },
      {
        id: 'legend-shattering',
        category: 'legend',
        title: 'Вторжение через портал и Раскол Кристалла',
        summary: 'Загадочный злодей проникает в Храм и разбивает Кристалл на осколки.',
        content:
          'Воспользовавшись хаосом, в древний храм через магический портал вошёл неизвестный злодей. Одним ударом он разбил Кристалл Жизни, и сияющие осколки разлетелись по разным мирам.',
        biome_id: 'temple',
        tags: ['раскол', 'порталы', 'кристалл'],
      },
      {
        id: 'legend-withering',
        category: 'legend',
        title: 'Медленное увядание родного мира',
        summary: 'Природа блёкнет, животные исчезают, а свет уступает место тьме.',
        content:
          'Без Кристалла Жизни планета теряет дыхание: леса каменеют, реки мелеют, животные уходят в норы или исчезают, а над долинами сгущается холодная тьма.',
        biome_id: 'temple',
        tags: ['увядание', 'экология', 'надежда'],
      },
      {
        id: 'mech-coop',
        category: 'mechanic',
        title: 'Путешествие с друзьями через порталы',
        summary: 'Кооперативное исследование разных миров и уникальных биомов.',
        content:
          'Игроки действуют вместе: открывают древние врата в Храме, распределяют роли в бою и решают пространственные загадки, требующие слаженной работы отряда.',
        biome_id: null,
        tags: ['кооператив', 'порталы', 'исследование'],
      },
      {
        id: 'mech-world-healing',
        category: 'mechanic',
        title: 'Живое возрождение родного мира',
        summary: 'Каждый возвращённый осколок зримо меняет 3D-ландшафт Храма и планеты.',
        content:
          'Когда осколок ложится на Алтарь, часть света возвращается домой: распускаются листья, возвращаются светляки и животные, а тьма отступает от границ мира.',
        biome_id: 'temple',
        tags: ['прогресс', 'визуал', 'мир'],
      },
      {
        id: 'shadow-archive',
        category: 'order_of_shadows',
        title: 'Архив Старейшин',
        summary: 'Почему метеоритный удар оказался слишком точным для слепого случая.',
        content:
          'Старейшины Храма сопоставили хроники: за несколько дней до катастрофы в разных мирах уже открывались малые разломы, словно кто-то прокладывал маршруты заранее.',
        biome_id: 'temple',
        tags: ['тайна', 'архив'],
      },
      {
        id: 'shadow-breach',
        category: 'order_of_shadows',
        title: 'Следы Разлома',
        summary: 'Отметины на осколках ведут к единой организации за гранью миров.',
        content:
          'В каждом биоме герои находят не только диких тварей, но и организованные отряды в плащах Затмения — они ищут осколки по картам и пытаются опередить игроков.',
        biome_id: 'sunken-echo',
        tags: ['улики', 'орден'],
      },
      {
        id: 'shadow-plan',
        category: 'order_of_shadows',
        title: 'План Ордена Теней',
        summary: 'За разрушением Кристалла стоит организация с собственным глобальным замыслом.',
        content:
          'Орден Теней намеренно спровоцировал катастрофу, чтобы расколотый Кристалл стал доступен для захвата по частям. Их цель — собрать ядро в Пепельной Цитадели и переподчинить себе энергию всех миров.',
        biome_id: 'ash-citadel',
        tags: ['антагонист', 'заговор', 'орден теней'],
      },
    ];
    for (const entry of entries) {
      insertLore.run(
        entry.id,
        entry.category,
        entry.title,
        entry.summary,
        entry.content,
        entry.biome_id,
        JSON.stringify(entry.tags),
        ts,
      );
    }
  }
}

export function getProjectMeta(db: DatabaseSync): ProjectMeta {
  const row = db.prepare('SELECT * FROM project_meta WHERE id = 1').get() as {
    id: number;
    active_title: string;
    alt_titles_json: string;
    tagline: string;
    genre: string;
    coop_summary: string;
    prologue: string;
    main_goal: string;
    updated_at: string;
  };
  let altTitles: string[];
  try {
    altTitles = JSON.parse(row.alt_titles_json) as string[];
  } catch {
    altTitles = [row.active_title];
  }
  return {
    id: row.id,
    active_title: row.active_title,
    alt_titles: altTitles,
    tagline: row.tagline,
    genre: row.genre,
    coop_summary: row.coop_summary,
    prologue: row.prologue,
    main_goal: row.main_goal,
    updated_at: row.updated_at,
  };
}

export function listBiomes(db: DatabaseSync): BiomeRecord[] {
  return db
    .prepare('SELECT * FROM biomes ORDER BY order_index ASC, name ASC')
    .all() as unknown as BiomeRecord[];
}

export function getBiome(db: DatabaseSync, id: string): BiomeRecord | null {
  const row = db.prepare('SELECT * FROM biomes WHERE id = ?').get(id) as BiomeRecord | undefined;
  return row ?? null;
}

export function listCharacters(
  db: DatabaseSync,
  filters?: { role?: string; biome_id?: string },
): CharacterRecord[] {
  const conditions: string[] = [];
  const params: string[] = [];
  if (filters?.role) {
    conditions.push('LOWER(role) LIKE LOWER(?)');
    params.push(`%${filters.role}%`);
  }
  if (filters?.biome_id) {
    conditions.push('biome_id = ?');
    params.push(filters.biome_id);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return db
    .prepare(`SELECT * FROM characters ${where} ORDER BY rowid ASC`)
    .all(...params) as unknown as CharacterRecord[];
}

export function listLore(
  db: DatabaseSync,
  filters?: { category?: string; biome_id?: string; query?: string },
): LoreEntryRecord[] {
  const conditions: string[] = [];
  const params: string[] = [];
  if (filters?.category) {
    conditions.push('category = ?');
    params.push(filters.category);
  }
  if (filters?.biome_id) {
    conditions.push('biome_id = ?');
    params.push(filters.biome_id);
  }
  if (filters?.query) {
    conditions.push(
      '(LOWER(title) LIKE LOWER(?) OR LOWER(summary) LIKE LOWER(?) OR LOWER(content) LIKE LOWER(?))',
    );
    const q = `%${filters.query}%`;
    params.push(q, q, q);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT * FROM lore_entries ${where} ORDER BY rowid ASC`).all(...params) as Array<{
    id: string;
    category: string;
    title: string;
    summary: string;
    content: string;
    biome_id: string | null;
    tags_json: string;
    updated_at: string;
  }>;
  return rows.map((r) => {
    let tags: string[];
    try {
      tags = JSON.parse(r.tags_json) as string[];
    } catch {
      tags = [];
    }
    return {
      id: r.id,
      category: r.category,
      title: r.title,
      summary: r.summary,
      content: r.content,
      biome_id: r.biome_id,
      tags,
      updated_at: r.updated_at,
    };
  });
}

export function getWorldSnapshot(db: DatabaseSync): WorldSnapshot {
  const meta = getProjectMeta(db);
  const biomes = listBiomes(db);
  const characters = listCharacters(db);
  const lore = listLore(db);
  return {
    meta,
    biomes,
    characters,
    lore,
    stats: {
      biomes: biomes.length,
      characters: characters.length,
      lore: lore.length,
      shards: biomes.filter((b) => b.shard_name.trim().length > 0).length,
    },
  };
}
