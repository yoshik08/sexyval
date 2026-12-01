/** The SexyVal wordmark: 22 px white tile with the glyph, then the name (desktop sidebar, Android sign-in). */
export function Wordmark() {
  return (
    <div className="flex items-center gap-2.5">
      <span className="flex h-[22px] w-[22px] items-center justify-center rounded-[7px] bg-white text-black">
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" aria-hidden>
          <path d="M18 18 6 6M17.5 7.5h-6M12.5 16.5h-6" />
        </svg>
      </span>
      <span className="t-title text-[16px] tracking-[-0.02em] text-ink">SexyVal</span>
    </div>
  );
}
