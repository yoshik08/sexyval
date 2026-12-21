import { buildReplay, type MapTransform, type ReplayData } from '../../shared/replay';
import { alignVrf, parseVrf, type VrfTimeline } from '../../shared/vrf';
import type { ReplayListItem, ReplayView } from '../../shared/features';
import { pickHistoryIds, summarizeMatch } from '../../shared/last5';
import { queueTag } from '../../shared/queues';
import type { RiotApi } from '../riot/api';
import type { AssetService } from './assets';
import type { CatalogService } from './catalog';
import type { HistoryService, NameService } from './history';
import { assetUrl, files, log, readJson, writeJson } from '../io';


const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Bump when ReplayData changes shape; older cached copies are rebuilt from the API. */
const CACHE_V = 1;
/** Bump when VrfTimeline changes shape; cached timelines are then read from the file again. */
const VRF_V = 1;

/**
 * Replays tab. Lists Valorant's local .vrf files (they only play inside the game: the format is Riot's own and
 * undocumented) next to your recent matches, and builds a 2D minimap replay for any of them from match
 * details: the positions Riot records at every kill, plant and defuse.
 */
export class ReplayService {
  private inflight = new Map<string, Promise<ReplayView>>();

  constructor(
    private readonly api: RiotApi,
    private readonly assets: AssetService,
    private readonly catalog: CatalogService,
    private readonly history: HistoryService,
    private readonly names: NameService,
    private readonly dir: string,
    /** Where Valorant saves downloaded replays (desktop: main/riot/localPaths.ts); null on a phone (no game files). */
    private readonly demos: string | null = null,
    /** Your other saved accounts: a replay recorded on one of them still shows its agent and K/D/A. */
    private readonly ownPuuids: () => string[] = () => [],
  ) {}

  private async localFiles(): Promise<Map<string, { size: number; savedAt: number; file: string }>> {
    const out = new Map<string, { size: number; savedAt: number; file: string }>();
    const dir = this.demos;
    if (!dir) return out;
    const names = await files.list(dir);
    for (const n of names) {
      if (!n.toLowerCase().endsWith('.vrf')) continue;
      const id = n.slice(0, -4).toLowerCase();
      if (!ID.test(id)) continue;
      // null: deleted while listing
      const st = await files.stat(files.join(dir, n));
      if (st) out.set(id, { size: st.size, savedAt: st.mtimeMs, file: files.join(dir, n) });
    }
    return out;
  }

  /** Local replay files first, then your recent matches (all queues). */
  async list(): Promise<{ items: ReplayListItem[]; folder: string; folderFound: boolean }> {
    const local = await this.localFiles();
    const me = this.api.session.puuid;
    let recent: string[] = [];
    if (me) {
      try {
        recent = pickHistoryIds((await this.api.history(me, 15)).json, 15);
      } catch (e) {
        log.warn('replays: history failed', e);
      }
    }
    const ids = [...new Set([...local.keys(), ...recent.map((x) => x.toLowerCase())])];
    const items = await Promise.all(
      ids.map(async (id): Promise<ReplayListItem> => {
        const d = await this.history.getDetails(id, { cachedOnly: !recent.includes(id) }).catch(() => null);
        const who = d ? [me, ...this.ownPuuids()].find((p) => p && d.players.some((x) => x.subject === p)) : undefined;
        const s = d && who ? summarizeMatch(d, who) : null;
        // None of your accounts played it (watched or downloaded): still show the final score, uncoloured.
        const teams = d && !s ? [...(d.teams ?? [])].sort((a, b) => b.roundsWon - a.roundsWon) : [];
        const neutral = teams.length === 2 ? `${teams[0].roundsWon}-${teams[1].roundsWon}` : undefined;
        const f = local.get(id);
        const map = this.assets.map(d?.mapId);
        return {
          matchId: id,
          startTime: d?.startTime || f?.savedAt || 0,
          mapName: map?.name,
          mapImage: map?.listIcon,
          queueTag: d ? queueTag(d.queueId) : undefined,
          agentIcon: s ? this.assets.agent(s.characterId)?.icon : undefined,
          result: s?.result,
          score: s?.score ?? neutral,
          kda: s ? `${s.kills}/${s.deaths}/${s.assists}` : undefined,
          file: f ? { size: f.size, savedAt: f.savedAt } : undefined,
        };
      }),
    );
    items.sort((a, b) => Number(!!b.file) - Number(!!a.file) || b.startTime - a.startTime);
    const folderFound = this.demos ? (await files.stat(this.demos)) != null : false;
    return { items, folder: this.demos ?? '', folderFound };
  }

  async filePath(matchId: string): Promise<string | null> {
    return (await this.localFiles()).get(matchId.toLowerCase())?.file ?? null;
  }

  private transform(mapId?: string): { tf?: MapTransform; map?: any } {
    const map = this.catalog.browse.maps.find((m: any) => m.id === mapId);
    return { tf: map?.transform, map };
  }

  get(matchId: string, force = false): Promise<ReplayView> {
    const id = matchId.toLowerCase();
    if (!ID.test(id)) return Promise.reject(new Error('Not a match id'));
    const key = this.api.session.generation + ':' + id;
    const running = this.inflight.get(key);
    if (running) return running;
    const p = this.load(id, force).finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  private async load(id: string, force: boolean): Promise<ReplayView> {
    const gen = this.api.session.generation;
    const file = files.join(this.dir, `${id}.json`);
    let data: ReplayData | null = null;
    if (!force) {
      const c = await readJson<{ v: number; data: ReplayData } | null>(file, null);
      if (c?.v === CACHE_V && c.data?.matchId === id && Array.isArray(c.data.players) && Array.isArray(c.data.rounds)) data = c.data;
    }
    if (!data) {
      const res = await this.api.matchDetails(id);
      if (res.status === 404 || !res.json) throw new Error('Riot has no details for this match (yet).');
      const mapId = res.json?.matchInfo?.mapId;
      const { tf } = this.transform(mapId);
      if (!tf) log.warn(`replays: no coordinate transform for ${mapId}`);
      data = buildReplay(res.json, tf);
      // Only cache a replay we could place on the map.
      if (gen !== this.api.session.generation) throw new Error('Account changed.');
      if (tf && data.players.length && data.rounds.length) await writeJson(file, { v: CACHE_V, data }).catch((e) => log.warn('replay cache failed', e));
    }
    // Riot sends empty names in match details now: the name service has them.
    if (this.api.session.puuid) await this.names.waitFor(data.players.filter((p) => !p.name).map((p) => p.puuid), 3000);
    if (gen !== this.api.session.generation) throw new Error('Account changed.');
    const { map } = this.transform(data.mapId);
    const weapons: ReplayView['weapons'] = {};
    for (const w of this.catalog.browse.weapons) weapons[w.id] = { name: w.name, icon: assetUrl(w.icon) };
    const abilities: ReplayView['abilities'] = {};
    for (const a of this.catalog.browse.agents) for (const ab of a.abilities ?? []) abilities[`${a.id}:${ab.slot}`] = { name: ab.name, icon: assetUrl(ab.icon) };
    const local = await this.filePath(id);
    const vrf = local ? await this.vrfTimeline(id, local, data).catch((e) => (log.warn('replays: .vrf read failed', e), undefined)) : undefined;
    return {
      ...data,
      players: data.players.map((p) => {
        const n = this.names.get(p.puuid);
        const ag = this.assets.agent(p.agentId);
        return { ...p, name: p.name ?? n?.name, tag: p.tag ?? n?.tag, agentName: ag?.name, agentIcon: ag?.icon };
      }),
      me: this.api.session.puuid ?? undefined,
      mapName: map?.name ?? this.assets.mapName(data.mapId),
      minimap: assetUrl(map?.icon),
      callouts: (map?.callouts ?? []) as ReplayView['callouts'],
      weapons,
      abilities,
      queueTag: queueTag(data.queueId),
      hasFile: !!local,
      vrf,
    };
  }

  /**
   * Ult and spike times from the local .vrf. A file is 40-70 MB, so it's read once and the small timeline is
   * cached beside the replay, keyed by the file's size and modified time (Valorant rewrites it on re-download).
   */
  private async vrfTimeline(id: string, file: string, data: ReplayData): Promise<VrfTimeline | undefined> {
    const st = await files.stat(file);
    if (!st) return undefined;
    const cache = files.join(this.dir, `${id}.vrf.json`);
    const c = await readJson<{ v: number; size: number; mtime: number; timeline: VrfTimeline } | null>(cache, null);
    if (c?.v === VRF_V && c.size === st.size && c.mtime === st.mtimeMs && c.timeline) return c.timeline;
    const parsed = parseVrf(await files.readBytes(file));
    if (!parsed) {
      log.warn(`replays: ${id}.vrf isn't a replay this version can read`);
      return undefined;
    }
    const timeline = alignVrf(parsed, data.rounds);
    await writeJson(cache, { v: VRF_V, size: st.size, mtime: st.mtimeMs, timeline }).catch((e) => log.warn('replays: .vrf cache failed', e));
    return timeline;
  }
}
