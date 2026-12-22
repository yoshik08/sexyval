// Which skin card is under the pointer, and which one plays. One at a time across the app.
//
// The old preview was tied to one mouseenter: a scroll, a click or the window losing focus ended it, and nothing could
// start it again until the pointer had left the card and come back. Here the card under the pointer is remembered, so
// it starts again by itself as soon as it may.

/** Crossing a grid: the next card waits this long after the last one stopped. A card you simply point at doesn't wait. */
const SKIM_MS = 60;
/** The page is still moving under the pointer until it has been quiet this long. */
const SETTLE_MS = 110;

export interface HoverCard {
  el: HTMLElement;
  show(): void;
  hide(): void;
  /** Previews are allowed for this card right now (settings, lightweight mode, a clip exists). */
  allowed(): boolean;
}

let under: HoverCard | null = null;
let playing: HoverCard | null = null;
let stoppedAt = 0;
let scrolledAt = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let wired = false;

function stop(): void {
  clearTimeout(timer);
  timer = undefined;
  if (!playing) return;
  const was = playing;
  playing = null;
  stoppedAt = Date.now();
  was.hide();
}

function begin(card: HoverCard): void {
  timer = undefined;
  if (under !== card || playing === card || document.hidden || !card.el.isConnected || !card.allowed()) return;
  stop();
  playing = card;
  card.show();
}

function arm(): void {
  const card = under;
  if (!card || playing === card || timer !== undefined) return;
  const now = Date.now();
  const wait = Math.max(0, stoppedAt + SKIM_MS - now, scrolledAt + SETTLE_MS - now);
  if (!wait) return begin(card);
  timer = setTimeout(() => begin(card), wait);
}

function wire(): void {
  if (wired) return;
  wired = true;
  window.addEventListener(
    'scroll',
    (e) => {
      if (!under || !(e.target instanceof Node) || !e.target.contains(under.el)) return;
      scrolledAt = Date.now();
      stop();
      timer = setTimeout(() => {
        timer = undefined;
        // Scrolled away: the browser tells the card now under the pointer, which arms itself.
        if (under?.el.matches(':hover')) arm();
      }, SETTLE_MS);
    },
    true,
  );
  window.addEventListener('blur', stop);
  window.addEventListener('focus', () => under?.el.matches(':hover') && arm());
  document.addEventListener('visibilitychange', () => document.hidden && stop());
}

/** The pointer (or keyboard focus) is on this card. Safe to call on every move. */
export function hoverCard(card: HoverCard): void {
  wire();
  if (under !== card) {
    clearTimeout(timer);
    timer = undefined;
    under = card;
  }
  arm();
}

export function leaveCard(card: HoverCard): void {
  if (under === card) {
    under = null;
    clearTimeout(timer);
    timer = undefined;
  }
  if (playing === card) stop();
}
