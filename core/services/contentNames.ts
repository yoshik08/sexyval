import { parseContentNames, type ContentNames } from '../../shared/contentNames';
import { httpRequest, log, readJson, writeJson } from '../io';

interface Stored {
  v: 1;
  fetchedAt: number;
  names: ContentNames;
}

/**
 * Names for skins valorant-api.com doesn't know yet, from Riot's content list via HenrikDev
 * (/valorant/v1/content; needs the HenrikDev key from Settings, sent only to api.henrikdev.xyz and never logged).
 * Only fetched when the store has such a skin, at most every 15 minutes, and cached in content-names.json.
 */
export class ContentNamesService {
  private names: ContentNames = {};
  private lastTry = 0;
  private busy: Promise<boolean> | null = null;

  constructor(
    private readonly file: string,
    private readonly base: string,
    private readonly key: () => string,
  ) {}

  async load(): Promise<void> {
    const s = await readJson<Stored | null>(this.file, null);
    if (s?.v === 1 && s.names && typeof s.names === 'object') this.names = s.names;
  }

  skin(levelId: string | null | undefined): { name: string; skinId?: string } | undefined {
    return levelId ? this.names[String(levelId).toLowerCase()] : undefined;
  }

  /** The key changed: the next refresh may fetch straight away. */
  resetThrottle(): void {
    this.lastTry = 0;
  }

  /** True when this fetch taught us names we didn't have. Never throws. */
  refresh(): Promise<boolean> {
    if (this.busy) return this.busy;
    this.busy = this.run().finally(() => (this.busy = null));
    return this.busy;
  }

  private async run(): Promise<boolean> {
    const key = this.key().trim();
    if (!key || Date.now() - this.lastTry < 15 * 60 * 1000) return false;
    this.lastTry = Date.now();
    try {
      const r = await httpRequest(`${this.base}/valorant/v1/content?locale=en-US`, { headers: { Authorization: key, 'User-Agent': 'SexyVal' }, timeoutMs: 30000 });
      if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
      const names = parseContentNames(r.json);
      const before = Object.keys(this.names).length;
      if (!Object.keys(names).length) throw new Error('no skin levels in the response');
      this.names = names;
      await writeJson(this.file, { v: 1, fetchedAt: Date.now(), names } satisfies Stored);
      log.info(`content names: ${Object.keys(names).length} skin ids from HenrikDev content`);
      return Object.keys(names).length > before;
    } catch (e) {
      log.warn('content names fetch failed', (e as Error).message);
      return false;
    }
  }
}
