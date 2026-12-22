import { useEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type FocusEvent, type PointerEvent, type ReactNode } from 'react';
import type { CatalogSkin } from '../../../shared/features';
import { levelVideos } from '../../../shared/collection';
import { cx } from '../lib/format';
import { hoverCard, leaveCard, type HoverCard } from '../lib/hoverControl';
import { claimPlayback, unloadVideo, video } from '../lib/media';
import { onPhone } from '../lib/platform';
import { isQuiet, usePreviews } from '../lib/store';

/** How long the clip fades back to the artwork before its decoder is released. */
const FADE_MS = 130;

/** The clip over a card's artwork: muted, looping, invisible until its first frame is really on screen. */
function Clip({ srcs, closing, className }: { srcs: string[]; closing: boolean; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [at, setAt] = useState(0);
  const [ready, setReady] = useState(false);
  const url = video(srcs[at], { preview: true });
  useEffect(() => {
    const el = ref.current;
    if (!el || !url) return;
    let live = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    // Set here, not in the markup: the cleanup empties the element, so a second run has to fill it again.
    el.muted = true;
    el.src = url;
    claimPlayback(el);
    const frame = el.requestVideoFrameCallback(() => live && setReady(true));
    const play = (tries: number) =>
      void el.play().catch(() => {
        // Chromium can turn a play away while the window comes back. A clip that can't play reports an error instead.
        if (live && tries && !el.error) again = setTimeout(() => live && play(tries - 1), 120);
      });
    play(3);
    return () => {
      live = false;
      clearTimeout(again);
      el.cancelVideoFrameCallback(frame);
      unloadVideo(el);
    };
  }, [url]);
  useEffect(() => {
    if (closing) ref.current?.pause();
  }, [closing]);
  if (!url) return null; // none of them plays: the artwork stays
  return (
    <video
      key={url}
      ref={ref}
      muted
      playsInline
      loop
      disablePictureInPicture
      preload="auto"
      data-preview
      onError={() => {
        setReady(false);
        setAt((i) => i + 1);
      }}
      className={cx('pointer-events-none absolute inset-0 h-full w-full object-cover transition-opacity ease-out', ready && !closing ? 'opacity-100 duration-180' : 'opacity-0 duration-[130ms]', className)}
    />
  );
}

/**
 * Hover preview for any skin card. Spread `bind` on the card (the whole card reacts) and render `layer` over its
 * artwork. `srcs`: clips best first (shared/collection.ts levelVideos); the next one plays when one fails.
 */
export function useHoverPreview(srcs: string[] | undefined, enabled: boolean, className?: string) {
  const [phase, setPhase] = useState<'off' | 'on' | 'closing'>('off');
  const fade = useRef<ReturnType<typeof setTimeout>>();
  const can = enabled && !onPhone && !!srcs?.length;
  const allowed = useRef(can);
  allowed.current = can;
  /** Clicked: the skin is opening. Pointing at the card again (it closed) starts over. */
  const opened = useRef(false);
  const card = useRef<HoverCard | null>(null);
  useEffect(
    () => () => {
      if (card.current) leaveCard(card.current);
      clearTimeout(fade.current);
    },
    [],
  );
  useEffect(() => {
    if (!can && card.current) leaveCard(card.current);
  }, [can]);

  const on = (el: HTMLElement) => {
    if (!allowed.current || opened.current) return;
    if (card.current?.el !== el) {
      if (card.current) leaveCard(card.current);
      card.current = {
        el,
        show: () => {
          clearTimeout(fade.current);
          setPhase('on');
        },
        hide: () => {
          clearTimeout(fade.current);
          setPhase((p) => (p === 'off' ? p : 'closing'));
          fade.current = setTimeout(() => setPhase('off'), FADE_MS);
        },
        // While Valorant runs, only in the window you're using: with the game in front SexyVal decodes nothing.
        allowed: () => allowed.current && !(isQuiet() && !document.hasFocus()),
      };
    }
    hoverCard(card.current);
  };
  const off = () => {
    opened.current = false;
    if (card.current) leaveCard(card.current);
  };
  return {
    bind: {
      onPointerEnter: (e: PointerEvent<HTMLElement>) => {
        opened.current = false;
        if (e.pointerType !== 'touch') on(e.currentTarget);
      },
      onPointerMove: (e: PointerEvent<HTMLElement>) => {
        if (e.pointerType !== 'touch') on(e.currentTarget);
      },
      onPointerLeave: off,
      onFocus: (e: FocusEvent<HTMLElement>) => {
        if (e.currentTarget.matches(':focus-visible')) on(e.currentTarget);
      },
      onBlur: (e: FocusEvent<HTMLElement>) => {
        if (!e.currentTarget.matches(':hover')) off();
      },
    },
    /** Call when the card opens: its clip goes on in the detail view. */
    open: () => {
      if (card.current) leaveCard(card.current);
      opened.current = true;
    },
    layer: phase !== 'off' && srcs?.length ? <Clip key={srcs[0]} srcs={srcs} closing={phase === 'closing'} className={className} /> : null,
  };
}

/** A skin card that isn't a SkinTile (bundle contents, history rows, loadout, search results). */
export function SkinPreviewButton({
  skin,
  children,
  clipClass,
  onClick,
  onMouseEnter,
  ...rest
}: { skin?: CatalogSkin; clipClass?: string; children: (layer: ReactNode) => ReactNode } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'>) {
  const previews = usePreviews();
  const srcs = useMemo(() => (skin ? levelVideos(skin) : undefined), [skin]);
  const p = useHoverPreview(srcs, previews, clipClass);
  return (
    <button
      {...rest}
      {...p.bind}
      onMouseEnter={onMouseEnter}
      onClick={(e) => {
        p.open();
        onClick?.(e);
      }}
    >
      {children(p.layer)}
    </button>
  );
}
