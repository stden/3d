// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_WORLD } from '../../src/data/lore';
import type { EngineCallbacks } from '../../src/engine/gameEngine';
import type { EngineHudState } from '../../src/engine/types';

const INDEX_HTML = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');

function mountIndexHtml(): void {
  const parsed = new DOMParser().parseFromString(INDEX_HTML, 'text/html');
  parsed.querySelectorAll('script').forEach((s) => s.remove());
  document.documentElement.replaceChildren(parsed.documentElement.cloneNode(true));
}

function makeHud(overrides: Partial<EngineHudState> = {}): EngineHudState {
  return {
    biomeId: 'temple',
    biomeName: 'Древний Храм',
    hp: 85,
    maxHp: 100,
    stamina: 90,
    maxStamina: 100,
    shardsCollected: 1,
    totalShards: 5,
    questTitle: 'Порталы',
    questProgressText: '1 / 5',
    pulseCooldownRatio: 0.4,
    dashCooldownRatio: 0,
    sparkCooldownRatio: 0.2,
    bossName: 'Командор Теней',
    bossHp: 180,
    bossMaxHp: 240,
    interactPrompt: '[E] Войти в портал',
    fps: 60,
    playerRelX: 0,
    playerRelZ: 0,
    playerYaw: 0,
    islandRadius: 20,
    minimapMarkers: [],
    ...overrides,
  };
}

let capturedCallbacks!: EngineCallbacks;
const engineSpy = {
  syncWorldData: vi.fn(),
  setPaused: vi.fn(),
  teleportToBiome: vi.fn(),
  resetProgress: vi.fn(),
  setVirtualMove: vi.fn(),
  requestJump: vi.fn(),
  triggerDash: vi.fn(),
  triggerSpark: vi.fn(),
  triggerLightPulse: vi.fn(),
  triggerInteract: vi.fn(),
  dispose: vi.fn(),
};
const renderMinimapSpy = vi.fn();

const storeMap = new Map<string, string>();
const memoryStorage: Storage = {
  get length() {
    return storeMap.size;
  },
  clear: () => storeMap.clear(),
  getItem: (key: string) => storeMap.get(key) ?? null,
  key: (index: number) => Array.from(storeMap.keys())[index] ?? null,
  removeItem: (key: string) => {
    storeMap.delete(key);
  },
  setItem: (key: string, value: string) => {
    storeMap.set(key, String(value));
  },
};

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  storeMap.clear();
  vi.stubGlobal('localStorage', memoryStorage);
  mountIndexHtml();

  vi.doMock('../../src/engine/gameEngine', () => {
    class MockCrystalGameEngine {
      syncWorldData = engineSpy.syncWorldData;
      setPaused = engineSpy.setPaused;
      teleportToBiome = engineSpy.teleportToBiome;
      resetProgress = engineSpy.resetProgress;
      setVirtualMove = engineSpy.setVirtualMove;
      requestJump = engineSpy.requestJump;
      triggerDash = engineSpy.triggerDash;
      triggerSpark = engineSpy.triggerSpark;
      triggerLightPulse = engineSpy.triggerLightPulse;
      triggerInteract = engineSpy.triggerInteract;
      dispose = engineSpy.dispose;

      constructor(
        _canvas: HTMLCanvasElement,
        _shell: HTMLElement,
        _biomes: unknown[],
        _shards: string[],
        _objectives: string[],
        _biomeId: string,
        callbacks: EngineCallbacks,
      ) {
        capturedCallbacks = callbacks;
      }
    }
    return {
      CrystalGameEngine: MockCrystalGameEngine,
      renderMinimap: renderMinimapSpy,
    };
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.doUnmock('../../src/engine/gameEngine');
});

describe('src/main.ts', () => {
  it('bootstraps UI, syncs with MCP server, handles HUD/codex/skills/D-pad/victory/timers, and restores saved progress', async () => {
    vi.useFakeTimers();

    localStorage.setItem(
      'crystal3d_save_v2',
      JSON.stringify({
        collectedShards: ['temple', 42],
        completedObjectives: ['emerald-shrine-1', null],
        activeBiomeId: 'emerald-wilds',
        activeTitle: 'Кристалл Жизни',
      }),
    );

    const updatedWorld = structuredClone(DEFAULT_WORLD);
    updatedWorld.meta.active_title = 'Новое Имя';
    updatedWorld.meta.alt_titles = ['Новое Имя'];

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => updatedWorld,
      }),
    );

    await import('../../src/main');
    // Flush initial async syncFromServer promise (activeTitle fallback when saved title not in alt_titles)
    await vi.runAllTimersAsync();
    expect(engineSpy.syncWorldData).toHaveBeenCalledTimes(1);
    expect(document.getElementById('mcp-sync-status')?.textContent).toBe('Актуально (онлайн)');

    // Trigger all engine callbacks
    capturedCallbacks.onHudUpdate(makeHud());
    expect(document.getElementById('boss-bar-wrap')?.hidden).toBe(false);
    expect(document.getElementById('interact-prompt')?.hidden).toBe(false);
    expect(renderMinimapSpy).toHaveBeenCalled();

    capturedCallbacks.onHudUpdate(
      makeHud({
        bossName: null,
        interactPrompt: null,
        sparkCooldownRatio: 0,
        pulseCooldownRatio: 0,
        dashCooldownRatio: 0.5,
      }),
    );
    expect(document.getElementById('boss-bar-wrap')?.hidden).toBe(true);
    expect(document.getElementById('interact-prompt')?.hidden).toBe(true);

    // onToast overwrite + expire timer + onDamageFlash overwrite + expire timer
    capturedCallbacks.onToast('Title 1', 'Msg 1');
    capturedCallbacks.onToast('Title 2', 'Msg 2', 1200);
    expect(document.getElementById('toast-banner')?.hidden).toBe(false);
    capturedCallbacks.onDamageFlash();
    capturedCallbacks.onDamageFlash();
    expect(document.getElementById('damage-vignette')?.classList.contains('is-hit')).toBe(true);
    vi.advanceTimersByTime(1500);
    expect(document.getElementById('toast-banner')?.hidden).toBe(true);
    expect(document.getElementById('damage-vignette')?.classList.contains('is-hit')).toBe(false);

    // onProgressChanged & onRestorationComplete
    capturedCallbacks.onProgressChanged(['temple'], ['emerald-shrine-1'], 'temple');
    expect(localStorage.getItem('crystal3d_save_v2')).toContain('emerald-shrine-1');
    capturedCallbacks.onRestorationComplete();
    expect(document.getElementById('victory-modal')?.hidden).toBe(false);

    // Victory modal buttons
    (document.getElementById('btn-victory-continue') as HTMLButtonElement).click();
    expect(document.getElementById('victory-modal')?.hidden).toBe(true);
    (document.getElementById('btn-victory-reset') as HTMLButtonElement).click();
    expect(engineSpy.resetProgress).toHaveBeenCalledTimes(1);

    // Codex opening, switching tabs, closing, toggling via callback
    document.getElementById('btn-open-codex')?.click(); // open on legend
    document.getElementById('btn-open-portals')?.click(); // switch open codex to worlds tab
    document.getElementById('btn-close-codex')?.click(); // close
    capturedCallbacks.onToggleCodex(); // open via shortcut callback (tab undefined)
    capturedCallbacks.onToggleCodex(); // close same tab via shortcut callback

    // Open again to test codex tabs & pills & biome teleport button & reset button
    document.getElementById('btn-open-codex')?.click();
    document.querySelectorAll<HTMLButtonElement>('.codex-tab').forEach((btn) => btn.click());
    // Also create a stray .codex-tab without data-tab before next load or test missing attribute below
    const titlePill = document.querySelector<HTMLButtonElement>('#title-pills .title-pill');
    titlePill?.click();

    const teleportBtn = document.querySelector<HTMLButtonElement>('#worlds-cards button');
    teleportBtn?.click();
    expect(engineSpy.teleportToBiome).toHaveBeenCalledWith('temple', true);

    // Manual MCP sync button WITH notifyUser=true
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => updatedWorld,
      }),
    );
    document.getElementById('btn-sync-mcp')?.click();
    await vi.runAllTimersAsync();
    expect(engineSpy.syncWorldData).toHaveBeenCalledTimes(2);

    // Switch MCP client pills (ChatGPT -> Claude -> Grok) & test clipboard copy (ok, rejected, unavailable)
    const mcpPills = Array.from(document.querySelectorAll<HTMLButtonElement>('#mcp-client-pills .title-pill'));
    expect(mcpPills.length).toBeGreaterThanOrEqual(6);
    mcpPills[1].click(); // Claude
    expect(document.getElementById('mcp-client-title')?.textContent).toContain('Claude');
    expect(document.getElementById('mcp-client-snippet')?.textContent).toContain('mcp-remote');
    mcpPills[2].click(); // Grok
    expect(document.getElementById('mcp-client-title')?.textContent).toContain('Grok');

    const writeTextOk = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: writeTextOk } });
    document.getElementById('btn-copy-mcp-url')?.click();
    await vi.runAllTimersAsync();
    expect(writeTextOk).toHaveBeenCalledWith('https://3d.hara.center/mcp');
    expect(document.getElementById('toast-title')?.textContent).toBe('Скопировано');

    const writeTextErr = vi.fn().mockRejectedValue(new Error('Clipboard blocked'));
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: writeTextErr } });
    document.getElementById('btn-copy-mcp-config')?.click();
    await vi.runAllTimersAsync();
    expect(document.getElementById('toast-title')?.textContent).toContain('Скопируйте');

    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
    document.getElementById('btn-copy-mcp-url')?.click();
    expect(document.getElementById('toast-message')?.textContent).toContain('Буфер обмена недоступен');

    document.getElementById('btn-reset-progress')?.click();
    expect(engineSpy.resetProgress).toHaveBeenCalledTimes(2);

    // Skill buttons
    document.getElementById('skill-spark')?.click();
    document.getElementById('skill-pulse')?.click();
    document.getElementById('skill-dash')?.click();
    document.getElementById('skill-jump')?.click();
    document.getElementById('skill-interact')?.click();
    expect(engineSpy.triggerSpark).toHaveBeenCalled();
    expect(engineSpy.triggerLightPulse).toHaveBeenCalled();
    expect(engineSpy.triggerDash).toHaveBeenCalled();
    expect(engineSpy.requestJump).toHaveBeenCalled();
    expect(engineSpy.triggerInteract).toHaveBeenCalled();

    // Touch D-Pad pointer events
    document.querySelectorAll<HTMLButtonElement>('.dpad-btn').forEach((btn) => {
      btn.dispatchEvent(new Event('pointerdown', { cancelable: true }));
      btn.dispatchEvent(new Event('pointerup'));
    });
    expect(engineSpy.setVirtualMove).toHaveBeenCalledWith(0, -1);
    expect(engineSpy.setVirtualMove).toHaveBeenCalledWith(0, 0);

    // Window keydown hides controls banner
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    expect(document.getElementById('controls-banner')?.classList.contains('is-hidden')).toBe(true);
  });

  it('handles storage errors, non-string/invalid save payloads, failed/invalid MCP sync, and optional DOM omissions', async () => {
    // 1. Corrupted/invalid-field save + localStorage.setItem throw + HTTP 500 fetch
    localStorage.setItem(
      'crystal3d_save_v2',
      JSON.stringify({
        collectedShards: 'bad',
        completedObjectives: 123,
        activeBiomeId: 99,
        activeTitle: null,
      }),
    );
    vi.spyOn(memoryStorage, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });

    // Remove optional DOM nodes & add invalid dataset buttons to cover ?. and if (!...) branches
    for (const id of [
      'btn-open-codex',
      'btn-open-portals',
      'btn-close-codex',
      'skill-jump',
      'skill-interact',
      'btn-sync-mcp',
      'btn-reset-progress',
      'btn-victory-continue',
      'btn-victory-reset',
    ]) {
      document.getElementById(id)?.remove();
    }
    const extraTab = document.createElement('button');
    extraTab.className = 'codex-tab';
    document.body.appendChild(extraTab);
    const extraDpad = document.createElement('button');
    extraDpad.className = 'dpad-btn';
    document.body.appendChild(extraDpad);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 503 }),
    );

    await import('../../src/main');
    await Promise.resolve();
    await Promise.resolve();

    document.getElementById('tab-legend')?.remove();
    extraTab.click();
    // writeSave error caught on progress change
    capturedCallbacks.onProgressChanged([], [], 'temple');
    capturedCallbacks.onToggleCodex(); // switches when tab-legend is missing (if (el) false branch)
    expect(document.getElementById('mcp-sync-status')?.textContent).toBe('Локальный режим');

    // 2. Fresh module with localStorage.getItem throwing + invalid JSON payload from /api/world
    vi.resetModules();
    vi.restoreAllMocks();
    mountIndexHtml();
    vi.doMock('../../src/engine/gameEngine', () => ({
      CrystalGameEngine: class {
        syncWorldData = engineSpy.syncWorldData;
        setPaused = engineSpy.setPaused;
        teleportToBiome = engineSpy.teleportToBiome;
        resetProgress = engineSpy.resetProgress;
        setVirtualMove = engineSpy.setVirtualMove;
        requestJump = engineSpy.requestJump;
        triggerDash = engineSpy.triggerDash;
        triggerSpark = engineSpy.triggerSpark;
        triggerLightPulse = engineSpy.triggerLightPulse;
        triggerInteract = engineSpy.triggerInteract;
        dispose = engineSpy.dispose;
      },
      renderMinimap: renderMinimapSpy,
    }));
    vi.stubGlobal('localStorage', memoryStorage);
    vi.spyOn(memoryStorage, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ meta: null, biomes: [] }),
      }),
    );
    await import('../../src/main');
    await Promise.resolve();
    await Promise.resolve();
    expect(engineSpy.syncWorldData).toHaveBeenCalledTimes(0);
  });
});
