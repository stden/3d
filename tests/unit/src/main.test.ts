// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_WORLD, type WorldSnapshot } from '../../../src/data/lore';
import type { EngineCallbacks } from '../../../src/engine/gameEngine';
import type { EngineHudState } from '../../../src/engine/types';

const engineMockState = vi.hoisted(() => ({
  callbacks: null as EngineCallbacks | null,
  instances: [] as Array<{
    syncWorldData: ReturnType<typeof vi.fn>;
    setPaused: ReturnType<typeof vi.fn>;
    teleportToBiome: ReturnType<typeof vi.fn>;
    resetProgress: ReturnType<typeof vi.fn>;
    setVirtualMove: ReturnType<typeof vi.fn>;
    requestJump: ReturnType<typeof vi.fn>;
    triggerDash: ReturnType<typeof vi.fn>;
    triggerSpark: ReturnType<typeof vi.fn>;
    triggerLightPulse: ReturnType<typeof vi.fn>;
    triggerInteract: ReturnType<typeof vi.fn>;
  }>,
  renderMinimap: vi.fn(),
}));

vi.mock('../../../src/engine/gameEngine', () => {
  class CrystalGameEngine {
    public syncWorldData = vi.fn();
    public setPaused = vi.fn();
    public teleportToBiome = vi.fn();
    public resetProgress = vi.fn();
    public setVirtualMove = vi.fn();
    public requestJump = vi.fn();
    public triggerDash = vi.fn();
    public triggerSpark = vi.fn();
    public triggerLightPulse = vi.fn();
    public triggerInteract = vi.fn();

    constructor(
      _canvas: HTMLCanvasElement,
      _shell: HTMLElement,
      _biomes: unknown,
      _shards: string[],
      _objectives: string[],
      _biomeId: string,
      callbacks: EngineCallbacks,
    ) {
      engineMockState.callbacks = callbacks;
      engineMockState.instances.push(this);
    }
  }
  return {
    CrystalGameEngine,
    renderMinimap: engineMockState.renderMinimap,
  };
});

const INDEX_HTML = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');

function mountGameDom(options: { addBogusTabAndDpad?: boolean } = {}): void {
  const parsed = new DOMParser().parseFromString(INDEX_HTML, 'text/html');
  parsed.querySelectorAll('script').forEach((s) => s.remove());
  const nodes = Array.from(parsed.body.childNodes).map((node) => document.importNode(node, true));
  document.body.replaceChildren(...nodes);
  if (options.addBogusTabAndDpad) {
    const tabBar = document.querySelector('.codex-tabs');
    const bogusTab = document.createElement('button');
    bogusTab.className = 'codex-tab';
    tabBar?.appendChild(bogusTab);

    const dpad = document.querySelector('.dpad');
    const bogusBtn = document.createElement('button');
    bogusBtn.className = 'dpad-btn';
    dpad?.appendChild(bogusBtn);
  }
}

function makeHud(overrides: Partial<EngineHudState> = {}): EngineHudState {
  return {
    biomeId: 'temple',
    biomeName: 'Древний Храм',
    hp: 85,
    maxHp: 100,
    stamina: 60,
    maxStamina: 100,
    shardsCollected: 2,
    totalShards: 5,
    questTitle: 'Задание',
    questProgressText: 'Прогресс',
    pulseCooldownRatio: 0.4,
    dashCooldownRatio: 0.2,
    sparkCooldownRatio: 0.5,
    bossName: 'Страж Глубин',
    bossHp: 120,
    bossMaxHp: 240,
    interactPrompt: '[E] Войти в портал',
    fps: 58,
    playerRelX: 0,
    playerRelZ: 0,
    playerYaw: 0,
    islandRadius: 20,
    minimapMarkers: [],
    ...overrides,
  };
}

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
  };
}

describe('src/main', () => {
  let memoryStorage: ReturnType<typeof createMemoryStorage>;

  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    memoryStorage = createMemoryStorage();
    vi.stubGlobal('localStorage', memoryStorage);
    engineMockState.callbacks = null;
    engineMockState.instances = [];
    engineMockState.renderMinimap.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('boots app, syncs world snapshot, handles HUD, codex tabs, virtual controls, timers, and progress', async () => {
    mountGameDom({ addBogusTabAndDpad: true });
    localStorage.setItem(
      'crystal3d_save_v2',
      JSON.stringify({
        collectedShards: ['temple', 999],
        completedObjectives: ['emerald-shrine-1', null],
        activeBiomeId: 'emerald-wilds',
        activeTitle: 'Несуществующее название',
      }),
    );

    const serverSnapshot: WorldSnapshot = structuredClone(DEFAULT_WORLD);
    serverSnapshot.lore.push({
      id: 'idea-1',
      category: 'idea',
      title: 'Идея мира',
      summary: 'S',
      content: 'C',
      biome_id: null,
      tags: [],
      updated_at: '2026-01-01T00:00:00Z',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => serverSnapshot,
      }),
    );

    await import('../../../src/main');
    // Allow initial syncFromServer promise microtasks to flush
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    const engine = engineMockState.instances[0];
    const callbacks = engineMockState.callbacks!;
    expect(engine.syncWorldData).toHaveBeenCalledTimes(1);
    expect(document.getElementById('mcp-sync-status')?.textContent).toBe('Актуально (онлайн)');
    expect(document.getElementById('hud-game-title')?.textContent).toBe('Кристалл Жизни');

    // Manual MCP sync button (`notifyUser = true`)
    document.getElementById('btn-sync-mcp')?.click();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(document.getElementById('toast-title')?.textContent).toBe('Мир синхронизирован');

    // Toast replacement + auto-hide timer
    callbacks.onToast('First', 'One', 1000);
    callbacks.onToast('Second', 'Two', 500);
    vi.advanceTimersByTime(600);
    expect(document.getElementById('toast-banner')?.hidden).toBe(true);

    // Damage flash replacement + timeout cleanup
    callbacks.onDamageFlash();
    callbacks.onDamageFlash();
    expect(document.getElementById('damage-vignette')?.classList.contains('is-hit')).toBe(true);
    vi.advanceTimersByTime(250);
    expect(document.getElementById('damage-vignette')?.classList.contains('is-hit')).toBe(false);

    // HUD update (with boss + prompt + cooldowns, then without boss + without prompt + no cooldowns)
    callbacks.onHudUpdate(makeHud());
    expect(document.getElementById('boss-bar-wrap')?.hidden).toBe(false);
    expect(document.getElementById('interact-prompt')?.hidden).toBe(false);
    callbacks.onHudUpdate(
      makeHud({
        bossName: null,
        interactPrompt: null,
        sparkCooldownRatio: 0,
        pulseCooldownRatio: 0,
        dashCooldownRatio: 0,
      }),
    );
    expect(document.getElementById('boss-bar-wrap')?.hidden).toBe(true);
    expect(document.getElementById('interact-prompt')?.hidden).toBe(true);

    // Progress & Restoration callbacks
    callbacks.onProgressChanged(['temple', 'emerald-wilds'], ['o1'], 'sunken-echo');
    callbacks.onRestorationComplete();
    expect(document.getElementById('victory-modal')?.hidden).toBe(false);

    // Codex open/tab/toggle/close/title-pill/teleport/reset interactions
    document.getElementById('btn-open-codex')?.click();
    expect(document.getElementById('codex-modal')?.hidden).toBe(false);
    document.getElementById('btn-open-codex')?.click(); // same active tab -> closes
    expect(document.getElementById('codex-modal')?.hidden).toBe(true);

    callbacks.onToggleCodex(); // opens
    document.getElementById('btn-open-portals')?.click(); // switches open codex to worlds tab
    const tabs = document.querySelectorAll<HTMLButtonElement>('.codex-tab');
    tabs[0].click(); // switch back to legend
    tabs[tabs.length - 1].click(); // bogus tab without data-tab

    const altPill = document.querySelectorAll<HTMLButtonElement>('.title-pill')[1];
    altPill.click();
    expect(document.getElementById('hud-game-title')?.textContent).toBe('Сердце Мира');

    const teleportBtn = document.querySelector<HTMLButtonElement>('#worlds-cards .btn-brass');
    teleportBtn?.click();
    expect(engine.teleportToBiome).toHaveBeenCalled();

    document.getElementById('btn-close-codex')?.click();
    document.getElementById('btn-reset-progress')?.click();
    expect(engine.resetProgress).toHaveBeenCalledTimes(1);

    document.getElementById('btn-victory-continue')?.click();
    expect(document.getElementById('victory-modal')?.hidden).toBe(true);
    document.getElementById('btn-victory-reset')?.click();
    expect(engine.resetProgress).toHaveBeenCalledTimes(2);

    // Skill bar clicks
    document.getElementById('skill-spark')?.click();
    document.getElementById('skill-pulse')?.click();
    document.getElementById('skill-dash')?.click();
    document.getElementById('skill-jump')?.click();
    document.getElementById('skill-interact')?.click();
    expect(engine.triggerSpark).toHaveBeenCalledOnce();
    expect(engine.triggerLightPulse).toHaveBeenCalledOnce();
    expect(engine.triggerDash).toHaveBeenCalledOnce();
    expect(engine.requestJump).toHaveBeenCalledOnce();
    expect(engine.triggerInteract).toHaveBeenCalledOnce();

    // First keydown hides controls banner
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    expect(document.getElementById('controls-banner')?.classList.contains('is-hidden')).toBe(true);

    // Touch D-pad pointer events
    const upBtn = document.querySelector<HTMLButtonElement>('.dpad-btn[data-move="up"]')!;
    upBtn.dispatchEvent(new Event('pointerdown', { cancelable: true }));
    expect(engine.setVirtualMove).toHaveBeenCalledWith(0, -1);
    upBtn.dispatchEvent(new Event('pointerup'));
    upBtn.dispatchEvent(new Event('pointerleave'));
    upBtn.dispatchEvent(new Event('pointercancel'));
    expect(engine.setVirtualMove).toHaveBeenCalledWith(0, 0);
  });

  it('handles storage errors, non-array save fields, empty/failing /api/world responses, and missing tab panes', async () => {
    mountGameDom();

    // Non-array/non-string save fields hit fallback branches in loadSave
    localStorage.setItem(
      'crystal3d_save_v2',
      JSON.stringify({
        collectedShards: 'bad',
        completedObjectives: 123,
        activeBiomeId: 42,
        activeTitle: null,
      }),
    );

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 500 }) // initial boot sync fails -> 'Локальный режим'
      .mockResolvedValueOnce({ ok: true, json: async () => ({ meta: null, biomes: [] }) }) // invalid payload branch
      .mockResolvedValueOnce({ ok: true, json: async () => DEFAULT_WORLD }); // valid payload where activeTitle already in alt_titles
    vi.stubGlobal('fetch', fetchMock);

    await import('../../../src/main');
    await Promise.resolve();
    await Promise.resolve();
    expect(document.getElementById('mcp-sync-status')?.textContent).toBe('Локальный режим');

    // Sync with invalid snapshot payload (skips update & leaves status)
    document.getElementById('btn-sync-mcp')?.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(document.getElementById('mcp-sync-status')?.textContent).toBe('Синхронизация...');

    // Sync with valid snapshot when activeTitle is already valid (`!alt_titles.includes` false branch)
    // and localStorage.setItem throwing on writeSave
    vi.spyOn(memoryStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceeded');
    });
    document.getElementById('btn-sync-mcp')?.click();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(document.getElementById('mcp-sync-status')?.textContent).toBe('Актуально (онлайн)');

    document.getElementById('tab-mcp')?.remove();
    document.getElementById('btn-open-portals')?.click();
    engineMockState.callbacks?.onProgressChanged(['temple'], [], 'temple');
  });

  it('falls back cleanly when localStorage.getItem throws', async () => {
    mountGameDom();
    vi.spyOn(memoryStorage, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network down')));

    await import('../../../src/main');
    await Promise.resolve();
    await Promise.resolve();
    expect(document.getElementById('hud-game-title')?.textContent).toBe('Кристалл Жизни');
    expect(document.getElementById('mcp-sync-status')?.textContent).toBe('Локальный режим');
  });
});
