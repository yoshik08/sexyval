// Phone-only building blocks for SexyVal on Android (PRODUCT.md, DESIGN.md "Android"). The phone screens in this
// folder are built for a 360 dp OLED screen first: true black ground, one compact header per screen, cards that
// read as one screenshot. Desktop never imports from here.
import { useLayoutEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cx } from '../lib/format';
import { CaretRight } from '../lib/icons';
import { useScrollState } from '../shell/scroll';

/**
 * The screen header: a compact title (26 px Archivo expanded) with an optional line under it, actions on the right.
 * It sticks under the status bar; once the page scrolls, a black blur fades in behind it and a hairline appears, so
 * the header never floats over content without an edge.
 */
export function Header({ title, sub, actions, leading, className }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; leading?: ReactNode; className?: string }) {
  const el = useRef<HTMLDivElement>(null);
  const scrolled = useScrollState((s) => s.scrollTop > 4);
  return (
    <div ref={el} className={cx('sticky top-0 z-30 -mx-[var(--gutter)] px-[var(--gutter)] pt-[var(--sat)]', className)}>
      <div aria-hidden className={cx('absolute inset-0 bg-black/80 backdrop-blur-xl transition-opacity duration-240 ease-out', scrolled ? 'opacity-100' : 'opacity-0')} />
      <div aria-hidden className={cx('absolute inset-x-0 bottom-0 h-px bg-white/[0.07] transition-opacity duration-240 ease-out', scrolled ? 'opacity-100' : 'opacity-0')} />
      <div className="relative flex min-h-[60px] items-center gap-3 py-2">
        {leading}
        <div className="min-w-0 flex-1">
          <h1 className="t-title truncate text-[26px] leading-[30px] text-ink">{title}</h1>
          {sub && <div className="num mt-0.5 truncate text-[13px] leading-[18px] text-muted">{sub}</div>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}

/** Round icon button (36 px circle, 48 dp hit area). */
export function IconBtn({ label, className, children, ...rest }: { label: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" aria-label={label} title={label} className={cx('press tap flex h-9 w-9 items-center justify-center rounded-full bg-white/[0.09] text-ink disabled:opacity-40', className)} {...rest}>
      {children}
    </button>
  );
}

/** A grouped surface on the black ground. Lifted by fill and a hairline ring, never by a shadow. */
export function Card({ children, className, onClick, label }: { children: ReactNode; className?: string; onClick?: () => void; label?: string }) {
  const base = 'relative overflow-hidden rounded-[22px] bg-[#0c0c0e] ring-1 ring-inset ring-white/[0.07]';
  if (onClick)
    return (
      <button type="button" aria-label={label} onClick={onClick} className={cx(base, 'press block w-full text-left', className)}>
        {children}
      </button>
    );
  return <section className={cx(base, className)}>{children}</section>;
}

/** A card's own heading row: title on the left, an optional value or chevron on the right. */
export function CardHead({ title, right, chevron }: { title: ReactNode; right?: ReactNode; chevron?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h2 className="t-head truncate text-[15px] text-ink">{title}</h2>
      <div className="flex shrink-0 items-center gap-1.5 text-[13px] text-muted">
        {right}
        {chevron && <CaretRight size={14} weight="bold" className="text-faint" />}
      </div>
    </div>
  );
}

/** A section title between cards. */
export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-2.5 mt-7 flex items-baseline justify-between gap-3 px-1">
      <h2 className="t-head text-[17px] text-ink">{children}</h2>
      {right && <div className="shrink-0 text-[13px] text-muted">{right}</div>}
    </div>
  );
}

/** Small pill for counts and states. */
export function Pill({ children, tone = 'default', className }: { children: ReactNode; tone?: 'default' | 'win' | 'loss' | 'warn' | 'white'; className?: string }) {
  const tones = {
    default: 'bg-white/[0.08] text-ink/90',
    win: 'bg-win/[0.14] text-win',
    loss: 'bg-loss/[0.14] text-loss',
    warn: 'bg-warn/[0.14] text-warn',
    white: 'bg-white text-black',
  } as const;
  return <span className={cx('inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-[12px] font-semibold', tones[tone], className)}>{children}</span>;
}

/** A VP amount: tabular Archivo number with a quiet unit. */
export function Vp({ n, className, unit = 'VP', size = 'md' }: { n: number; className?: string; unit?: string; size?: 'sm' | 'md' | 'lg' }) {
  const s = size === 'lg' ? 'text-[22px]' : size === 'sm' ? 'text-[13px]' : 'text-[15px]';
  return (
    <span className={cx('inline-flex items-baseline gap-[3px] whitespace-nowrap', className)}>
      <span className={cx('t-num text-ink', s)}>{n.toLocaleString('en-US')}</span>
      <span className="text-[10px] font-semibold text-faint">{unit}</span>
    </span>
  );
}

/** Horizontal progress bar, 6 px, white on white/10 unless a tone is given. */
export function Meter({ value, max, tone = 'bg-white', className }: { value: number; max: number; tone?: string; className?: string }) {
  const p = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  return (
    <div className={cx('h-1.5 overflow-hidden rounded-full bg-white/[0.1]', className)}>
      <div className={cx('h-full rounded-full transition-[width] duration-320 ease-out', tone)} style={{ width: `${p * 100}%` }} />
    </div>
  );
}

/** Empty or signed-out state inside a screen: icon, one line of title, what to do next. */
export function Empty({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-[26px] bg-[#0c0c0e] px-6 py-12 text-center ring-1 ring-inset ring-white/[0.06]">
      {icon && <div className="text-faint">{icon}</div>}
      <h2 className="t-head mt-3 text-[17px] text-ink">{title}</h2>
      {children && <p className="text-pretty mt-1.5 max-w-xs text-[14px] leading-5 text-muted">{children}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

/** Horizontal chip rail (filters, accounts, months): scrolls sideways, keeps the chosen chip in view. */
export function ChipRail<T extends string>({ value, options, onChange, className }: { value: T; options: [T, ReactNode][]; onChange: (v: T) => void; className?: string }) {
  const rail = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = rail.current;
    const on = el?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!el || !on) return;
    const r = el.getBoundingClientRect();
    const t = on.getBoundingClientRect();
    if (t.left < r.left + 16) el.scrollBy({ left: t.left - r.left - 16, behavior: 'smooth' });
    else if (t.right > r.right - 16) el.scrollBy({ left: t.right - r.right + 16, behavior: 'smooth' });
  }, [value]);
  return (
    <div ref={rail} className={cx('no-scrollbar -mx-[var(--gutter)] flex gap-2 overflow-x-auto px-[var(--gutter)]', className)}>
      {options.map(([v, label]) => (
        <button
          key={v}
          type="button"
          aria-pressed={v === value}
          onClick={() => onChange(v)}
          className={cx('press h-9 shrink-0 whitespace-nowrap rounded-full px-4 text-[14px] font-medium transition-colors duration-180', v === value ? 'bg-white text-black' : 'bg-white/[0.08] text-ink/85')}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** Tabs for a screen's sections: a quiet underline row, 44 px tall, scrolls when it overflows. */
export function Tabs<T extends string>({ value, options, onChange, className }: { value: T; options: [T, ReactNode][]; onChange: (v: T) => void; className?: string }) {
  const rail = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = rail.current;
    const on = el?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!el || !on || !bar.current) return;
    bar.current.style.transform = `translateX(${on.offsetLeft}px)`;
    bar.current.style.width = `${on.offsetWidth}px`;
    const r = el.getBoundingClientRect();
    const t = on.getBoundingClientRect();
    if (t.left < r.left + 16) el.scrollBy({ left: t.left - r.left - 16, behavior: 'smooth' });
    else if (t.right > r.right - 16) el.scrollBy({ left: t.right - r.right + 16, behavior: 'smooth' });
  });
  return (
    <div ref={rail} role="tablist" className={cx('no-scrollbar relative -mx-[var(--gutter)] flex gap-5 overflow-x-auto px-[var(--gutter)]', className)}>
      {options.map(([v, label]) => (
        <button
          key={v}
          type="button"
          role="tab"
          aria-selected={v === value}
          onClick={() => onChange(v)}
          className={cx('relative flex h-11 shrink-0 items-center whitespace-nowrap text-[15px] font-semibold transition-colors duration-180', v === value ? 'text-ink' : 'text-faint')}
        >
          {label}
        </button>
      ))}
      <span ref={bar} aria-hidden className="pointer-events-none absolute bottom-0 left-0 h-[2px] rounded-full bg-white transition-[transform,width] duration-320 ease-out" />
    </div>
  );
}

/** A row in a list card: optional leading visual, title + subtitle, trailing value. */
export function Row({ leading, title, sub, trailing, onClick, className }: { leading?: ReactNode; title: ReactNode; sub?: ReactNode; trailing?: ReactNode; onClick?: () => void; className?: string }) {
  const body = (
    <>
      {leading && <div className="shrink-0">{leading}</div>}
      <div className="min-w-0 flex-1">
        <div className="truncate text-[15px] font-medium leading-5 text-ink">{title}</div>
        {sub && <div className="mt-0.5 truncate text-[13px] leading-[18px] text-muted">{sub}</div>}
      </div>
      {trailing && <div className="shrink-0 text-right">{trailing}</div>}
    </>
  );
  const cls = cx('flex min-h-[60px] w-full items-center gap-3 px-4 py-2.5 text-left', className);
  return onClick ? (
    <button type="button" onClick={onClick} className={cx('press', cls)}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** Today's shop rotation date in the player's own words ("Tue, 15 Dec"). */
export const shortDate = (t: number = Date.now()) => new Date(t).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

/** Riot names ranks in capitals ("ASCENDANT 1"); the phone shows them in the app's sentence case ("Ascendant 1"). */
export const rankName = (name?: string) => (name ? name.toLowerCase().replace(/(^|\s)\p{L}/gu, (c) => c.toUpperCase()) : '');

/** When a match was played, short enough for a phone row: "14:32" today, "Yesterday", then "Sat 12 Dec". */
export function matchWhen(t: number, now = Date.now()): string {
  const d = new Date(t);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(new Date(now)) - day(d)) / 86400_000);
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (diff === 0) return time;
  if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}
