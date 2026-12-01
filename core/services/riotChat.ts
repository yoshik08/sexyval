// Riot chat (XMPP) for a phone, where there is no Riot Client and so no local /chat/v4 API. Signs in to Riot's
// chat service with the account's own tokens (PAS token + RSO access token), reads the roster and everyone's
// presence once, and returns them in the local API's shape so HubService works unchanged.
// The socket comes from the shell (Android: the SvSocket plugin); the parsing below is pure and tested.
import { httpRequest, fromBase64, fromUtf8, log } from '../io';

export interface ChatSocket {
  write(text: string): Promise<void>;
  onData(cb: (text: string) => void): void;
  onClose(cb: () => void): void;
  close(): void;
}
export type ChatConnect = (host: string, port: number) => Promise<ChatSocket>;

/** Local-API shapes (/chat/v4/friends, /presences, /friendrequests). */
export interface ChatSnapshot {
  friends: { puuid: string; game_name: string; game_tag: string; note?: string; last_online_ts?: number }[];
  presences: { puuid: string; state: string; product?: string; private?: string; platform?: string }[];
  requests: { puuid: string; game_name: string; game_tag: string; subscription: 'pending_in' | 'pending_out' }[];
}

// Fallback when clientconfig can't be read (from Riot's chat.affinities / chat.affinity_domains).
const HOSTS: Record<string, [string, string]> = {
  asia: ['jp1', 'jp1'], jp1: ['jp1', 'jp1'], kr1: ['kr1', 'kr1'], as2: ['as2', 'as2'],
  na1: ['na2', 'na1'], us2: ['us2', 'us2'], la1: ['la1', 'la1'], la2: ['la2', 'la2'], br1: ['br', 'br1'], 'us-br1': ['br', 'br1'], 'us-la2': ['la2', 'la2'],
  eu1: ['euw1', 'eu1'], eu2: ['eun1', 'eu2'], eu3: ['eu3', 'eu3'], ru1: ['ru1', 'ru1'], tr1: ['tr1', 'tr1'],
  oc1: ['oc1', 'oc1'], sea1: ['sa1', 'sa1'], sea2: ['sa2', 'sa2'], sea3: ['sa3', 'sa3'], sea4: ['sa4', 'sa4'],
};

const attr = (tag: string, name: string): string | undefined => {
  const m = new RegExp(`\\s${name}=(['"])(.*?)\\1`).exec(tag);
  return m ? unescapeXml(m[2]) : undefined;
};
const inner = (xml: string, tag: string): string | undefined => {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(xml);
  return m ? m[1] : undefined;
};
export function unescapeXml(s: string): string {
  return s.replace(/&(lt|gt|quot|apos|amp);/g, (_, e) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[e as 'lt']);
}
export function escapeXml(s: string): string {
  return s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!);
}
const puuidOf = (jid?: string) => (jid ?? '').split('@')[0];
const riotTime = (s?: string) => {
  if (!s) return undefined;
  const t = Date.parse(s.replace(' ', 'T') + 'Z');
  return Number.isFinite(t) ? t : undefined;
};

/** Pure: roster items → friends and pending requests. */
export function parseRoster(xml: string): Pick<ChatSnapshot, 'friends' | 'requests'> {
  const friends: ChatSnapshot['friends'] = [];
  const requests: ChatSnapshot['requests'] = [];
  for (const m of xml.matchAll(/<item\s[^>]*?(?:\/>|>[\s\S]*?<\/item>)/g)) {
    const item = m[0];
    const open = /^<item[^>]*>/.exec(item)?.[0] ?? item;
    const puuid = attr(open, 'puuid') ?? puuidOf(attr(open, 'jid'));
    if (!puuid) continue;
    const idTag = /<id\s[^>]*\/?>/.exec(item)?.[0] ?? '';
    const name = attr(idTag, 'name') ?? '';
    const tag = attr(idTag, 'tagline') ?? '';
    const sub = attr(open, 'subscription');
    const ask = attr(open, 'ask');
    if (sub === 'pending_in' || sub === 'pending_out') requests.push({ puuid, game_name: name, game_tag: tag, subscription: sub });
    else if (sub === 'none' && ask === 'subscribe') requests.push({ puuid, game_name: name, game_tag: tag, subscription: 'pending_out' });
    else if (sub === 'both' || sub === 'to' || sub === 'from') {
      const note = inner(item, 'note');
      friends.push({ puuid, game_name: name, game_tag: tag, note: note ? unescapeXml(note) : undefined, last_online_ts: riotTime(inner(item, 'last_online')) });
    }
  }
  return { friends, requests };
}

/**
 * Pure: presence stanzas → one entry per connected client (a friend on PC and phone has two). "platform absent"
 * with show "mobile" is Riot Mobile's last-seen marker, not someone online, so it reads as offline.
 */
export function parsePresences(xml: string, me?: string): ChatSnapshot['presences'] {
  const out: ChatSnapshot['presences'] = [];
  for (const m of xml.matchAll(/<presence\s[^>]*?(?:\/>|>[\s\S]*?<\/presence>)/g)) {
    const p = m[0];
    const open = /^<presence[^>]*>/.exec(p)?.[0] ?? p;
    const puuid = puuidOf(attr(open, 'from'));
    if (!puuid || puuid === me) continue;
    const type = attr(open, 'type');
    const platform = inner(p, 'platform');
    const show = inner(p, 'show') ?? (type === 'unavailable' ? 'offline' : 'chat');
    if (type === 'unavailable' || platform === 'absent') {
      out.push({ puuid, state: 'offline' });
      continue;
    }
    const games = inner(p, 'games') ?? '';
    const val = inner(games, 'valorant');
    const product = val != null ? 'valorant' : /<league_of_legends>/.test(games) ? 'league_of_legends' : /<riot_client>/.test(games) ? 'riot_client' : show === 'mobile' ? 'riot_mobile' : 'keystone';
    const priv = val != null ? inner(val, 'p') : undefined;
    out.push({ puuid, state: show === 'mobile' ? 'mobile' : show, product, private: priv || undefined, platform });
  }
  return out;
}

/** Decoded `private` of a Valorant presence, for checks in tests. */
export function decodePriv(b64?: string): any {
  try {
    return b64 ? JSON.parse(fromUtf8(fromBase64(b64))) : null;
  } catch {
    return null;
  }
}

export class RiotChat {
  private cache: { at: number; puuid: string; snap: ChatSnapshot } | null = null;
  private inflight: Promise<ChatSnapshot> | null = null;
  private config: { at: number; hosts: Record<string, string>; domains: Record<string, string>; port: number } | null = null;

  constructor(
    private readonly connect: ChatConnect,
    private readonly tokens: () => { accessToken: string; entitlement: string; subject: string } | null,
  ) {}

  /** Friends, presences and requests; one sign-in per call, cached for 20 s. */
  snapshot(force = false): Promise<ChatSnapshot> {
    const t = this.tokens();
    if (!t) return Promise.reject(new Error('Not signed in'));
    if (!force && this.cache && this.cache.puuid === t.subject && Date.now() - this.cache.at < 20_000) return Promise.resolve(this.cache.snap);
    if (!this.inflight) {
      this.inflight = this.load(t)
        .then((snap) => {
          this.cache = { at: Date.now(), puuid: t.subject, snap };
          return snap;
        })
        .finally(() => (this.inflight = null));
    }
    return this.inflight;
  }

  private async hostFor(t: { accessToken: string; entitlement: string }, affinity: string): Promise<{ host: string; domain: string; port: number }> {
    if (!this.config || Date.now() - this.config.at > 6 * 3600_000) {
      try {
        const r = await httpRequest('https://clientconfig.rpg.riotgames.com/api/v1/config/player?app=Riot%20Client', {
          headers: { Authorization: `Bearer ${t.accessToken}`, 'X-Riot-Entitlements-JWT': t.entitlement },
          timeoutMs: 8000,
        });
        const j = r.json ?? {};
        if (r.status === 200 && j['chat.affinities']) this.config = { at: Date.now(), hosts: j['chat.affinities'], domains: j['chat.affinity_domains'] ?? {}, port: Number(j['chat.port']) || 5223 };
      } catch (e) {
        log.debug('chat clientconfig failed', (e as Error).message);
      }
    }
    const host = this.config?.hosts[affinity] ?? (HOSTS[affinity] ? `${HOSTS[affinity][0]}.chat.si.riotgames.com` : `${affinity}.chat.si.riotgames.com`);
    const domain = this.config?.domains[affinity] ?? HOSTS[affinity]?.[1] ?? affinity;
    return { host, domain, port: this.config?.port ?? 5223 };
  }

  private async load(t: { accessToken: string; entitlement: string; subject: string }): Promise<ChatSnapshot> {
    const pasRes = await httpRequest('https://riot-geo.pas.si.riotgames.com/pas/v1/service/chat', { headers: { Authorization: `Bearer ${t.accessToken}` }, timeoutMs: 8000 });
    const pas = typeof pasRes.text === 'string' ? pasRes.text.trim() : '';
    if (pasRes.status !== 200 || pas.split('.').length !== 3) throw new Error(`Riot chat sign-in failed (${pasRes.status})`);
    const payload = JSON.parse(fromUtf8(fromBase64(pas.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))));
    const { host, domain, port } = await this.hostFor(t, String(payload.affinity ?? 'asia'));

    const sock = await this.connect(host, port);
    let buf = '';
    let closed = false;
    sock.onData((d) => (buf += d));
    sock.onClose(() => (closed = true));
    const until = (re: RegExp, ms = 10_000) =>
      new Promise<string>((res, rej) => {
        const t0 = Date.now();
        const iv = setInterval(() => {
          const m = re.exec(buf);
          if (m) {
            clearInterval(iv);
            res(m[0]);
          } else if (closed || Date.now() - t0 > ms) {
            clearInterval(iv);
            rej(new Error(closed ? 'Riot chat closed the connection' : 'Riot chat timed out'));
          }
        }, 40);
      });
    const send = async (x: string, wait: RegExp) => {
      buf = '';
      await sock.write(x);
      return until(wait);
    };
    try {
      const open = `<?xml version="1.0"?><stream:stream to="${domain}.pvp.net" version="1.0" xmlns:stream="http://etherx.jabber.org/streams">`;
      await send(open, /<\/stream:features>/);
      const auth = await send(
        `<auth mechanism="X-Riot-RSO-PAS" xmlns="urn:ietf:params:xml:ns:xmpp-sasl"><rso_token>${t.accessToken}</rso_token><pas_token>${pas}</pas_token></auth>`,
        /<success[\s\S]*?(?:\/>|<\/success>)|<failure[\s\S]*?<\/failure>/,
      );
      if (auth.startsWith('<failure')) throw new Error('Riot chat refused the sign-in');
      await send(open, /<\/stream:features>/);
      await send(`<iq id="sv_bind" type="set"><bind xmlns="urn:ietf:params:xml:ns:xmpp-bind"><puuid-mode enabled="true"/><resource>RC-SexyVal</resource></bind></iq>`, /id=['"]sv_bind['"][\s\S]*?<\/iq>/);
      await send(`<iq id="sv_ent" type="set"><entitlements xmlns="urn:riotgames:entitlements"><token xmlns="">${t.entitlement}</token></entitlements></iq>`, /id=['"]sv_ent['"][\s\S]*?(?:\/>|<\/iq>)/);
      await send(`<iq id="sv_sess" type="set"><session xmlns="urn:ietf:params:xml:ns:xmpp-session"><platform>riot</platform></session></iq>`, /id=['"]sv_sess['"][\s\S]*?<\/iq>/);
      const roster = await send(`<iq type="get" id="sv_roster"><query xmlns="jabber:iq:riotgames:roster" last_state="true" /></iq>`, /id=['"]sv_roster['"][\s\S]*?<\/iq>/);
      // Everyone's presence arrives right after ours. Riot Mobile's own "mobile" show keeps us off PC lists.
      buf = '';
      await sock.write(`<presence><show>mobile</show><platform>android</platform></presence>`);
      await new Promise((r) => setTimeout(r, 2500));
      const presences = parsePresences(buf, t.subject);
      return { ...parseRoster(roster), presences };
    } finally {
      try {
        await sock.write('</stream:stream>');
      } catch {
        /* already closed */
      }
      sock.close();
    }
  }
}
