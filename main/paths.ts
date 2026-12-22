import { app } from 'electron';
import path from 'node:path';
import { promises as fs } from 'node:fs';

export function dataDir(...p: string[]): string {
  return path.join(app.getPath('userData'), ...p);
}

export async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

/**
 * Like readJson, but tells "file missing" apart from "file there but unreadable" (locked by antivirus /
 * OneDrive, half-written, corrupt). Callers that must never replace real data with a default use this.
 */
export async function readJsonStrict<T>(file: string, tries = 3): Promise<{ state: 'ok'; data: T } | { state: 'missing' } | { state: 'unreadable'; error: string }> {
  let last = '';
  for (let i = 0; i < tries; i++) {
    try {
      return { state: 'ok', data: JSON.parse(await fs.readFile(file, 'utf8')) as T };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { state: 'missing' };
      last = (e as Error).message;
      await new Promise((r) => setTimeout(r, 150 * (i + 1)));
    }
  }
  return { state: 'unreadable', error: last };
}

/** Keeps the previous version as <file>.bak before each write (one generation). */
export async function writeJsonWithBackup(file: string, data: unknown): Promise<void> {
  await fs.copyFile(file, `${file}.bak`).catch(() => undefined);
  await writeJson(file, data);
}

/** Told about every successful writeJson (the vault marks itself dirty for the files it covers). */
export const writeListeners = new Set<(file: string) => void>();

let tmpSeq = 0;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Temp file, then rename. A failed write (disk full) leaves the old file and no temp file behind. Windows refuses to
 * replace a file an antivirus or indexer has open for a moment, so the rename is tried again briefly.
 */
export async function writeFileAtomic(file: string, data: string | Uint8Array): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${++tmpSeq}.tmp`;
  try {
    await fs.writeFile(tmp, data);
    for (let i = 0; ; i++) {
      try {
        await fs.rename(tmp, file);
        return;
      } catch (e) {
        if (i >= 3 || !['EPERM', 'EACCES', 'EBUSY'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
        await wait(40 * (i + 1));
      }
    }
  } catch (e) {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    throw e;
  }
}
const queues = new Map<string, Promise<void>>();

/**
 * Atomic-ish write: temp file then rename. Writes to the same file run one after another (Windows
 * refuses two renames onto one file at once), and each gets its own temp name.
 */
export function writeJson(file: string, data: unknown): Promise<void> {
  const text = JSON.stringify(data);
  const run = async () => {
    await writeFileAtomic(file, text);
    for (const l of writeListeners) l(file);
  };
  const next = (queues.get(file) ?? Promise.resolve()).catch(() => undefined).then(run);
  queues.set(file, next);
  void next.finally(() => {
    if (queues.get(file) === next) queues.delete(file);
  }).catch(() => undefined);
  return next;
}
