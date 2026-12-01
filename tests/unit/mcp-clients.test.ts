import { describe, expect, it } from 'vitest';
import { MCP_CLIENT_GUIDES, MCP_ENDPOINT_URL } from '../../src/data/mcpClients';

describe('src/data/mcpClients.ts', () => {
  it('defines connection guides and snippets for ChatGPT, Claude, Grok, Claude Code, IDEs, and cURL', () => {
    expect(MCP_ENDPOINT_URL).toBe('https://3d.hara.center/mcp');
    const ids = MCP_CLIENT_GUIDES.map((g) => g.id);
    expect(ids).toEqual(['chatgpt', 'claude', 'grok', 'claude-code', 'ide', 'curl']);

    for (const guide of MCP_CLIENT_GUIDES) {
      expect(guide.label.length).toBeGreaterThan(0);
      expect(guide.badge.length).toBeGreaterThan(0);
      expect(guide.authMode.length).toBeGreaterThan(0);
      expect(guide.steps.length).toBeGreaterThanOrEqual(2);
      expect(guide.snippetTitle.length).toBeGreaterThan(0);
      expect(guide.snippet).toContain(MCP_ENDPOINT_URL);
    }
  });
});
