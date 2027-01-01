export interface ProjectMeta {
  id: number;
  active_title: string;
  alt_titles: string[];
  tagline: string;
  genre: string;
  coop_summary: string;
  prologue: string;
  main_goal: string;
  updated_at: string;
}

export interface BiomeRecord {
  id: string;
  name: string;
  subtitle: string;
  summary: string;
  atmosphere: string;
  inhabitants: string;
  quests: string;
  enemies: string;
  shard_name: string;
  npc_name: string;
  npc_dialogue: string;
  lore_fragment: string;
  accent_hex: string;
  fog_hex: string;
  order_index: number;
  updated_at: string;
}

export interface CharacterRecord {
  id: string;
  name: string;
  role: string;
  biome_id: string | null;
  description: string;
  motivation: string;
  abilities: string;
  updated_at: string;
}

export interface LoreEntryRecord {
  id: string;
  category: string;
  title: string;
  summary: string;
  content: string;
  biome_id: string | null;
  tags: string[];
  updated_at: string;
}

export interface WorldSnapshot {
  meta: ProjectMeta;
  biomes: BiomeRecord[];
  characters: CharacterRecord[];
  lore: LoreEntryRecord[];
  stats: {
    biomes: number;
    characters: number;
    lore: number;
    shards: number;
  };
}
