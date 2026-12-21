import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { cx } from '../lib/format';
import { claimPlayback, img, releasePlayback, unloadVideo, video, warmVideo } from '../lib/media';
import { haptic } from '../lib/haptics';
import { usePreviews, useSettings } from '../lib/store';
import { BellRinging, Check } from '../lib/icons';
import { Img, tint } from '../components/ui';

export interface SkinCardData {
  id: string;
  name: string;
  art?: string;
  artAlts?: string[];
  /** Weapon, or "Just released". */
  sub?: string;
  color?: string;
  tierIcon?: string;
  owned?: boolean | null;
  watched?: boolean;
  price: ReactNode;
  /** Over the art, top left: "-31%". */
  badge?: ReactNode;
  /** The skin's video: long-press plays it muted while held (C5). */
  preview?: string;
}

const HOLD_MS = 350;

/**
 * Long-press preview (design spec C5): hold a tile 350 ms and its video plays muted over the art, with a haptic
 * tick, until the finger lifts; the tap that follows doesn't open the sheet. Off with Data saver or no video.
 */
function useHoldPreview(url: string | undefined) {
  const settings = useSettings();
  const enabled = usePreviews() && !!settings && !!url;
  const [on, setOn] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);
  const start = useRef<{ x: number; y: number } | null>(null);
  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    start.current = null;
    setOn(false);
  };
  useEffect(() => clear, []);
  const handlers = url && !settings?.dataSaver
    ? {
        onPointerDown: (e: React.PointerEvent) => {
          warmVideo(url, settings);
          if (!enabled || e.pointerType === 'mouse') return;
          held.current = false;
          start.current = { x: e.clientX, y: e.clientY };
          timer.current = setTimeout(() => {
            held.current = true;
            haptic('tick');
            setOn(true);
          }, HOLD_MS);
        },
        // A scroll is not a hold.
        onPointerMove: (e: React.PointerEvent) => {
          const s = start.current;
          if (s && !held.current && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 10) clear();
        },
        onPointerUp: clear,
        onPointerCancel: clear,
        onPointerLeave: clear,
        onContextMenu: (e: React.MouseEvent) => held.current && e.preventDefault(),
      }
    : {};
  /** True once, for the click that ends a hold. */
  const swallowClick = () => {
    if (!held.current) return false;
    held.current = false;
    return true;
  };
  return { on: enabled && on, handlers, swallowClick };
}

function HoldVideo({ url }: { url: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  // A hold is deliberate: with settings the clip goes to the video cache, so the next hold or sheet starts at once.
  const settings = useSettings();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    claimPlayback(v);
    void v.play().catch(() => undefined);
    return () => {
      releasePlayback(v);
      unloadVideo(v);
    };
  }, [url]);
  return <video ref={ref} src={video(url, { preview: true, settings })} muted loop playsInline onPlaying={() => setReady(true)} className={cx('absolute inset-0 h-full w-full object-cover transition-opacity duration-[240ms]', ready ? 'opacity-100' : 'opacity-0')} aria-hidden />;
}

/**
 * The phone's skin tile: a self-contained card (art on its tier's light, name and price inside it), so a grid of
 * them reads as one picture in a screenshot. `lg` is the Daily Store's 2-column card, `sm` the 3-column one
 * (Night Market, history days). The art keeps `data-art` for the tile → sheet morph.
 */
export const SkinCard = memo(function SkinCard({ s, size = 'lg', onOpen, className }: { s: SkinCardData; size?: 'lg' | 'sm'; onOpen?: (art: HTMLElement | null) => void; className?: string }) {
  const c = s.color ?? '#a1a1a6';
  const lg = size === 'lg';
  const hold = useHoldPreview(s.preview);
  const body = (
    <>
      <div aria-hidden className="absolute inset-0" style={{ background: `radial-gradient(110% 72% at 50% ${lg ? 36 : 34}%, ${tint(c, 0.42)}, ${tint(c, 0.12)} 50%, transparent 78%)` }} />
      <Img
        data-art={s.id}
        src={img(s.art)}
        alts={s.artAlts?.map((u) => img(u))}
        alt={s.name}
        loading="eager"
        className={cx('absolute object-contain drop-shadow-[0_10px_16px_rgba(0,0,0,0.6)]', lg ? 'inset-x-[7%] top-[9%] h-[50%] w-[86%]' : 'inset-x-[8%] top-[17%] h-[36%] w-[84%]')}
      />
      <div className={cx('absolute flex items-center gap-1', lg ? 'left-2.5 top-2.5' : 'left-2 top-2')}>
        {s.tierIcon && <Img src={img(s.tierIcon)} alt="" className={lg ? 'h-[18px] w-[18px]' : 'h-4 w-4'} />}
        {s.badge}
      </div>
      <div className={cx('absolute flex items-center gap-1', lg ? 'right-2.5 top-2.5' : 'right-2 top-2')}>
        {s.watched && (
          <span className="flex h-[22px] w-[22px] items-center justify-center rounded-full bg-black/55 text-warn" title="On your watchlist">
            <BellRinging size={12} weight="fill" />
          </span>
        )}
        {s.owned && (
          <span className="flex h-[22px] w-[22px] items-center justify-center rounded-full bg-white text-black" title="Owned">
            <Check size={12} weight="bold" />
          </span>
        )}
      </div>
      {hold.on && s.preview && <HoldVideo key={s.preview} url={s.preview} />}
      <div className={cx('absolute inset-x-0 bottom-0', lg ? 'px-3 pb-2.5' : 'px-2 pb-2')}>
        <div className={cx('font-semibold text-ink', lg ? 'truncate text-[14px] leading-[18px]' : 'line-clamp-2 text-[12px] leading-[15px]')}>{s.name}</div>
        {lg ? (
          <div className="mt-0.5 flex items-baseline justify-between gap-2">
            <span className="min-w-0 truncate text-[12px] text-muted">{s.sub}</span>
            <span className="shrink-0">{s.price}</span>
          </div>
        ) : (
          <div className="mt-1">{s.price}</div>
        )}
      </div>
    </>
  );
  const cls = cx('relative block w-full overflow-hidden bg-[#0b0b0d] text-left ring-1 ring-inset ring-white/[0.08]', lg ? 'aspect-[1/1.12] rounded-[20px]' : 'aspect-[1/1.36] rounded-[16px]', className);
  return onOpen ? (
    <button
      type="button"
      data-skin-card
      {...hold.handlers}
      onClick={(e) => !hold.swallowClick() && onOpen(e.currentTarget.querySelector('[data-art]'))}
      className={cx('press select-none [-webkit-touch-callout:none]', cls)}
    >
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
});
