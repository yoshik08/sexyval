// Riot gives some skins a grey "X" placeholder as their own displayIcon (Luxe Knife, Prime Guardian, Sovereign
// Guardian, Sovereign Marshal on 30 Nov 2026). The store tile, the web store snapshot (yoshik.xyz/val and the
// Android/iPhone widgets read its `icon`) and the catalog must all show the real gun instead.
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { catalogSkinArt, firstWorking, mayBePlaceholderArt, PLACEHOLDER_ART, skinArt, skinArtCandidates } from '../shared/skinArt';

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir(), getVersion: () => '0.0.0' } }));

// valorant-api.com as it answered on 30 Nov 2026, trimmed to the fields SexyVal reads.
const LUXE_KNIFE = {
  uuid: '4af88517-4949-9caa-9dda-1980f07202a4',
  displayName: 'Luxe Knife',
  themeUuid: 'f22881cc-4a4a-9bc3-d5e9-ad816b42c2d7',
  contentTierUuid: 'e046854e-406c-37f4-6607-19a9ba8426fc',
  // A 512x512 grey X, not the knife.
  displayIcon: 'https://media.valorant-api.com/weaponskins/4af88517-4949-9caa-9dda-1980f07202a4/displayicon.png',
  wallpaper: null,
  chromas: [
    {
      uuid: '6226d393-49d1-4a15-cb52-c8bce5fc135a',
      displayName: 'Standard',
      // The same grey X.
      displayIcon: 'https://media.valorant-api.com/weaponskinchromas/6226d393-49d1-4a15-cb52-c8bce5fc135a/displayicon.png',
      fullRender: 'https://media.valorant-api.com/weaponskinchromas/6226d393-49d1-4a15-cb52-c8bce5fc135a/fullrender.png',
      swatch: null,
      streamedVideo: null,
    },
  ],
  levels: [
    {
      uuid: 'e57317ac-4a93-50a9-30e9-93a098513fa9',
      displayName: 'Luxe Knife',
      levelItem: null,
      // The knife (512x192).
      displayIcon: 'https://media.valorant-api.com/weaponskinlevels/e57317ac-4a93-50a9-30e9-93a098513fa9/displayicon.png',
      streamedVideo: null,
    },
  ],
};
const STANDARD_MELEE = {
  uuid: '12cc9ed2-4430-d2fe-3064-f7a19b1ba7c7',
  displayName: 'Melee',
  contentTierUuid: null,
  displayIcon: 'https://media.valorant-api.com/weaponskins/12cc9ed2-4430-d2fe-3064-f7a19b1ba7c7/displayicon.png',
  chromas: [{ uuid: 'cac83e5c-47a1-3519-5420-1db1fdbc4892', displayName: 'Melee', fullRender: 'https://media.valorant-api.com/weaponskinchromas/cac83e5c-47a1-3519-5420-1db1fdbc4892/fullrender.png' }],
  levels: [{ uuid: '854938f3-4532-b300-d9a2-379d987d7469', displayName: 'Melee', displayIcon: null }],
};
const MELEE = {
  uuid: '2f59173c-4bed-b6c3-2191-dea9b58be9c7',
  displayName: 'Melee',
  category: 'EEquippableCategory::Melee',
  defaultSkinUuid: STANDARD_MELEE.uuid,
  displayIcon: 'https://media.valorant-api.com/weapons/2f59173c-4bed-b6c3-2191-dea9b58be9c7/displayicon.png',
  skins: [STANDARD_MELEE, LUXE_KNIFE],
};
const EXCLUSIVE = {
  uuid: 'e046854e-406c-37f4-6607-19a9ba8426fc',
  devName: 'Exclusive',
  displayName: 'Exclusive Edition',
  rank: 3,
  highlightColor: 'f5955b33',
  displayIcon: 'https://media.valorant-api.com/contenttiers/e046854e-406c-37f4-6607-19a9ba8426fc/displayicon.png',
};

const X = LUXE_KNIFE.displayIcon;
const KNIFE = LUXE_KNIFE.levels[0].displayIcon;
const LEVEL = LUXE_KNIFE.levels[0].uuid;

// Every valorant-api.com call goes through httpRequest: answer from the fixtures above.
vi.mock('../main/riot/http', () => ({
  httpRequest: async (url: string) => {
    const p = new URL(url).pathname;
    const data = p === '/v1/weapons/skins' ? [STANDARD_MELEE, LUXE_KNIFE] : p === '/v1/weapons' ? [MELEE] : p === '/v1/contenttiers' ? [EXCLUSIVE] : p === '/v1/version' ? { version: 'test-1' } : [];
    return { status: 200, json: { data }, text: '', headers: new Headers(), url };
  },
}));

const { AssetService, assetUrl } = await import('../main/services/assets');
const { CatalogService } = await import('../main/services/catalog');
const { parseStorefront, VP } = await import('../main/services/shop');
const { toSnapshot } = await import('../main/services/valWebSync');

const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), 'skinart-'));

describe('skinArt', () => {
  it('shows the real knife, not the grey X Riot filed as the skin icon (Luxe Knife)', () => {
    expect(skinArt(LUXE_KNIFE)).toBe(KNIFE);
  });
  it('shows the base look, not the other render filed as the skin icon (Luxe Judge: red icon, blue base)', () => {
    const judge = {
      displayIcon: 'https://media.valorant-api.com/weaponskins/5237cfca-4d83-6190-a7f9-d2bdc117ea67/displayicon.png',
      levels: [{ displayIcon: 'https://media.valorant-api.com/weaponskinlevels/cfeb4b7a-4310-796c-db4e-fb9844823992/displayicon.png' }],
      chromas: [{ fullRender: 'https://media.valorant-api.com/weaponskinchromas/5fc0a963-47d1-9336-ddf1-0c99d7169ad8/fullrender.png' }],
    };
    expect(skinArt(judge)).toBe(judge.levels[0].displayIcon);
  });
  it('falls back to the base variant render, then the skin icon, then nothing', () => {
    expect(skinArt({ displayIcon: 'skin.png', levels: [{ displayIcon: null }], chromas: [{ fullRender: 'render.png' }] })).toBe('render.png');
    expect(skinArt({ displayIcon: 'skin.png', levels: [{ displayIcon: '' }], chromas: [{ fullRender: null }] })).toBe('skin.png');
    expect(skinArt({ displayIcon: 'skin.png', levels: null, chromas: null })).toBe('skin.png');
    expect(skinArt({ displayIcon: null, levels: [], chromas: [] })).toBeUndefined();
    expect(skinArt(null)).toBeUndefined();
  });
  it('lists every base-look picture in order, once each, so a refused one has a next', () => {
    expect(skinArtCandidates(LUXE_KNIFE)).toEqual([KNIFE, LUXE_KNIFE.chromas[0].fullRender, X]);
    expect(skinArtCandidates({ displayIcon: 'a.png', levels: [{ displayIcon: 'a.png' }], chromas: [{ fullRender: 'a.png' }] })).toEqual(['a.png']);
    expect(skinArtCandidates({ displayIcon: 'c.png', levels: [{ displayIcon: 'a.png' }, { displayIcon: 'l2.png' }], chromas: [{ fullRender: 'b.png' }, { fullRender: 'v1.png' }] })).toEqual(['a.png', 'b.png', 'c.png']);
    expect(skinArtCandidates({ displayIcon: 42 as unknown as string, levels: [{ displayIcon: {} as unknown as string }], chromas: [] })).toEqual([]);
    expect(skinArtCandidates(undefined)).toEqual([]);
  });
  it('a catalog skin: icon, then base level and base variant (an icon cached by 2.4.1 still has fallbacks)', () => {
    expect(catalogSkinArt({ icon: 'a', levels: [{ icon: 'a' }, { icon: 'l2' }], chromas: [{ render: 'd' }, { render: 'v1' }] })).toEqual(['a', 'd']);
    expect(catalogSkinArt({ icon: X, levels: [{ icon: KNIFE }], chromas: [{ render: 'r' }] })).toEqual([X, KNIFE, 'r']);
    expect(catalogSkinArt({ levels: [{}], chromas: [{ render: 'r' }] })).toEqual(['r']);
    expect(catalogSkinArt({ levels: [], chromas: [] })).toEqual([]);
    expect(catalogSkinArt(undefined)).toEqual([]);
  });
  it('firstWorking: the next source that is set and hasn’t failed', () => {
    expect(firstWorking(['a', 'b', 'c'], new Set())).toBe('a');
    expect(firstWorking(['a', 'b', 'c'], new Set(['a']))).toBe('b');
    expect(firstWorking([undefined, '', null, 'c'], new Set())).toBe('c');
    expect(firstWorking(['a', 'b'], new Set(['a', 'b']))).toBeUndefined();
    expect(firstWorking([], new Set())).toBeUndefined();
  });
  it('the placeholder table: exact sizes and SHA-256 fingerprints', () => {
    expect(PLACEHOLDER_ART.length).toBeGreaterThan(0);
    for (const p of PLACEHOLDER_ART) {
      expect(p.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(Number.isInteger(p.bytes) && p.bytes > 0).toBe(true);
      expect(mayBePlaceholderArt(p.bytes)).toBe(true);
    }
    expect(PLACEHOLDER_ART.find((p) => p.bytes === 14515)?.sha256).toBe('6e236924d463ed12aba89c6b5c3dec87f35aeb57aac8b9068fe96377d113de8f');
    expect(mayBePlaceholderArt(40810)).toBe(false); // the knife
  });
});

describe('Luxe Knife in the daily store', () => {
  it('reaches the store tile and the web store snapshot (page and widgets) as the knife', async () => {
    const assets = new AssetService(await tmp());
    await assets.load();
    const sf = {
      SkinsPanelLayout: {
        SingleItemOffers: [LEVEL],
        SingleItemStoreOffers: [{ OfferID: LEVEL, Cost: { [VP]: 1750 }, Rewards: [{ ItemTypeID: 'e7c63390-eda7-46e0-bb7a-a6abdacd2433', ItemID: LEVEL, Quantity: 1 }] }],
        SingleItemOffersRemainingDurationInSeconds: 3600,
      },
    };
    const parsed = parseStorefront(sf, assets);
    expect(parsed.daily[0]).toMatchObject({ name: 'Luxe Knife', cost: 1750, icon: assetUrl(KNIFE), iconAlts: [assetUrl(LUXE_KNIFE.chromas[0].fullRender), assetUrl(X)] });
    const snap = toSnapshot({ status: 'done', ...parsed, wallet: null, fetchedAt: Date.now() }, 'puuid-1')!;
    expect(snap.daily[0].icon).toBe(KNIFE);
    expect(JSON.stringify(snap)).not.toContain(X);
  });

  it('shows the knife in the catalog (Collection, search, store history), even over a catalog cached before the fix', async () => {
    const dir = await tmp();
    // Cached by 2.4.1 minutes ago, same game version: without the schema bump it would be kept for up to 3 days.
    const cached = { status: 'ready', schema: 3, version: 'test-1', fetchedAt: Date.now(), skins: [{ id: LUXE_KNIFE.uuid, name: 'Luxe Knife', weaponId: MELEE.uuid, icon: X, order: 0, firstSeen: 0, levels: [], chromas: [] }], weapons: [], tiers: [], themes: {}, buddies: [], sprays: [], cards: [], titles: [] };
    await fs.writeFile(path.join(dir, 'catalog.json'), JSON.stringify(cached));
    const catalog = new CatalogService(dir, () => undefined);
    await catalog.load();
    const skin = catalog.catalog.skins.find((s) => s.id === LUXE_KNIFE.uuid);
    expect(skin?.icon).toBe(KNIFE);
    expect(catalogSkinArt(skin)).toEqual([KNIFE, LUXE_KNIFE.chromas[0].fullRender]);
    expect(catalog.catalog.schema).toBe(4);
    expect(catalog.rewardName('EquippableSkinLevel', LEVEL).icon).toBe(KNIFE);
    // The Melee's standard look (shown in Loadout) is the render, never its X icons.
    expect(catalog.catalog.weapons[0].defaultSkin?.icon).toBe(STANDARD_MELEE.chromas[0].fullRender);
  });
});
