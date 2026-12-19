// The home-screen Store widget's feed (mobile/live/widget.ts): what it hands the native widget, when, and that its
// background refresh gets no secret (CLAUDE.md rule 4: tokens in memory only).
import { describe, expect, it, vi } from 'vitest';
import { staticRiotHeaders, WidgetFeed, widgetStore, type WidgetSources } from '../mobile/live/widget';
import type { SvWidgetPlugin } from '../mobile/plugins/svWidget';
import type { ShopView } from '../shared/types';
import { riotHeaders } from '../core/riot/headers';
import { BROWSER_HEADERS } from '../core/auth/signIn';

const PUUID = 'aaaaaaaa-1111-2222-3333-444444444444';
const view = (o: Partial<ShopView> = {}): ShopView => ({
  status: 'done',
  wallet: null,
  puuid: PUUID,
  dailyEndsAt: 1_800_000_000_000,
  fetchedAt: 1_799_990_000_000,
  daily: [
    { offerId: 'OFFER-1', levelId: 'LEVEL-1', skinId: 'skin-1', name: 'Reaver Vandal', icon: '/_sv/img/aaa', iconAlts: ['/_sv/img/bbb'], tier: { name: 'Premium', color: '#d1548d' }, cost: 1775 },
    { offerId: 'offer-2', name: 'New skin', pending: true, cost: 1275 },
    { offerId: 'offer-3', levelId: 'level-3', name: 'Oni Phantom', icon: '/_sv/img/ccc', cost: 1775 },
    { offerId: 'offer-4', levelId: 'level-4', name: 'Ion Sheriff', cost: 1775 },
    { offerId: 'offer-5', levelId: 'level-5', name: 'Fifth?', cost: 1 },
  ],
  ...o,
});

function plugin() {
  const calls: { method: string; json?: any }[] = [];
  const p: SvWidgetPlugin = {
    setStore: async (o) => void calls.push({ method: 'setStore', json: JSON.parse(o.json) }),
    setSkins: async (o) => void calls.push({ method: 'setSkins', json: JSON.parse(o.json) }),
    configure: async (o) => void calls.push({ method: 'configure', json: JSON.parse(o.json) }),
    clear: async () => void calls.push({ method: 'clear' }),
    takeCaptures: async () => ({ json: '[]' }),
  };
  return { p, calls };
}

const quiet = { info() {}, warn() {}, error() {}, debug() {} };

function sources(o: Partial<WidgetSources> = {}): WidgetSources {
  return {
    active: () => ({ id: 'abc123def456', puuid: PUUID, region: 'eu', label: 'Vibe#0001' }),
    riotHeaders: () => riotHeaders({ accessToken: 'SECRET-ACCESS', entitlement: 'SECRET-ENT' }, 'release-13.11-shipping-7-1234'),
    pd: (r) => `https://pd.${r}.a.pvp.net`,
    authorize: 'https://auth.riotgames.com/authorize?client_id=play-valorant-web-prod',
    entitlements: 'https://entitlements.auth.riotgames.com/api/token/v1',
    authorizeHeaders: BROWSER_HEADERS,
    wishlist: async () => ['skin-1'],
    notifications: () => true,
    backgroundStore: () => true,
    glz: () => 'https://glz-eu-1.eu.a.pvp.net',
    liveWatch: () => false,
    mapNames: () => ({ '/Game/Maps/Pitt/Pitt': 'Pearl' }),
    skinIndex: () => [{ skinId: 'skin-1', name: 'Reaver Vandal', color: '#d1548d', images: ['https://media.valorant-api.com/x.png'], levels: ['level-1', 'level-1b'] }],
    ...o,
  };
}

describe('widgetStore', () => {
  it('takes the first four daily offers with names, tier colours and every picture', () => {
    const s = widgetStore(view(), 'Vibe#0001')!;
    expect(s.items).toHaveLength(4);
    expect(s.items[0]).toEqual({ levelId: 'level-1', skinId: 'skin-1', name: 'Reaver Vandal', color: '#d1548d', cost: 1775, images: ['/_sv/img/aaa', '/_sv/img/bbb'] });
    expect(s.items[1]).toEqual({ levelId: 'offer-2', name: 'New skin', cost: 1275, images: [] });
    expect(s).toMatchObject({ puuid: PUUID, label: 'Vibe#0001', endsAt: 1_800_000_000_000, fetchedAt: 1_799_990_000_000 });
  });

  it('has nothing to show without an account or offers', () => {
    expect(widgetStore(view({ puuid: undefined }), 'x')).toBeNull();
    expect(widgetStore(view({ daily: [] }), 'x')).toBeNull();
    expect(widgetStore(null, 'x')).toBeNull();
  });
});

describe('WidgetFeed', () => {
  it('hands the new account its store again after its settings, so a switch never leaves the widget empty (AND-013)', async () => {
    const B = 'bbbbbbbb-1111-2222-3333-444444444444';
    let active = { id: 'acct-a', puuid: PUUID, region: 'eu', label: 'Vibe#0001' };
    const { p, calls } = plugin();
    const f = new WidgetFeed(p, sources({ active: () => active }), quiet);
    f.shop(view());
    await f.flush();
    // Switch to B: its store arrives first (the app's cache), its settings after the debounce.
    active = { id: 'acct-b', puuid: B, region: 'eu', label: 'Vibe#ALT' };
    f.shop(view({ puuid: B }));
    await f.flush();
    const order = calls.map((c) => `${c.method}:${c.json?.puuid ?? ''}`);
    expect(order.slice(-3)).toEqual([`setStore:${B}`, `configure:${B}`, `setStore:${B}`]);
    // Nothing for A is sent once B is active.
    const firstB = calls.findIndex((c) => c.json?.puuid === B);
    expect(calls.slice(firstB).filter((c) => c.json?.puuid && c.json.puuid !== B)).toEqual([]);
  });

  it("sends the active account's store once, and nobody else's", () => {
    const { p, calls } = plugin();
    const f = new WidgetFeed(p, sources(), quiet);
    f.shop(view());
    f.shop(view());
    f.shop(view({ puuid: 'someone-else' }));
    expect(calls.map((c) => c.method)).toEqual(['setStore']);
    f.shop(view({ dailyEndsAt: 1_800_086_400_000 }));
    expect(calls.map((c) => c.method)).toEqual(['setStore', 'setStore']);
  });

  it('gives the background refresh its settings without any token', async () => {
    const { p, calls } = plugin();
    const f = new WidgetFeed(p, sources(), quiet);
    await f.flush();
    const cfg = calls.find((c) => c.method === 'configure')!.json;
    expect(cfg).toEqual({
      accountId: 'abc123def456',
      puuid: PUUID,
      label: 'Vibe#0001',
      pd: 'https://pd.eu.a.pvp.net',
      authorize: 'https://auth.riotgames.com/authorize?client_id=play-valorant-web-prod',
      entitlements: 'https://entitlements.auth.riotgames.com/api/token/v1',
      authorizeHeaders: BROWSER_HEADERS,
      riotHeaders: staticRiotHeaders(riotHeaders({ accessToken: 'x', entitlement: 'y' }, 'release-13.11-shipping-7-1234')),
      wishlist: ['skin-1'],
      notifications: true,
      history: true,
      glz: 'https://glz-eu-1.eu.a.pvp.net',
      liveWatch: false,
      maps: { '/Game/Maps/Pitt/Pitt': 'Pearl' },
    });
    expect(JSON.stringify(calls)).not.toMatch(/SECRET|Authorization|Entitlements-JWT/);
    expect(Object.keys(cfg.riotHeaders).sort()).toEqual(['User-Agent', 'X-Riot-ClientPlatform', 'X-Riot-ClientVersion']);
    expect(calls.find((c) => c.method === 'setSkins')!.json.skins[0].levels).toEqual(['level-1', 'level-1b']);
  });

  it('sends settings only when they change, and the skin index only when the catalog may have', async () => {
    const { p, calls } = plugin();
    let notifications = true;
    const skinIndex = vi.fn(sources().skinIndex);
    const f = new WidgetFeed(p, sources({ notifications: () => notifications, skinIndex }), quiet);
    await f.flush();
    await f.flush();
    expect(calls.map((c) => c.method)).toEqual(['setSkins', 'configure']);
    expect(skinIndex).toHaveBeenCalledTimes(1);
    notifications = false;
    await f.flush();
    expect(calls.map((c) => c.method)).toEqual(['setSkins', 'configure', 'configure']);
    f.skinsChanged();
    await f.flush();
    expect(skinIndex).toHaveBeenCalledTimes(2);
    expect(calls).toHaveLength(3); // same index: not sent again
  });

  it('waits for the client version, and clears the widget when the last account goes', async () => {
    const { p, calls } = plugin();
    let account: ReturnType<WidgetSources['active']> = sources().active();
    const f = new WidgetFeed(p, sources({ riotHeaders: () => null, active: () => account }), quiet);
    await f.flush();
    expect(calls.map((c) => c.method)).toEqual(['setSkins']);
    account = null;
    await f.flush();
    await f.flush();
    expect(calls.map((c) => c.method)).toEqual(['setSkins', 'clear']);
  });
});
