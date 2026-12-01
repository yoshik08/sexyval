// The store service is portable (core/services/shop.ts); desktop wires it to RiotApi, AssetService and its own files.
import { ShopService as CoreShopService, type ShopHooks } from '../../core/services/shop';
import type { RiotApi } from '../riot/api';
import type { AssetService } from './assets';
import type { WishlistStore } from './wishlist';
import { desktopPlatform } from '../platform/desktop';

export { parseStorefront, VP, RAD, KC, type ShopHooks } from '../../core/services/shop';

export class ShopService extends CoreShopService {
  constructor(api: RiotApi, assets: AssetService, hooks: ShopHooks, wish: WishlistStore, cacheFile: string) {
    super(api, assets, hooks, wish, cacheFile, desktopPlatform);
  }
}
