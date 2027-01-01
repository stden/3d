import '@fontsource/cormorant-garamond/600.css';
import '@fontsource/cormorant-garamond/700.css';
import '@fontsource/manrope/400.css';
import '@fontsource/manrope/600.css';
import '@fontsource/manrope/700.css';
import './styles/main.css';

import { DEFAULT_WORLD, type WorldSnapshot } from './data/lore';
import { CrystalGameEngine, renderMinimap } from './engine/gameEngine';
import type { EngineHudState, SavedProgress } from './engine/types';

const SAVE_KEY = 'crystal3d_save_v2';
const MCP_URL = 'https://3d.hara.center/mcp';

type McpClientId = 'chatgpt' | 'claude' | 'grok' | 'ide';

interface McpClientGuide {
  summary: string;
  steps: string[];
  snippet: string;
}

const MCP_CLIENT_GUIDES: Record<McpClientId, McpClientGuide> = {
  chatgpt: {
    summary: 'ChatGPT Connectors (Developer Mode) через OAuth 2.1 + PKCE S256 и динамическую регистрацию.',
    steps: [
      'Откройте Settings -> Apps & Connectors -> Create в ChatGPT.',
      `Укажите MCP Server URL: ${MCP_URL} и выберите Authentication: OAuth.`,
      'На экране подтверждения введите MCP_ACCESS_TOKEN администратора.',
    ],
    snippet: [
      `Server URL: ${MCP_URL}`,
      'Auth:       OAuth 2.1 (PKCE S256 + RFC 7591)',
      'Discovery:  https://3d.hara.center/.well-known/oauth-protected-resource/mcp',
    ].join('\n'),
  },
  claude: {
    summary:
      'Поддержка claude.ai (Custom Connector OAuth 2.1), Claude Code (Streamable HTTP) и Claude Desktop.',
    steps: [
      `В веб-версии claude.ai добавьте Custom Connector с URL ${MCP_URL} (OAuth сработает автоматически).`,
      'Для Claude Code выполните команду ниже в терминале.',
      'Для Claude Desktop используйте mcp-remote в claude_desktop_config.json.',
    ],
    snippet: [
      `claude mcp add --transport http crystal3d ${MCP_URL}`,
      '',
      '// claude_desktop_config.json (через Authorization или OAuth mcp-remote):',
      '{',
      '  "mcpServers": {',
      '    "crystal3d": {',
      '      "command": "npx",',
      `      "args": ["-y", "mcp-remote", "${MCP_URL}"]`,
      '    }',
      '  }',
      '}',
    ].join('\n'),
  },
  grok: {
    summary:
      'Grok (xAI API / Responses API): прямое подключение удалённого MCP-сервера через Bearer или X-API-Key.',
    steps: [
      'В запросе к xAI API (/v1/responses) добавьте объект {"type": "mcp"} в массив tools.',
      `Укажите server_url: "${MCP_URL}" и заголовок Authorization: Bearer <MCP_ACCESS_TOKEN> (или X-API-Key).`,
      'Grok сразу получит все 12 инструментов управления мирами, персонажами и лором.',
    ],
    snippet: JSON.stringify(
      {
        type: 'mcp',
        server_label: 'crystal3d',
        server_url: MCP_URL,
        authorization: 'Bearer <MCP_ACCESS_TOKEN>',
      },
      null,
      2,
    ),
  },
  ide: {
    summary: 'Универсальный конфиг для Cursor, VS Code, Windsurf (custom URI schemes + Bearer) и Gemini CLI.',
    steps: [
      'Добавьте конфигурацию mcpServers в настройки вашего редактора или CLI.',
      'Поддерживается как OAuth 2.1 (с redirect на cursor://, vscode://, windsurf://), так и статический Bearer/X-API-Key.',
      'После сохранения обновите список инструментов MCP.',
    ],
    snippet: [
      `// Gemini CLI: gemini mcp add --transport http crystal3d ${MCP_URL}`,
      JSON.stringify(
        {
          mcpServers: {
            crystal3d: {
              url: MCP_URL,
              headers: {
                Authorization: 'Bearer <MCP_ACCESS_TOKEN>',
              },
            },
          },
        },
        null,
        2,
      ),
    ].join('\n\n'),
  },
};

function loadSave(): SavedProgress {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SavedProgress>;
      return {
        collectedShards: Array.isArray(parsed.collectedShards)
          ? parsed.collectedShards.filter((x): x is string => typeof x === 'string')
          : [],
        completedObjectives: Array.isArray(parsed.completedObjectives)
          ? parsed.completedObjectives.filter((x): x is string => typeof x === 'string')
          : [],
        activeBiomeId: typeof parsed.activeBiomeId === 'string' ? parsed.activeBiomeId : 'temple',
        activeTitle:
          typeof parsed.activeTitle === 'string' ? parsed.activeTitle : DEFAULT_WORLD.meta.active_title,
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    collectedShards: [],
    completedObjectives: [],
    activeBiomeId: 'temple',
    activeTitle: DEFAULT_WORLD.meta.active_title,
  };
}

function writeSave(save: SavedProgress): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(save));
  } catch {
    // ignore storage errors
  }
}

function clearEl(el: HTMLElement): void {
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
}

function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

class CrystalEngineApp {
  private world: WorldSnapshot = structuredClone(DEFAULT_WORLD);
  private save: SavedProgress = loadSave();
  private engine: CrystalGameEngine;
  private codexOpen = false;
  private activeTab: 'legend' | 'worlds' | 'shadows' | 'mcp' = 'legend';
  private activeMcpClient: McpClientId = 'chatgpt';
  private toastTimer: number | null = null;
  private damageTimer: number | null = null;

  // DOM
  private canvas = document.getElementById('world-canvas') as HTMLCanvasElement;
  private sceneShell = document.getElementById('scene-shell') as HTMLElement;
  private damageVignette = document.getElementById('damage-vignette') as HTMLElement;
  private controlsBanner = document.getElementById('controls-banner') as HTMLElement;

  private hudGameTitle = document.getElementById('hud-game-title') as HTMLElement;
  private hudBiomeName = document.getElementById('hud-biome-name') as HTMLElement;
  private hpBar = document.getElementById('hp-bar') as HTMLProgressElement;
  private hpText = document.getElementById('hp-text') as HTMLElement;
  private staminaBar = document.getElementById('stamina-bar') as HTMLProgressElement;
  private staminaText = document.getElementById('stamina-text') as HTMLElement;
  private questTitle = document.getElementById('quest-title') as HTMLElement;
  private questProgress = document.getElementById('quest-progress') as HTMLElement;
  private bossBarWrap = document.getElementById('boss-bar-wrap') as HTMLElement;
  private bossName = document.getElementById('boss-name') as HTMLElement;
  private bossHpText = document.getElementById('boss-hp-text') as HTMLElement;
  private bossBar = document.getElementById('boss-bar') as HTMLProgressElement;
  private shardCount = document.getElementById('shard-count') as HTMLElement;
  private fpsBadge = document.getElementById('fps-badge') as HTMLElement;
  private minimapCanvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;
  private interactPrompt = document.getElementById('interact-prompt') as HTMLElement;

  private skillSpark = document.getElementById('skill-spark') as HTMLButtonElement;
  private skillPulse = document.getElementById('skill-pulse') as HTMLButtonElement;
  private skillDash = document.getElementById('skill-dash') as HTMLButtonElement;

  private toastBanner = document.getElementById('toast-banner') as HTMLElement;
  private toastTitle = document.getElementById('toast-title') as HTMLElement;
  private toastMessage = document.getElementById('toast-message') as HTMLElement;

  private codexModal = document.getElementById('codex-modal') as HTMLElement;
  private codexHeading = document.getElementById('codex-heading') as HTMLElement;
  private titlePills = document.getElementById('title-pills') as HTMLElement;
  private codexGenre = document.getElementById('codex-genre') as HTMLElement;
  private codexTagline = document.getElementById('codex-tagline') as HTMLElement;
  private codexPrologue = document.getElementById('codex-prologue') as HTMLElement;
  private codexMainGoal = document.getElementById('codex-main-goal') as HTMLElement;
  private legendCards = document.getElementById('legend-cards') as HTMLElement;
  private worldsCards = document.getElementById('worlds-cards') as HTMLElement;
  private shadowsCards = document.getElementById('shadows-cards') as HTMLElement;
  private charactersCards = document.getElementById('characters-cards') as HTMLElement;
  private mcpSyncStatus = document.getElementById('mcp-sync-status') as HTMLElement;
  private mcpCounts = document.getElementById('mcp-counts') as HTMLElement;
  private mcpClientPills = document.getElementById('mcp-client-pills') as HTMLElement;
  private mcpClientSummary = document.getElementById('mcp-client-summary') as HTMLElement;
  private mcpClientSteps = document.getElementById('mcp-client-steps') as HTMLElement;
  private mcpClientSnippet = document.getElementById('mcp-client-snippet') as HTMLElement;
  private victoryModal = document.getElementById('victory-modal') as HTMLElement;

  constructor() {
    this.engine = new CrystalGameEngine(
      this.canvas,
      this.sceneShell,
      this.world.biomes,
      this.save.collectedShards,
      this.save.completedObjectives,
      this.save.activeBiomeId,
      {
        onHudUpdate: (hud) => this.applyHud(hud),
        onToast: (t, m, d) => this.showToast(t, m, d),
        onDamageFlash: () => this.flashDamage(),
        onProgressChanged: (shards, objectives, biomeId) => {
          this.save.collectedShards = shards;
          this.save.completedObjectives = objectives;
          this.save.activeBiomeId = biomeId;
          writeSave(this.save);
          this.renderCodex();
        },
        onRestorationComplete: () => {
          this.victoryModal.hidden = false;
        },
        onToggleCodex: () => this.toggleCodex(),
      },
    );

    this.bindUi();
    this.renderCodex();
    this.renderMcpClientGuide();
    void this.syncFromServer(false);
  }

  private bindUi(): void {
    document.getElementById('btn-open-codex')?.addEventListener('click', () => this.toggleCodex('legend'));
    document.getElementById('btn-open-portals')?.addEventListener('click', () => this.toggleCodex('worlds'));
    document.getElementById('btn-close-codex')?.addEventListener('click', () => this.closeCodex());

    document.querySelectorAll<HTMLButtonElement>('.codex-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab as typeof this.activeTab | undefined;
        if (tab) this.switchCodexTab(tab);
      });
    });

    this.mcpClientPills.querySelectorAll<HTMLButtonElement>('.mcp-client-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        const client = btn.dataset.client as McpClientId | undefined;
        if (client && client in MCP_CLIENT_GUIDES) {
          this.activeMcpClient = client;
          this.renderMcpClientGuide();
        }
      });
    });

    document.getElementById('btn-copy-mcp-url')?.addEventListener('click', () => {
      void this.copyText(MCP_URL, 'URL MCP скопирован');
    });

    document.getElementById('btn-copy-mcp-snippet')?.addEventListener('click', () => {
      void this.copyText(MCP_CLIENT_GUIDES[this.activeMcpClient].snippet, 'Конфиг скопирован');
    });

    this.skillSpark.addEventListener('click', () => this.engine.triggerSpark());
    this.skillPulse.addEventListener('click', () => this.engine.triggerLightPulse());
    this.skillDash.addEventListener('click', () => this.engine.triggerDash());
    document.getElementById('skill-jump')?.addEventListener('click', () => this.engine.requestJump());
    document.getElementById('skill-interact')?.addEventListener('click', () => this.engine.triggerInteract());

    document.getElementById('btn-sync-mcp')?.addEventListener('click', () => {
      void this.syncFromServer(true);
    });

    document.getElementById('btn-reset-progress')?.addEventListener('click', () => {
      this.engine.resetProgress();
      this.closeCodex();
    });

    document.getElementById('btn-victory-continue')?.addEventListener('click', () => {
      this.victoryModal.hidden = true;
    });

    document.getElementById('btn-victory-reset')?.addEventListener('click', () => {
      this.victoryModal.hidden = true;
      this.engine.resetProgress();
    });

    // Auto-hide controls hint after first player input
    const hideControls = () => {
      this.controlsBanner.classList.add('is-hidden');
      window.removeEventListener('keydown', hideControls);
    };
    window.addEventListener('keydown', hideControls);

    // Touch D-pad
    const moveMap: Partial<Record<string, [number, number]>> = {
      up: [0, -1],
      down: [0, 1],
      left: [-1, 0],
      right: [1, 0],
    };
    document.querySelectorAll<HTMLButtonElement>('.dpad-btn').forEach((btn) => {
      const vec = moveMap[btn.dataset.move ?? ''];
      if (!vec) return;
      const onDown = (ev: Event) => {
        ev.preventDefault();
        this.engine.setVirtualMove(vec[0], vec[1]);
      };
      const onUp = () => this.engine.setVirtualMove(0, 0);
      btn.addEventListener('pointerdown', onDown);
      btn.addEventListener('pointerup', onUp);
      btn.addEventListener('pointerleave', onUp);
      btn.addEventListener('pointercancel', onUp);
    });
  }

  private async copyText(text: string, title: string): Promise<void> {
    try {
      const clipboard = navigator.clipboard as Partial<Clipboard> | undefined;
      if (!clipboard?.writeText) throw new Error('Clipboard API unavailable');
      await clipboard.writeText(text);
      this.showToast(title, 'Готово к вставке в клиент.');
    } catch {
      this.showToast('Скопируйте вручную', text, 5000);
    }
  }

  private renderMcpClientGuide(): void {
    const guide = MCP_CLIENT_GUIDES[this.activeMcpClient];
    this.mcpClientPills.querySelectorAll<HTMLButtonElement>('.mcp-client-pill').forEach((btn) => {
      const active = btn.dataset.client === this.activeMcpClient;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    this.mcpClientSummary.textContent = guide.summary;
    clearEl(this.mcpClientSteps);
    guide.steps.forEach((step) => {
      this.mcpClientSteps.appendChild(createEl('li', '', step));
    });
    this.mcpClientSnippet.textContent = guide.snippet;
  }

  private applyHud(hud: EngineHudState): void {
    this.hudGameTitle.textContent = this.save.activeTitle;
    this.hudBiomeName.textContent = hud.biomeName;
    this.hpBar.max = hud.maxHp;
    this.hpBar.value = hud.hp;
    this.hpText.textContent = `${hud.hp} / ${hud.maxHp}`;

    this.staminaBar.max = hud.maxStamina;
    this.staminaBar.value = hud.stamina;
    this.staminaText.textContent = `${hud.stamina} / ${hud.maxStamina}`;

    this.questTitle.textContent = hud.questTitle;
    this.questProgress.textContent = hud.questProgressText;
    this.shardCount.textContent = `${hud.shardsCollected} / ${hud.totalShards}`;
    this.fpsBadge.textContent = `${hud.fps} FPS`;

    if (hud.bossName) {
      this.bossBarWrap.hidden = false;
      this.bossName.textContent = hud.bossName;
      this.bossBar.max = hud.bossMaxHp;
      this.bossBar.value = hud.bossHp;
      this.bossHpText.textContent = `${hud.bossHp} / ${hud.bossMaxHp}`;
    } else {
      this.bossBarWrap.hidden = true;
    }

    if (hud.interactPrompt) {
      this.interactPrompt.textContent = hud.interactPrompt;
      this.interactPrompt.hidden = false;
    } else {
      this.interactPrompt.hidden = true;
    }

    this.skillSpark.classList.toggle('is-cooldown', hud.sparkCooldownRatio > 0.05);
    this.skillPulse.classList.toggle('is-cooldown', hud.pulseCooldownRatio > 0.05);
    this.skillDash.classList.toggle('is-cooldown', hud.dashCooldownRatio > 0.05);

    renderMinimap(this.minimapCanvas, hud);
  }

  private toggleCodex(tab?: typeof this.activeTab): void {
    if (this.codexOpen && (!tab || tab === this.activeTab)) {
      this.closeCodex();
      return;
    }
    this.codexOpen = true;
    this.codexModal.hidden = false;
    this.engine.setPaused(true);
    if (tab) this.switchCodexTab(tab);
    this.renderCodex();
  }

  private closeCodex(): void {
    this.codexOpen = false;
    this.codexModal.hidden = true;
    this.engine.setPaused(false);
  }

  private switchCodexTab(tab: typeof this.activeTab): void {
    this.activeTab = tab;
    document.querySelectorAll<HTMLButtonElement>('.codex-tab').forEach((btn) => {
      const active = btn.dataset.tab === tab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    const panes: Record<typeof this.activeTab, string> = {
      legend: 'tab-legend',
      worlds: 'tab-worlds',
      shadows: 'tab-shadows',
      mcp: 'tab-mcp',
    };
    Object.entries(panes).forEach(([k, id]) => {
      const el = document.getElementById(id);
      if (el) el.hidden = k !== tab;
    });
  }

  private async syncFromServer(notifyUser: boolean): Promise<void> {
    this.mcpSyncStatus.textContent = 'Синхронизация...';
    try {
      const res = await fetch('/api/world', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const raw = (await res.json()) as Partial<WorldSnapshot>;
      if (raw.meta && Array.isArray(raw.biomes) && raw.biomes.length > 0) {
        const data = raw as WorldSnapshot;
        this.world = data;
        if (!data.meta.alt_titles.includes(this.save.activeTitle)) {
          this.save.activeTitle = data.meta.active_title;
          writeSave(this.save);
        }
        this.engine.syncWorldData(data.biomes);
        this.renderCodex();
        this.mcpSyncStatus.textContent = 'Актуально (онлайн)';
        if (notifyUser) {
          this.showToast('Мир синхронизирован', 'Данные загружены с MCP-сервера 3d.hara.center.');
        }
      }
    } catch {
      this.mcpSyncStatus.textContent = 'Локальный режим';
    }
  }

  private renderCodex(): void {
    const { meta, stats, biomes, lore, characters } = this.world;
    this.hudGameTitle.textContent = this.save.activeTitle;
    this.codexHeading.textContent = `Кодекс «${this.save.activeTitle}»`;
    this.codexGenre.textContent = meta.genre;
    this.codexTagline.textContent = meta.tagline;
    this.codexPrologue.textContent = meta.prologue;
    this.codexMainGoal.textContent = meta.main_goal;
    this.mcpCounts.textContent = `${stats.biomes} миров • ${stats.characters} персонажей • ${stats.lore} записей лора`;

    clearEl(this.titlePills);
    meta.alt_titles.forEach((t) => {
      const btn = createEl('button', 'title-pill', t);
      btn.type = 'button';
      if (t === this.save.activeTitle) btn.classList.add('is-active');
      btn.addEventListener('click', () => {
        this.save.activeTitle = t;
        writeSave(this.save);
        this.renderCodex();
      });
      this.titlePills.appendChild(btn);
    });

    clearEl(this.legendCards);
    lore
      .filter((e) => e.category === 'legend' || e.category === 'mechanic' || e.category === 'idea')
      .forEach((item) => {
        const card = createEl('article', 'codex-card');
        card.appendChild(createEl('span', 'codex-card-tag', item.category));
        card.appendChild(createEl('h4', '', item.title));
        card.appendChild(createEl('p', '', item.content));
        this.legendCards.appendChild(card);
      });

    clearEl(this.worldsCards);
    biomes.forEach((b) => {
      const collected = this.save.collectedShards.includes(b.id);
      const card = createEl('article', 'codex-card');
      card.appendChild(
        createEl('span', 'codex-card-tag', `${b.shard_name} • ${collected ? 'Собран' : 'За порталом'}`),
      );
      card.appendChild(createEl('h4', '', b.name));
      card.appendChild(createEl('p', '', b.summary));
      card.appendChild(createEl('p', '', `Задания: ${b.quests}`));
      const goBtn = createEl('button', 'btn-brass', 'Перенестись в мир');
      goBtn.type = 'button';
      goBtn.addEventListener('click', () => {
        this.closeCodex();
        this.engine.teleportToBiome(b.id, true);
      });
      card.appendChild(goBtn);
      this.worldsCards.appendChild(card);
    });

    clearEl(this.shadowsCards);
    lore
      .filter((e) => e.category === 'order_of_shadows')
      .forEach((s) => {
        const card = createEl('article', 'codex-card');
        card.appendChild(createEl('span', 'codex-card-tag', 'Орден Теней'));
        card.appendChild(createEl('h4', '', s.title));
        card.appendChild(createEl('p', '', s.content));
        this.shadowsCards.appendChild(card);
      });

    clearEl(this.charactersCards);
    characters.forEach((c) => {
      const card = createEl('article', 'codex-card');
      card.appendChild(createEl('span', 'codex-card-tag', c.role));
      card.appendChild(createEl('h4', '', c.name));
      card.appendChild(createEl('p', '', c.description));
      this.charactersCards.appendChild(card);
    });
  }

  private flashDamage(): void {
    this.damageVignette.classList.add('is-hit');
    if (this.damageTimer !== null) window.clearTimeout(this.damageTimer);
    this.damageTimer = window.setTimeout(() => {
      this.damageVignette.classList.remove('is-hit');
    }, 240);
  }

  private showToast(title: string, message: string, durationMs = 3800): void {
    this.toastTitle.textContent = title;
    this.toastMessage.textContent = message;
    this.toastBanner.hidden = false;
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastBanner.hidden = true;
    }, durationMs);
  }
}

new CrystalEngineApp();
