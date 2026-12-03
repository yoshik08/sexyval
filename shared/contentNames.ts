// Skin names from Riot's official content list (HenrikDev /valorant/v1/content). On patch day it already knows
// new skins that valorant-api.com doesn't have yet. It carries names only, no pictures. Pure: no I/O.

export interface ContentSkinName {
  name: string;
  skinId?: string;
}

/** levelId (lowercase) → its skin's name and id. */
export type ContentNames = Record<string, ContentSkinName>;

const lvl = /_lv\d+(?=_primaryasset)/i;

/**
 * Store offers name skin *level* ids. A level's assetName is its skin's with `_LvN` added
 * (Default__Burst_HypeBeast3_Lv1_PrimaryAsset_C → Default__Burst_HypeBeast3_PrimaryAsset_C), which links the
 * two. When no skin matches, the level's own name without " Level N" is used. Bad entries are skipped.
 */
export function parseContentNames(data: unknown): ContentNames {
  const d = (data && typeof data === 'object' ? (data as any).data ?? data : {}) as any;
  const skins: any[] = Array.isArray(d.skins) ? d.skins : [];
  const levels: any[] = Array.isArray(d.skinLevels) ? d.skinLevels : [];
  const byAsset = new Map<string, { id: string; name: string }>();
  for (const s of skins) {
    if (typeof s?.id === 'string' && typeof s?.name === 'string' && typeof s?.assetName === 'string') byAsset.set(s.assetName.toLowerCase(), { id: s.id.toLowerCase(), name: clean(s.name) });
  }
  const out: ContentNames = {};
  for (const l of levels) {
    if (typeof l?.id !== 'string' || typeof l?.name !== 'string') continue;
    const skin = typeof l.assetName === 'string' ? byAsset.get(l.assetName.replace(lvl, '').toLowerCase()) : undefined;
    const name = skin?.name ?? clean(l.name).replace(/\s+Level\s+\d+$/i, '');
    if (name) out[l.id.toLowerCase()] = { name, skinId: skin?.id };
  }
  for (const s of byAsset.values()) out[s.id] ??= { name: s.name, skinId: s.id };
  return out;
}

function clean(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/**
 * A bundle's name from its skins' names when nothing else knows it: the words every name starts with
 * ("Prime Warden", "Prime Ghost" → "Prime"). Undefined when there are fewer than two names or no shared start.
 */
export function sharedNamePrefix(names: string[]): string | undefined {
  if (names.length < 2) return undefined;
  const split = names.map((n) => n.split(' '));
  const out: string[] = [];
  for (let i = 0; ; i++) {
    const w = split[0][i];
    if (w == null || split.some((s) => s[i] !== w || s.length <= i + 1)) break;
    out.push(w);
  }
  return out.length ? out.join(' ') : undefined;
}
