import type { FriendRequestView, FriendView, LeaderboardView, Lineup } from '../../shared/features';
import type { RiotApi } from '../riot/api';
import type { AssetService } from './assets';
import type { CatalogService } from './catalog';
import type { RiotChat } from './riotChat';
import { assetUrl, files, fromBase64, fromUtf8, randomUUID, readJson, writeJson } from '../io';

/** Pure: decode the base64 "private" field of a Valorant presence (Presence.ts schema). */
export function decodePresence(priv: unknown): any | null {
  if (typeof priv !== 'string' || !priv) return null;
  try {
    return JSON.parse(fromUtf8(fromBase64(priv)));
  } catch {
    return null;
  }
}

/** Pure: short human status from a decoded Valorant presence. */
export function presenceStatus(p: any): string | undefined {
  if (!p) return undefined;
  const v = presenceFields(p);
  const queue = v.queueId ? QUEUE_NAMES[v.queueId] ?? v.queueId.replace(/^\w/, (c) => c.toUpperCase()) : '';
  if (v.loop === 'INGAME') return `In game${queue ? ` · ${queue}` : ''} ${v.ally ?? 0}–${v.enemy ?? 0}`;
  if (v.loop === 'PREGAME') return `Agent select${queue ? ` · ${queue}` : ''}`;
  if (v.partyState === 'MATCHMAKING') return `In queue${queue ? ` · ${queue}` : ''}`;
  if (v.loop === 'MENUS') return p.isIdle ? 'Away' : 'In menus';
  return v.loop || undefined;
}

const QUEUE_NAMES: Record<string, string> = { competitive: 'Competitive', unrated: 'Unrated', swiftplay: 'Swiftplay', spikerush: 'Spike Rush', deathmatch: 'Deathmatch', ggteam: 'Escalation', hurm: 'Team Deathmatch', premier: 'Premier', newmap: 'New map', onefa: 'Replication', snowball: 'Snowball', '': 'Custom' };

/** Pure: the fields SexyVal reads from a Valorant presence, from Riot's nested format (2025+) or the old flat one. */
export function presenceFields(p: any): { loop: string; queueId: string; partyState?: string; partySize?: number; ally?: number; enemy?: number; level?: number; tier?: number } {
  const m = p?.matchPresenceData ?? {};
  const pa = p?.partyPresenceData ?? {};
  const pl = p?.playerPresenceData ?? {};
  const num = (...xs: unknown[]) => xs.map(Number).find((x) => Number.isFinite(x) && x !== 0);
  return {
    loop: String(m.sessionLoopState ?? pa.partyOwnerSessionLoopState ?? p?.sessionLoopState ?? ''),
    queueId: String(m.queueId ?? p?.queueId ?? ''),
    partyState: pa.partyState ?? p?.partyState,
    partySize: num(pa.partySize, p?.partySize),
    ally: Number(pa.partyOwnerMatchScoreAllyTeam ?? p?.partyOwnerMatchScoreAllyTeam) || 0,
    enemy: Number(pa.partyOwnerMatchScoreEnemyTeam ?? p?.partyOwnerMatchScoreEnemyTeam) || 0,
    level: num(pl.accountLevel, p?.accountLevel),
    tier: num(pl.competitiveTier, p?.competitiveTier),
  };
}

/**
 * Pure: one friend's status from all their chat presences. A friend can have several at once
 * (Valorant, Riot Client, League); the Valorant one wins. Anything that isn't Valorant only means
 * "online": the chat service reports Riot Client users under riot_client or even league_of_legends
 * when they aren't playing anything, so SexyVal never says "Playing …" for those.
 */
/** A chat presence from the Riot Mobile app (state "mobile", a mobile product, or an iOS/Android platform). */
export function isMobilePresence(x: any): boolean {
  if (!x) return false;
  return x.state === 'mobile' || /mobile/i.test(String(x.product ?? '')) || /^(ios|android|mobile)/i.test(String(x.platform ?? '')) || /mobile/i.test(String(x.resource ?? ''));
}

export function friendPresence(list: any[]): { online: boolean; state?: string; product?: string; status?: string; platform: FriendView['platform']; valorant: any | null } {
  const live = list.filter((x) => x && x.state !== 'offline');
  if (!live.length) return { online: false, platform: 'offline', valorant: null };
  const val = live.find((x) => x.product === 'valorant' && !isMobilePresence(x));
  // Desktop beats mobile: someone with the Riot Client open and the app on their phone is on PC.
  const pick = val ?? live.find((x) => !isMobilePresence(x)) ?? live[0];
  const mobile = !val && isMobilePresence(pick);
  const dec = val ? decodePresence(val.private) : null;
  const status = dec ? presenceStatus(dec) : val ? 'Online' : mobile ? 'On Riot Mobile' : pick.state === 'away' ? 'Away' : 'Online';
  return { online: true, state: pick.state, product: pick.product, status: status ?? 'Online', platform: val ? 'valorant' : mobile ? 'mobile' : 'client', valorant: dec };
}

/** Pure: which watched friends changed in a way worth a notification. */
export function watchEvents(prev: Map<string, string | undefined>, now: { puuid: string; name: string; online: boolean; status?: string }[], watched: Set<string>): string[] {
  const out: string[] = [];
  for (const f of now) {
    if (!watched.has(f.puuid)) continue;
    const before = prev.get(f.puuid);
    const st = f.online ? (f.status ?? 'Online') : undefined;
    if (!prev.has(f.puuid)) continue; // first sighting this session: no alert
    if (!before && st) out.push(`${f.name} is online${st !== 'Online' ? ` (${st})` : ''}`);
    else if (before?.startsWith('In game') && st && !st.startsWith('In game')) out.push(`${f.name} finished a match${before.slice(7) ? ` (${before.slice(8)})` : ''}`);
  }
  return out;
}

export class HubService {
  private watched: Set<string> | null = null;
  private lastSeen = new Map<string, string | undefined>();

  private get watchFile() {
    return files.join(files.dirname(this.lineupFile), 'friend-watch.json');
  }

  async watchList(): Promise<string[]> {
    this.watched ??= new Set(await readJson<string[]>(this.watchFile, []));
    return [...this.watched];
  }

  async setWatch(puuid: string, on: boolean): Promise<string[]> {
    await this.watchList();
    if (on) this.watched!.add(puuid);
    else this.watched!.delete(puuid);
    await writeJson(this.watchFile, [...this.watched!]);
    return [...this.watched!];
  }

  /** Background check (Riot Client's local chat API only): messages for watched friends that came online / left a match. */
  async pollWatched(): Promise<string[]> {
    const list = await this.watchList();
    if (!list.length || !this.api.session.localAvailable) return [];
    const { friends } = await this.friends();
    const msgs = watchEvents(this.lastSeen, friends, new Set(list));
    for (const f of friends) this.lastSeen.set(f.puuid, f.online ? (f.status ?? 'Online') : undefined);
    return msgs;
  }

  constructor(
    private readonly api: RiotApi,
    private readonly assets: AssetService,
    private readonly catalog: CatalogService,
    private readonly lineupFile: string,
    private readonly lineupDir: string,
    /** Phone: Riot's chat service stands in for the Riot Client's local chat API. */
    private readonly chat?: RiotChat,
  ) {}

  // ---- friends (local Riot Client chat API; needs the Riot Client) ----
  /** `force`: past the phone's 20 s copy (pull to refresh). */
  async friends(force = false): Promise<{ friends: FriendView[]; requests: FriendRequestView[] }> {
    const [f, p, r] = this.chat
      ? await this.chat.snapshot(force).then((s) => [{ json: { friends: s.friends } }, { json: { presences: s.presences } }, { json: { requests: s.requests } }] as const)
      : await Promise.all([
          this.api.local('GET', '/chat/v4/friends', undefined, 'friends'),
          this.api.local('GET', '/chat/v4/presences', undefined, 'presences'),
          this.api.local('GET', '/chat/v4/friendrequests', undefined, 'friendRequests'),
        ]);
    // An empty list is a real answer. Something that isn't a list is not: it must not read as "no friends".
    if (!Array.isArray(f.json?.friends)) throw new Error('The friends list didn’t load. Try again in a moment.');
    const presences = new Map<string, any[]>();
    for (const x of Array.isArray(p.json?.presences) ? p.json.presences : []) if (x?.puuid) presences.set(x.puuid, [...(presences.get(x.puuid) ?? []), x]);
    const friends: FriendView[] = f.json.friends.filter((x: any) => x?.puuid).map((x: any) => {
      const pr = friendPresence(presences.get(x.puuid) ?? []);
      const dec = pr.valorant;
      return {
        puuid: x.puuid,
        name: x.game_name ?? '',
        tag: x.game_tag ?? '',
        online: pr.online,
        state: pr.state,
        product: pr.product,
        status: pr.status,
        platform: pr.platform,
        partySize: dec ? presenceFields(dec).partySize : undefined,
        level: dec ? presenceFields(dec).level : undefined,
        rank: dec && presenceFields(dec).tier ? this.assets.rank(presenceFields(dec).tier) : undefined,
        note: x.note || undefined,
        lastOnline: Number(x.last_online_ts) || undefined,
      };
    });
    friends.sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
    const requests: FriendRequestView[] = (Array.isArray(r.json?.requests) ? r.json.requests : []).map((x: any) => ({
      puuid: x.puuid,
      name: x.game_name ?? '',
      tag: x.game_tag ?? '',
      direction: x.subscription === 'pending_in' ? 'in' : 'out',
    }));
    return { friends, requests };
  }

  async sendFriendRequest(nameTag: string) {
    const m = /^(.+)#([^#]+)$/.exec(nameTag.trim());
    if (!m) throw new Error('Use Name#Tag');
    await this.api.local('POST', '/chat/v4/friendrequests', { game_name: m[1], game_tag: m[2] }, 'sendFriendRequest');
    return this.friends();
  }

  /** Documented: removes an outgoing friend request. */
  async cancelFriendRequest(puuid: string) {
    await this.api.local('DELETE', '/chat/v4/friendrequests', { puuid }, 'removeFriendRequest');
    return this.friends();
  }

  // ---- leaderboard ----
  async leaderboard(seasonId?: string, startIndex = 0, query?: string): Promise<LeaderboardView> {
    const now = Date.now();
    const acts = this.catalog.browse.seasons.filter((s: any) => s.type === 'Act');
    const season = seasonId ? acts.find((s: any) => s.id === seasonId) : acts.find((s: any) => Date.parse(s.start) <= now && now < Date.parse(s.end));
    if (!season) return { status: 'error', error: 'No act found in the catalog', players: [] };
    try {
      const r = await this.api.leaderboard(season.id, query ? 0 : startIndex, 50, query || undefined);
      const cards = this.catalog.catalog.cards;
      return {
        status: 'ready',
        seasonId: season.id,
        seasonName: season.title ?? season.name,
        region: this.api.session.region ?? undefined,
        total: Number(r.json?.totalPlayers) || undefined,
        players: (Array.isArray(r.json?.Players) ? r.json.Players : []).map((p: any) => ({
          rank: Number(p.leaderboardRank) || 0,
          name: p.IsAnonymized ? 'Secret Agent' : (p.gameName ?? ''),
          tag: p.IsAnonymized ? '' : (p.tagLine ?? ''),
          rr: Number(p.rankedRating) || 0,
          wins: Number(p.numberOfWins) || 0,
          tier: Number(p.competitiveTier) || 0,
          rankInfo: this.assets.rank(p.competitiveTier),
          anonymized: p.IsAnonymized === true,
          cardIcon: assetUrl(cards.find((c) => c.id === String(p.PlayerCardID ?? '').toLowerCase())?.icon),
        })),
      };
    } catch (e) {
      return { status: 'error', error: (e as Error).message, seasonId: season.id, seasonName: season.title ?? season.name, players: [] };
    }
  }

  acts() {
    return this.catalog.browse.seasons
      .filter((s: any) => s.type === 'Act' && Date.parse(s.start) <= Date.now())
      .sort((a: any, b: any) => Date.parse(b.start) - Date.parse(a.start))
      .map((s: any) => ({ id: s.id, name: s.title ?? s.name }));
  }

  // ---- lineups (local library; Riot provides none) ----
  lineups(): Promise<Lineup[]> {
    return readJson<Lineup[]>(this.lineupFile, []);
  }

  async saveLineup(l: Partial<Lineup> & { title: string }): Promise<Lineup[]> {
    const list = await this.lineups();
    const entry: Lineup = {
      id: l.id ?? randomUUID(),
      agentId: l.agentId,
      mapId: l.mapId,
      site: l.site,
      title: String(l.title).slice(0, 120),
      notes: l.notes?.slice(0, 4000),
      links: (l.links ?? []).filter((x) => /^https?:\/\//i.test(x)).slice(0, 20),
      images: (l.images ?? []).filter((x) => x.startsWith('svlocal://')).slice(0, 20),
      createdAt: l.createdAt ?? Date.now(),
    };
    const idx = list.findIndex((x) => x.id === entry.id);
    if (idx >= 0) list[idx] = entry;
    else list.unshift(entry);
    await writeJson(this.lineupFile, list);
    return list;
  }

  async deleteLineup(id: string): Promise<Lineup[]> {
    const list = await this.lineups();
    const gone = list.find((x) => x.id === id);
    for (const img of gone?.images ?? []) await files.remove(files.join(this.lineupDir, files.basename(img))).catch(() => undefined);
    const next = list.filter((x) => x.id !== id);
    await writeJson(this.lineupFile, next);
    return next;
  }

  /**
   * Saves a user-picked image (desktop: a file dialog; Android: the photo picker) into the lineup folder; returns
   * its svlocal:// URL. `fileName` only supplies the type.
   */
  async importImage(fileName: string, data: Uint8Array): Promise<string> {
    const ext = (/\.[a-z0-9]+$/i.exec(fileName)?.[0] ?? '').toLowerCase();
    if (!['.png', '.jpg', '.jpeg', '.gif', '.webp'].includes(ext)) throw new Error('Unsupported image type');
    if (data.byteLength > 15 * 1024 * 1024) throw new Error('Image too large (15 MB max)');
    await files.mkdir(this.lineupDir);
    const name = `${randomUUID()}${ext}`;
    await files.writeBytes(files.join(this.lineupDir, name), data);
    return `svlocal://img/${name}`;
  }
}
