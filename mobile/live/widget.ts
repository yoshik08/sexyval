// Feeds the home-screen Store widget (android/.../StoreWidget.kt, StoreWorker.kt; docs/android-design.md C8):
//  - the store: today's four for the active account, every time the app has a new copy;
//  - the skin index: what the widget's background refresh needs to name a new day's offers while the app is closed;
//  - the refresh settings: the active account, its pd base, Riot's URLs and the client headers. Nothing secret: the
//    refresh signs in with the account's saved cookies (SsoStore), and its tokens never leave memory (rule 4).
// Each part is sent only when it changed.
import type { ShopView } from '../../shared/types';
import type { SvWidgetPlugin } from '../plugins/svWidget';
import type { Logger } from '../../core/platform';

export interface WidgetItem {
  levelId: string;
  skinId?: string;
  name: string;
  /** The tier's colour ("#d1548d"), for the glow behind the skin. */
  color?: string;
  cost: number;
  /** Pictures in the order the app tries them (never Riot's grey X first; the widget checks every file too). */
  images: string[];
}

export interface WidgetStore {
  puuid: string;
  label: string;
  endsAt: number | null;
  fetchedAt: number;
  items: WidgetItem[];
  /** The Night Market while it runs (the Night Market widget). */
  night?: { endsAt: number | null; items: WidgetItem[] };
}

export interface WidgetConfig {
  /** The account's saved sign-in (SsoStore file id). */
  accountId: string;
  puuid: string;
  label: string;
  /** pd for the account's region (the mock server's in a debug build). */
  pd: string;
  authorize: string;
  entitlements: string;
  /** What a browser sends to Riot's authorize page (core/auth/signIn.ts BROWSER_HEADERS). */
  authorizeHeaders: Record<string, string>;
  /** X-Riot-ClientVersion, X-Riot-ClientPlatform, User-Agent (core/riot/headers.ts), without the tokens. */
  riotHeaders: Record<string, string>;
  /** Skin ids on this account's watchlist: a refresh with the app closed can say one is in the store. */
  wishlist: string[];
  notifications: boolean;
  /** Keep the background refresh running for the store history even with no widget (Settings › Store history). */
  history: boolean;
  /** glz for the account's region and shard (Live watch's probe); '' until the session knows it. */
  glz: string;
  liveWatch: boolean;
  /** Map asset path → name, so a native notice can say "Pearl". */
  maps: Record<string, string>;
}

/** The daily four of the active account's store, or null when there is nothing to show yet. */
export function widgetStore(view: ShopView | null | undefined, label: string): WidgetStore | null {
  if (!view?.puuid || !view.daily?.length) return null;
  const item = (i: ShopView['daily'][number]): WidgetItem => ({
    levelId: (i.levelId ?? i.offerId).toLowerCase(),
    ...(i.skinId ? { skinId: i.skinId } : {}),
    name: i.name,
    ...(i.tier?.color ? { color: i.tier.color } : {}),
    cost: i.cost,
    images: [i.icon, ...(i.iconAlts ?? [])].filter((u): u is string => !!u),
  });
  return {
    puuid: view.puuid,
    label,
    endsAt: view.dailyEndsAt ?? null,
    fetchedAt: view.fetchedAt ?? Date.now(),
    items: view.daily.slice(0, 4).map(item),
    ...(view.night?.items.length ? { night: { endsAt: view.night.endsAt ?? null, items: view.night.items.slice(0, 6).map(item) } } : {}),
  };
}

/** Only the client headers: the tokens are minted by the refresh itself and never stored. */
export function staticRiotHeaders(h: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of ['X-Riot-ClientVersion', 'X-Riot-ClientPlatform', 'User-Agent']) if (h[k]) out[k] = h[k];
  return out;
}

export interface WidgetSources {
  active(): { id: string; puuid: string; region: string; label: string } | null;
  /** The live client version; null until the app has resolved it once. */
  riotHeaders(): Record<string, string> | null;
  pd(region: string): string;
  authorize: string;
  entitlements: string;
  authorizeHeaders: Record<string, string>;
  wishlist(): Promise<string[]>;
  notifications(): boolean;
  backgroundStore(): boolean;
  glz(puuid: string): string;
  liveWatch(): boolean;
  mapNames(): Record<string, string>;
  skinIndex(): { skinId: string; name: string; color?: string; images: string[]; levels: string[] }[];
}

export class WidgetFeed {
  private sent = { store: '', config: '', skins: '' };
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** The skin index is big (every store skin): rebuilt only when the catalog may have changed. */
  private skinsDirty = true;

  constructor(
    private readonly plugin: SvWidgetPlugin,
    private readonly src: WidgetSources,
    private readonly log: Logger,
  ) {}

  /** The last store view the app had, to hand over again when the widget's account changes. */
  private lastView: ShopView | null | undefined = null;

  /** A new store view (any account's: only the active one's goes to the widget). */
  shop(view: ShopView | null | undefined): void {
    this.lastView = view;
    const a = this.src.active();
    if (!a || view?.puuid !== a.puuid) return;
    const s = widgetStore(view, a.label);
    if (!s) return;
    const json = JSON.stringify(s);
    if (json === this.sent.store) return;
    this.sent.store = json;
    this.plugin.setStore({ json }).catch((e) => this.log.warn('widget: store not saved', e));
  }

  skinsChanged(): void {
    this.skinsDirty = true;
  }

  /** Account, wishlist, settings or catalog may have changed: send what differs, a moment later (they come in bursts). */
  sync(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), 1500);
  }

  async flush(): Promise<void> {
    this.timer = null;
    const a = this.src.active();
    if (!a) {
      if (this.sent.config !== 'none') {
        this.sent = { store: '', config: 'none', skins: this.sent.skins };
        await this.plugin.clear().catch((e) => this.log.warn('widget: clear failed', e));
      }
      return;
    }
    if (this.skinsDirty) {
      const skins = this.src.skinIndex();
      if (skins.length) {
        this.skinsDirty = false;
        const json = JSON.stringify({ v: 1, skins });
        if (json !== this.sent.skins) {
          this.sent.skins = json;
          await this.plugin.setSkins({ json }).catch((e) => this.log.warn('widget: skins not saved', e));
        }
      }
    }
    const headers = this.src.riotHeaders();
    if (!headers) return;
    const cfg: WidgetConfig = {
      accountId: a.id,
      puuid: a.puuid,
      label: a.label,
      pd: this.src.pd(a.region),
      authorize: this.src.authorize,
      entitlements: this.src.entitlements,
      authorizeHeaders: this.src.authorizeHeaders,
      riotHeaders: staticRiotHeaders(headers),
      wishlist: await this.src.wishlist().catch(() => []),
      notifications: this.src.notifications(),
      history: this.src.backgroundStore(),
      glz: this.src.glz(a.puuid),
      liveWatch: this.src.liveWatch(),
      maps: this.src.mapNames(),
    };
    const json = JSON.stringify(cfg);
    if (json === this.sent.config) return;
    const prevPuuid = this.sentPuuid;
    this.sent.config = json;
    this.sentPuuid = a.puuid;
    await this.plugin.configure({ json }).catch((e) => this.log.warn('widget: settings not saved', e));
    // The widget follows a new account: give it that account's store again, whatever it kept (AND-013).
    if (prevPuuid !== a.puuid) {
      this.sent.store = '';
      this.shop(this.lastView);
    }
  }
  private sentPuuid: string | null = null;
}
