import { useEffect, useState } from 'react';
import type { MatchDetailView, ScoreboardRow } from '../../../shared/features';
import type { MmrState } from '../../../shared/types';
import { cx } from '../lib/format';
import { img } from '../lib/media';
import { CaretRight, ShareNetwork } from '../lib/icons';
import { act } from '../components/kit';
import { Img, Skeleton } from '../components/ui';
import { ErrorNote } from '../components/kit';
import { Sheet } from '../components/mobile/Sheet';
import { RoundBreakdown } from '../components/RoundBreakdown';
import { IconBtn, Tabs, shortDate } from './kit';
import { shareStatCard } from './share';

/**
 * A match on a phone: the score, both teams as rows that fit 360 dp (agent, name, rank, K/D/A, ACS; ADR, HS% and
 * first bloods under the name), and the round-by-round story in its own tab. Tapping a named player opens their
 * career; players who hide their name show as Hidden and open the same career view, without a name.
 */
export function MatchSheet({ matchId, myPuuid, onClose, onOpenPlayer }: { matchId: string; myPuuid?: string; onClose: () => void; onOpenPlayer: (puuid: string) => void }) {
  const [d, setD] = useState<MatchDetailView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [peaks, setPeaks] = useState<Record<string, MmrState | undefined> | null>(null);
  const [tab, setTab] = useState<'board' | 'rounds'>('board');
  useEffect(() => {
    let live = true;
    void act<MatchDetailView>('profile:match', matchId).then((r) => {
      if (!live) return;
      if (!r.ok) return setErr(r.error);
      setD(r.data);
      void act<Record<string, MmrState | undefined>>('profile:peaks', r.data.rows.map((x) => x.puuid)).then((p) => live && setPeaks(p.ok ? p.data : {}));
    });
    return () => {
      live = false;
    };
  }, [matchId]);

  const mine = d?.rows.find((r) => r.puuid === myPuuid)?.teamId;
  const teams = d ? [...d.teams].sort((a, b) => (a.teamId === mine ? -1 : b.teamId === mine ? 1 : 0)) : [];
  const score = teams.map((t) => t.roundsWon).join(' – ');
  const won = teams[0]?.won;
  const me = d?.rows.find((r) => r.puuid === myPuuid);
  // Your own line in this match as a picture (only your row: nobody else's name goes on it).
  const share = async () => {
    if (!d || !me) return;
    try {
      await shareStatCard(
        {
          kind: 'Match',
          account: `${me.name ?? 'Me'}${me.tag ? `#${me.tag}` : ''}`,
          date: shortDate(d.startTime),
          title: `${d.mapName ?? 'Match'} ${score}`,
          sub: [won ? 'Won' : 'Lost', d.queueTag, me.agentName].filter(Boolean).join(' · '),
          icon: me.agentIcon ? img(me.agentIcon) : undefined,
          accent: won ? '#32d74b' : '#ff453a',
          facts: [
            { k: 'K / D / A', v: `${me.kills}/${me.deaths}/${me.assists}` },
            { k: 'ACS', v: String(Math.round(me.acs)) },
            { k: 'HS%', v: me.hsPct != null ? `${Math.round(me.hsPct)}%` : '—' },
          ],
          foot: d.lengthMs ? `${Math.round(d.lengthMs / 60000)} minutes` : undefined,
        },
        'match.png',
      );
    } catch {
      /* closed or failed: nothing to undo */
    }
  };

  return (
    <Sheet label="Match" onClose={onClose} half>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(var(--sab)+24px)] pt-12">
        <div className="text-[13px] text-muted">
          {d ? `${d.queueTag} · ${new Date(d.startTime).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}${d.lengthMs ? ` · ${Math.round(d.lengthMs / 60000)} min` : ''}` : 'Match'}
        </div>
        <div className="mt-0.5 flex items-baseline gap-3">
          <h2 className="t-title text-[30px] text-ink">{d?.mapName ?? '…'}</h2>
          {d && <span className={cx('t-num text-[26px]', mine ? (won ? 'text-win' : 'text-loss') : 'text-muted')}>{score}</span>}
          {d && me && (
            <span className="ml-auto self-center">
              <IconBtn label="Share this match" onClick={() => void share()}>
                <ShareNetwork size={17} weight="bold" />
              </IconBtn>
            </span>
          )}
        </div>
        {err && (
          <div className="mt-4">
            <ErrorNote>{err}</ErrorNote>
          </div>
        )}
        {!d && !err && <Skeleton className="mt-5 h-80 rounded-[22px]" />}
        {d && (
          <>
            <Tabs className="mt-3" value={tab} onChange={setTab} options={[['board', 'Scoreboard'], ['rounds', `Rounds · ${d.rounds.length}`]]} />
            <div className="-mx-4 h-px bg-white/[0.07]" />
            {tab === 'board' ? (
              teams.map((t) => (
                <section key={t.teamId} className="mt-4">
                  <div className="mb-1.5 flex items-center justify-between px-1 text-[13px]">
                    <span className={cx('font-semibold', t.won ? 'text-win' : 'text-loss')}>
                      {t.teamId === mine ? 'Your team' : 'Enemy team'} · {t.won ? 'Won' : 'Lost'} {t.roundsWon}
                    </span>
                    <span className="num text-faint">K / D / A · ACS</span>
                  </div>
                  <div className="overflow-hidden rounded-[20px] bg-[#111113] ring-1 ring-inset ring-white/[0.07]">
                    {d.rows
                      .filter((r) => r.teamId === t.teamId)
                      .sort((a, b) => b.acs - a.acs)
                      .map((r, i) => (
                        <PlayerRow key={r.puuid} r={r} me={r.puuid === myPuuid} first={i === 0} peak={peaks?.[r.puuid]} onOpen={r.name || r.hidden ? () => onOpenPlayer(r.puuid) : undefined} />
                      ))}
                  </div>
                </section>
              ))
            ) : (
              <div className="mt-3">
                <RoundBreakdown matchId={matchId} />
              </div>
            )}
            {tab === 'board' && <p className="mt-3 px-1 text-[12px] leading-4 text-faint">ADR, HS% and first bloods come from per-round data; “–” means the match had none. Peak is the player’s best rank across acts.</p>}
          </>
        )}
      </div>
    </Sheet>
  );
}

function PlayerRow({ r, me, first, peak, onOpen }: { r: ScoreboardRow; me: boolean; first: boolean; peak?: MmrState; onOpen?: () => void }) {
  const body = (
    <>
      {r.agentIcon ? <Img src={img(r.agentIcon)} alt={r.agentName ?? ''} className="h-10 w-10 shrink-0 rounded-[12px] bg-white/[0.05]" /> : <span className="h-10 w-10 shrink-0 rounded-[12px] bg-white/[0.05]" />}
      <div className="min-w-0 flex-1">
        <div className={cx('flex items-center gap-1.5 truncate text-[14px] font-medium', me ? 'text-ink' : 'text-ink/90')}>
          <span className="truncate">{r.name ?? <span className="text-faint">Hidden</span>}</span>
          {r.tag && <span className="shrink-0 text-faint">#{r.tag}</span>}
        </div>
        <div className="num truncate text-[11px] text-muted">
          {r.adr != null ? `${r.adr} ADR` : '– ADR'} · {r.hsPct != null ? `${r.hsPct}% HS` : '– HS'} · {r.firstBloods ?? '–'} FB
        </div>
      </div>
      <span className="flex shrink-0 items-center -space-x-1">
        {r.rank?.icon && <Img src={img(r.rank.icon)} alt={r.rank.name} title={r.rank.name} className="h-6 w-6" />}
        {peak?.status === 'done' && peak.peak?.rank?.icon && peak.peak.rank.tier > (r.rank?.tier ?? 0) && <Img src={img(peak.peak.rank.icon)} alt={`Peak ${peak.peak.rank.name}`} className="h-4 w-4 opacity-70" />}
      </span>
      <div className="w-[72px] shrink-0 text-right">
        <div className="num text-[13px] font-semibold text-ink">
          {r.kills}/{r.deaths}/{r.assists}
        </div>
        <div className="num text-[11px] text-muted">{r.acs || '–'}</div>
      </div>
      {onOpen && <CaretRight size={12} weight="bold" className="shrink-0 text-faint" />}
    </>
  );
  const cls = cx('flex w-full items-center gap-2.5 px-3 py-2.5 text-left', !first && 'border-t border-white/[0.05]', me && 'bg-white/[0.05]');
  return onOpen ? (
    <button type="button" onClick={onOpen} className={cx('press', cls)}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}
