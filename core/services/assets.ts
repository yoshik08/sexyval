import type { Platform } from '../platform';
import type { AgentInfo, MapInfo, RankInfo } from '../../shared/types';
import { skinArtCandidates } from '../../shared/skinArt';

const BASE = 'https://valorant-api.com/v1';
const MAX_AGE = 24 * 60 * 60 * 1000;

interface SkinEntry {
  skinId?: string;
  name: string;
  icon?: string;
  /** The skin's other base-look pictures (shared/skinArt.ts), for when `icon` fails or is a placeholder. */
  alts?: string[];
  tierId?: string;
}
export interface TierEntry {
  name: string;
  icon?: string;
  color?: string;
}

interface Cached<T> {
  fetchedAt: number;
  data: T;
}

function hex(c: unknown): string | undefined {
  if (typeof c !== 'string' || !/^[0-9a-f]{6,8}$/i.test(c)) return undefined;
  return `#${c.slice(0, 6)}`;
}

/** Fetches valorant-api.com indexes at runtime, caches compact copies on disk. */
export class AssetService {
  private agents = new Map<string, AgentInfo>();
  private maps = new Map<string, MapInfo>();
  private skins = new Map<string, SkinEntry>();
  private tiers = new Map<string, TierEntry>();
  private ranks = new Map<number, RankInfo>();
  ready = false;

  /** `file` names a cache file (desktop: a path in the assets folder; Android: a key in the app's store). */
  constructor(
    private readonly file: (name: string) => string,
    private readonly platform: Pick<Platform, 'http' | 'json' | 'log' | 'assetUrl'>,
  ) {}

  private async cached<T>(name: string, url: string, transform: (data: any) => T, force = false): Promise<T | null> {
    const file = this.file(`${name}.json`);
    const disk = await this.platform.json.readJson<Cached<T> | null>(file, null);
    if (!force && disk && Date.now() - disk.fetchedAt < MAX_AGE) return disk.data;
    try {
      const r = await this.platform.http.request(url, { timeoutMs: 20000 });
      if (r.status !== 200 || !r.json?.data) throw new Error(`status ${r.status}`);
      const data = transform(r.json.data);
      await this.platform.json.writeJson(file, { fetchedAt: Date.now(), data });
      return data;
    } catch (e) {
      this.platform.log.warn(`assets ${name} fetch failed${disk ? ', using stale cache' : ''}`, e);
      return disk?.data ?? null;
    }
  }

  async load(): Promise<void> {
    const [agents, maps, skins, tiers, ranks] = await Promise.all([
      this.cached('agents', `${BASE}/agents?isPlayableCharacter=true`, (d: any[]) =>
        d.map((a) => ({
          id: String(a.uuid).toLowerCase(),
          name: a.displayName,
          icon: a.displayIcon ?? undefined,
          portrait: a.fullPortrait ?? a.bustPortrait ?? undefined,
          role: a.role?.displayName ?? undefined,
        })),
      ),
      this.cached('maps', `${BASE}/maps`, (d: any[]) =>
        d.map((m) => ({ id: m.mapUrl, name: m.displayName, splash: m.splash ?? undefined, listIcon: m.listViewIcon ?? undefined })),
      ),
      this.loadSkins(false),
      this.cached('contenttiers', `${BASE}/contenttiers`, (d: any[]) =>
        d.map((t) => [String(t.uuid).toLowerCase(), { name: t.devName ?? t.displayName, icon: t.displayIcon, color: hex(t.highlightColor) }] as [string, TierEntry]),
      ),
      this.cached('competitivetiers', `${BASE}/competitivetiers`, (d: any[]) => {
        const last = d[d.length - 1];
        return (last?.tiers ?? []).map((t: any) => ({ tier: Number(t.tier), name: t.tierName, icon: t.smallIcon ?? undefined, color: hex(t.color) }));
      }),
    ]);
    for (const a of agents ?? []) this.agents.set(a.id, a);
    for (const m of maps ?? []) this.maps.set(m.id, m);
    for (const [k, v] of skins ?? []) this.skins.set(k, v);
    for (const [k, v] of tiers ?? []) this.tiers.set(k, v);
    for (const r of ranks ?? []) this.ranks.set(r.tier, r);
    this.ready = this.agents.size > 0;
    this.platform.log.info(`assets: ${this.agents.size} agents, ${this.maps.size} maps, ${this.skins.size} skin ids, ${this.ranks.size} ranks`);
  }

  // skins3: entries carry fallback pictures (alts), so the skins2 copy cached before 2.4.2 is not read.
  private loadSkins(force: boolean) {
    return this.cached(
      'skins3',
      `${BASE}/weapons/skins`,
      (d: any[]) => {
        // Map every level UUID (store offers use level ids) to its parent skin.
        const out: [string, SkinEntry][] = [];
        for (const s of d) {
          // Never the skin's own displayIcon first: it is Riot's grey X on some skins (shared/skinArt.ts).
          const [icon, ...alts] = skinArtCandidates(s);
          const entry: SkinEntry = { skinId: String(s.uuid).toLowerCase(), name: s.displayName, icon, alts: alts.length ? alts : undefined, tierId: s.contentTierUuid?.toLowerCase() };
          out.push([String(s.uuid).toLowerCase(), entry]);
          for (const l of s.levels ?? []) out.push([String(l.uuid).toLowerCase(), entry]);
        }
        return out;
      },
      force,
    );
  }

  private lastForced = 0;

  /**
   * The store named a skin the index doesn't know: a bundle released after the cached copy (or after
   * valorant-api.com's last update). Re-download the skin and tier indexes, at most every 15 minutes, and
   * report whether that taught us any new skin. The shop calls this on its own; nobody has to ask.
   */
  async refresh(): Promise<boolean> {
    if (Date.now() - this.lastForced < 15 * 60 * 1000) return false;
    this.lastForced = Date.now();
    const before = this.skins.size;
    const [skins, tiers] = await Promise.all([
      this.loadSkins(true),
      this.cached('contenttiers', `${BASE}/contenttiers`, (d: any[]) => d.map((t) => [String(t.uuid).toLowerCase(), { name: t.devName ?? t.displayName, icon: t.displayIcon, color: hex(t.highlightColor) }] as [string, TierEntry]), true),
    ]);
    for (const [k, v] of skins ?? []) this.skins.set(k, v);
    for (const [k, v] of tiers ?? []) this.tiers.set(k, v);
    const learned = this.skins.size - before;
    this.platform.log.info(`assets: forced skin refresh, ${learned} new skin ids`);
    return learned > 0;
  }

  agent(id: string | null | undefined): AgentInfo | undefined {
    if (!id) return undefined;
    const a = this.agents.get(String(id).toLowerCase());
    if (!a) return { id, name: 'Unknown' };
    return { ...a, icon: this.platform.assetUrl(a.icon), portrait: this.platform.assetUrl(a.portrait) };
  }

  /** Map asset path → display name (Android's Live watch names the map natively). */
  mapNames(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [url, m] of this.maps) out[url] = m.name;
    return out;
  }

  map(mapUrl: string | null | undefined): MapInfo | undefined {
    if (!mapUrl) return undefined;
    const m = this.maps.get(mapUrl);
    if (!m) {
      const name = mapUrl.split('/').filter(Boolean).pop() ?? mapUrl;
      return { id: mapUrl, name };
    }
    return { ...m, splash: this.platform.assetUrl(m.splash), listIcon: this.platform.assetUrl(m.listIcon) };
  }

  mapName(mapUrl: string | null | undefined): string | undefined {
    return this.map(mapUrl)?.name;
  }

  rank(tier: unknown): RankInfo | undefined {
    const t = Number(tier);
    if (!Number.isFinite(t)) return undefined;
    const r = this.ranks.get(t);
    if (!r) return t > 0 ? { tier: t, name: `Tier ${t}` } : undefined;
    return { ...r, icon: this.platform.assetUrl(r.icon) };
  }

  /**
   * Every store skin once (those with a content tier), with all its level ids, its tier colour and its pictures as
   * remote URLs in the order `skin()` would try them. The Android widget's background refresh names a new day's
   * offers with it while the app is closed (mobile/live/widget.ts).
   */
  skinIndex(): { skinId: string; name: string; color?: string; images: string[]; levels: string[] }[] {
    const bySkin = new Map<string, { entry: SkinEntry; levels: string[] }>();
    for (const [id, entry] of this.skins) {
      if (!entry.skinId || !entry.tierId) continue;
      let group = bySkin.get(entry.skinId);
      if (!group) bySkin.set(entry.skinId, (group = { entry, levels: [] }));
      if (id !== entry.skinId) group.levels.push(id);
    }
    return [...bySkin.values()].map(({ entry, levels }) => ({
      skinId: entry.skinId!,
      name: entry.name,
      color: this.tiers.get(entry.tierId!)?.color,
      images: [entry.icon, ...(entry.alts ?? [])].filter((u): u is string => typeof u === 'string' && u.startsWith('https://')),
      levels,
    }));
  }

  skin(levelId: string | null | undefined): { skinId?: string; name: string; icon?: string; iconAlts?: string[]; tier?: TierEntry } | undefined {
    if (!levelId) return undefined;
    const s = this.skins.get(String(levelId).toLowerCase());
    if (!s) return undefined;
    const tier = s.tierId ? this.tiers.get(s.tierId) : undefined;
    const iconAlts = s.alts?.map((u) => this.platform.assetUrl(u)).filter((u): u is string => !!u);
    return { skinId: s.skinId, name: s.name, icon: this.platform.assetUrl(s.icon), iconAlts: iconAlts?.length ? iconAlts : undefined, tier: tier ? { ...tier, icon: this.platform.assetUrl(tier.icon) } : undefined };
  }
}
