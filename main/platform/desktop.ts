// The desktop (Electron/Node) side of the core/ platform port: the same helpers main/ has always used.
import type { Platform } from '../../core/platform';
import { httpRequest } from '../riot/http';
import { readJson, writeJson } from '../paths';
import { log } from '../log';
import { assetUrl } from '../services/assets';

export const desktopPlatform: Platform = {
  kind: 'desktop',
  http: { request: (url, opts) => httpRequest(url, opts) },
  json: { readJson, writeJson },
  log,
  assetUrl,
};
