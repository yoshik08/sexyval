// Saved views on Windows: the shared rules (core/savedApp.ts, core/services/viewCache.ts, shared/savedViews.ts) over
// ordinary files in the app's data folder, counted by the disk index (diskCache.ts).
import crypto from 'node:crypto';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import type { DataFiles } from '../../core/platform';
import { ViewCache } from '../../core/services/viewCache';
import { log } from '../log';
import { dataDir, writeFileAtomic } from '../paths';
import type { DiskCache } from './diskCache';

/**
 * Windows refuses ":" in names (profile:get) and paths near 260 characters, and treats "A" and "a" as one file, so a
 * view's arguments become a hash.
 */
export function viewFileName(method: string, key: string): { dir: string; file: string } {
  return { dir: method.replace(/[^a-z0-9]+/gi, '-'), file: crypto.createHash('sha256').update(key).digest('hex').slice(0, 32) + '.json' };
}

/** The few file calls ViewCache makes, relative to the data folder. */
function viewFiles(index: DiskCache): DataFiles {
  const full = (f: string) => dataDir(...f.split('/').map((p) => p.replace(/%3A/gi, '-')));
  return {
    async readJson<T>(file: string, fallback: T): Promise<T> {
      const text = await fs.readFile(full(file), 'utf8').catch(() => null);
      if (text == null) return fallback;
      try {
        return JSON.parse(text) as T;
      } catch {
        // Cut short by a power loss or a full disk: the next answer writes a new one.
        log.warn('saved view unreadable, dropped', path.basename(path.dirname(file)));
        await fs.rm(full(file), { force: true }).catch(() => undefined);
        index.gone(full(file));
        return fallback;
      }
    },
    async writeJson(file: string, data: unknown): Promise<void> {
      const text = JSON.stringify(data);
      try {
        await writeFileAtomic(full(file), text);
        index.wrote(full(file), Buffer.byteLength(text));
      } catch (e) {
        log.warn('saved view not written', (e as NodeJS.ErrnoException).code ?? e);
        throw e;
      }
    },
    async removeDir(dir: string): Promise<void> {
      await fs.rm(full(dir), { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      index.forgetFolder(full(dir));
    },
    touch: (file: string) => index.touch(full(file)),
  } as unknown as DataFiles & { touch(file: string): void };
}

export function createViewCache(index: DiskCache, region: () => string | undefined, delayMs = 250): ViewCache {
  const files = viewFiles(index) as DataFiles & { touch(file: string): void };
  return new ViewCache(files, files.touch, { name: viewFileName, delayMs, unchangedMs: 10 * 60_000, region });
}

/** The account last on screen (not a credential): what to show from disk while Riot is offline or still answering. */
export interface LastAccount {
  puuid: string;
  label?: string;
  region?: string;
}
const LAST = 'last-account.json';
export async function loadLastAccount(): Promise<LastAccount | null> {
  try {
    const v = JSON.parse(await fs.readFile(dataDir(LAST), 'utf8')) as LastAccount;
    return typeof v?.puuid === 'string' && /^[0-9a-z-]{8,64}$/i.test(v.puuid) ? { puuid: v.puuid, label: typeof v.label === 'string' ? v.label : undefined, region: typeof v.region === 'string' ? v.region : undefined } : null;
  } catch {
    return null;
  }
}
export async function saveLastAccount(v: LastAccount | null): Promise<void> {
  if (v) await writeFileAtomic(dataDir(LAST), JSON.stringify(v)).catch(() => undefined);
  else await fs.rm(dataDir(LAST), { force: true }).catch(() => undefined);
}
