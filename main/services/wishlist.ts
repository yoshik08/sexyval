// The wishlist store is portable (core/services/wishlist.ts); desktop wires it to its own JSON files.
import { WishlistStore as CoreWishlistStore } from '../../core/services/wishlist';
import { desktopPlatform } from '../platform/desktop';

export type { WishInfo } from '../../core/services/wishlist';

export class WishlistStore extends CoreWishlistStore {
  constructor(file: string, now: () => number = Date.now) {
    super(file, desktopPlatform.json, now);
  }
}
