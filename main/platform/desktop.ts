// The desktop (Electron/Node) side of the core/ platform port: the same helpers main/ has always used, so desktop
// behaviour doesn't change when a service moves to core/. Installed on import (core/io.ts), which every main/
// module that wraps a core service does, tests included.
import { app } from 'electron';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import type { Dispatcher } from 'undici';
import type { AppPlatform, DataFiles } from '../../core/platform';
import { hasPlatform, installPlatform } from '../../core/io';
import { httpBinary, httpRequest } from '../riot/http';
import { dataDir, readJson, readJsonStrict, writeJson, writeJsonWithBackup, writeListeners } from '../paths';
import { log } from '../log';

/** Encodes a remote image URL into our svasset:// protocol (cached to disk by main). */
export function assetUrl(url: string | null | undefined): string | undefined {
  if (!url || typeof url !== 'string') return undefined;
  return `svasset://img/${Buffer.from(url).toString('base64url')}`;
}

let tmpSeq = 0;
const files: DataFiles = {
  readJson,
  writeJson,
  readJsonStrict,
  writeJsonWithBackup,
  writeListeners,
  dataDir,
  join: (...p) => path.join(...p),
  dirname: (f) => path.dirname(f),
  basename: (f) => path.basename(f),
  readText: (f) => fs.readFile(f, 'utf8'),
  async writeText(f, text) {
    await fs.mkdir(path.dirname(f), { recursive: true });
    const tmp = `${f}.${process.pid}.${++tmpSeq}.tmp`;
    await fs.writeFile(tmp, text);
    await fs.rename(tmp, f);
  },
  readBytes: async (f) => new Uint8Array(await fs.readFile(f)),
  async writeBytes(f, data) {
    await fs.mkdir(path.dirname(f), { recursive: true });
    const tmp = `${f}.${process.pid}.${++tmpSeq}.tmp`;
    await fs.writeFile(tmp, data);
    await fs.rename(tmp, f);
  },
  list: (d) => fs.readdir(d).catch(() => []),
  stat: (f) =>
    fs.stat(f).then(
      (s) => ({ size: s.size, mtimeMs: s.mtimeMs }),
      () => null,
    ),
  remove: (f) => fs.rm(f, { force: true }),
  removeDir: (d) => fs.rm(d, { recursive: true, force: true }),
  rename: (a, b) => fs.rename(a, b),
  copy: (a, b) => fs.copyFile(a, b),
  mkdir: (d) => fs.mkdir(d, { recursive: true }).then(() => undefined),
};

export const desktopPlatform: AppPlatform = {
  kind: 'desktop',
  http: {
    request: (url, opts) => httpRequest(url, { ...opts, dispatcher: opts?.via as Dispatcher | undefined }),
    binary: (url, opts) => httpBinary(url, opts).then((r) => ({ status: r.status, type: r.type, data: new Uint8Array(r.data) })),
  },
  json: files,
  files,
  log,
  assetUrl,
  config: (name) => process.env[name],
  get appVersion() {
    return app.getVersion();
  },
};

if (!hasPlatform()) installPlatform(desktopPlatform);
