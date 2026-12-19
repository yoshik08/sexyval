import type { SexyValApi, ShopView } from './types';

/** A push can arrive while the initial read is crossing the WebView bridge. The push wins. */
export function subscribeShop(source: Pick<SexyValApi, 'getShop' | 'onShop'>, receive: (view: ShopView) => void) {
  let waiting = true;
  const unsubscribe = source.onShop((view) => {
    waiting = false;
    receive(view);
  });
  void source.getShop().then(
    (view) => { if (waiting) receive(view); },
    () => {
      if (waiting) receive({ status: 'error', daily: [], wallet: null, error: 'Could not load the store. Tap Refresh to try again.' });
    },
  );
  return () => {
    waiting = false;
    unsubscribe();
  };
}

/** The active player and the store are delivered in separate events. Hide mismatched offers and balances. */
export function playerShop(view: ShopView | null, player?: string | null): ShopView | null {
  if (!view) return null;
  if (view.puuid) return view.puuid === player ? view : null;
  // A first load can have no owner yet. Only allow empty loading and error states then.
  return view.status === 'done' || view.wallet || view.daily.length || view.night || view.bundles?.length ? null : view;
}
