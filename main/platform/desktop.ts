// The desktop (Electron/Node) side of the core/ platform port: the same helpers main/ has always used.
import type { Platform } from '../../core/platform';
import { httpRequest } from '../riot/http';
import { readJson, writeJson } from '../paths';
import { log } from '../log';

/** Encodes a remote image URL into our svasset:// protocol (cached to disk by main). */
export function assetUrl(url: string | null | undefined): string | undefined {
  if (!url || typeof url !== 'string') return undefined;
  return `svasset://img/${Buffer.from(url).toString('base64url')}`;
}

export const desktopPlatform: Platform = {
  kind: 'desktop',
  http: { request: (url, opts) => httpRequest(url, opts) },
  json: { readJson, writeJson },
  log,
  assetUrl,
};
