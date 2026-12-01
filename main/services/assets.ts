// AssetService lives in core/services/assets.ts (docs/android-port.md B2). Desktop keeps its constructor (a cache
// folder) and the svasset:// helper that the other main services import from here.
import path from 'node:path';
import { AssetService as CoreAssetService } from '../../core/services/assets';
import { assetUrl, desktopPlatform } from '../platform/desktop';

export { assetUrl };

/** Fetches valorant-api.com indexes at runtime, caches compact copies in `dir`. */
export class AssetService extends CoreAssetService {
  constructor(dir: string) {
    super((name) => path.join(dir, name), desktopPlatform);
  }
}
