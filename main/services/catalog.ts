// CatalogService lives in core/services/catalog.ts (docs/android-port.md B2). Desktop keeps its constructor: a
// cache folder and the change callback.
import path from 'node:path';
import { CatalogService as CoreCatalogService } from '../../core/services/catalog';
import { desktopPlatform } from '../platform/desktop';

export { skinSourcesFromContracts } from '../../core/services/catalog';

/** Public catalog from valorant-api.com. Needs no login; compact copy cached in `dir`. */
export class CatalogService extends CoreCatalogService {
  constructor(dir: string, onChange: () => void) {
    super((name) => path.join(dir, name), onChange, desktopPlatform);
  }
}
