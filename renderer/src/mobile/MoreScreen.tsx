import { useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import type { AccountInfo, FriendView, MmrChip, ProgressionView } from '../../../shared/features';
import type { AppState, View } from '../../../shared/types';
import { api } from '../lib/api';
import { cx } from '../lib/format';
import { img } from '../lib/media';
import { CaretRight, Compass, Crosshair, FilmStrip, Gauge, GearSix, MapPin, Medal, SquaresFour, Target, Users, UsersThree, type IconProps } from '../lib/icons';
import { ownedSets, useCatalog, useOwned } from '../lib/store';
import { savedAt, useRpc } from '../components/kit';
import { Img } from '../components/ui';
import { Header, rankName } from './kit';

export interface Dest {
  view: View;
  sub?: string;
  label: string;
  Icon: ComponentType<IconProps>;
  /** A live line when there is something to say, else the static hint. */
  hint: string;
}

export const DESTS: Dest[] = [
  { view: 'collection', label: 'Collection', Icon: SquaresFour, hint: 'Skins, buddies, sprays, cards' },
  { view: 'loadout', label: 'Loadout', Icon: Crosshair, hint: 'Equip skins and your card' },
  { view: 'progress', label: 'Missions', Icon: Target, hint: 'Checkpoints, weeklies, passes' },
  { view: 'mmr', label: 'Estimated MMR', Icon: Gauge, hint: 'Where your lobbies put you' },
  { view: 'hub', sub: 'friends', label: 'Friends', Icon: Users, hint: 'Who’s online, requests' },
  { view: 'party', label: 'Party', Icon: UsersThree, hint: 'Queue from your phone' },
  { view: 'mastery', label: 'Mastery', Icon: Medal, hint: 'Agent levels and rewards' },
  { view: 'hub', sub: 'leaderboard', label: 'Explore', Icon: Compass, hint: 'Leaderboard, agents, maps' },
  { view: 'lineups', label: 'Lineups', Icon: MapPin, hint: 'Blitz library and your own' },
  { view: 'replays', label: 'Replays', Icon: FilmStrip, hint: '2D replays of your matches' },
];

const STATUS: Record<AccountInfo['status'], string> = {
  ok: 'Signed in',
  pending: 'Checking…',
  recovering: 'Checking the sign-in…',
  offline: 'Riot can’t be reached right now',
  error: 'Riot asked for a new sign-in',
  expired: 'Sign in again',
};

/**
 * More: every other part of SexyVal as a grid of tiles, each saying something current when it can (owned skins,
 * checkpoints, friends online, the Estimated MMR) from data the app already has cached. The account sits on top;
 * Settings and the connection at the bottom.
 */
export function MoreScreen({ state, onOpen }: { state: AppState; onOpen: (v: View, sub?: string) => void }) {
  const [accounts, setAccounts] = useState<AccountInfo[]>([]);
  useEffect(() => {
    void api.rpc<AccountInfo[]>('accounts:list').then(setAccounts);
  }, [state]);
  const active = accounts.find((a) => a.active);
  const puuid = state.conn.puuid ?? '';
  // Cached answers only (enabled = false): More never makes Riot calls of its own.
  const progress = useRpc<ProgressionView>('progress:get', [], false);
  const friends = useRpc<{ friends: FriendView[] }>('hub:friends', [], false);
  const chip = useRpc<MmrChip>('mmr:chip', [puuid], false);
  const catalog = useCatalog();
  const owned = useOwned();
  const ownedSkins = useMemo(() => {
    const lv = ownedSets(owned).levels;
    return catalog.skins.filter((s) => s.levels.some((l) => lv.has(l.id))).length;
  }, [catalog.skins, owned]);

  const live: Partial<Record<string, string>> = {};
  if (ownedSkins) live.collection = `${ownedSkins.toLocaleString('en-US')} skins owned`;
  const t = progress.data?.dailyTicket;
  if (t) live.progress = `${t.milestones.filter((m) => m.progress >= m.target).length}/${t.milestones.length} checkpoints${progress.data?.battlepass ? ` · BP ${progress.data.battlepass.level}` : ''}`;
  if (friends.data && !savedAt(friends.data)) live['hub:friends'] = `${friends.data.friends.filter((f) => f.online).length} online now`;
  if (chip.data?.est) live.mmr = `≈ ${rankName(chip.data.est.name)}`;
  if (state.phase !== 'idle') live.party = state.phase === 'queue' ? 'In queue' : 'In a match';
  const others = accounts.filter((a) => !a.active).length;

  return (
    <div className="px-[var(--gutter)] pb-6">
      <Header title="More" />
      <button type="button" onClick={() => onOpen('settings', 'accounts')} className="press mt-1 flex w-full items-center gap-3 rounded-[22px] bg-[#0c0c0e] p-3.5 text-left ring-1 ring-inset ring-white/[0.07]">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white text-[18px] font-bold text-black">{(active?.name ?? state.conn.account ?? '?').slice(0, 1).toUpperCase()}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[16px] font-semibold text-ink">
            {active?.name ?? state.conn.account ?? 'Riot account'}
            {active?.tag && <span className="font-normal text-faint">#{active.tag}</span>}
          </span>
          <span className={cx('block truncate text-[13px]', !active || active.status === 'ok' ? 'text-muted' : 'text-warn')}>
            {active ? STATUS[active.status] : 'Signed in'}
            {active?.region ? ` · ${active.region.toUpperCase()}` : ''}
            {others ? ` · ${others} more account${others === 1 ? '' : 's'}` : ''}
          </span>
        </span>
        <span className="shrink-0 rounded-full bg-white/[0.08] px-3 py-1.5 text-[13px] font-medium text-ink">Accounts</span>
      </button>

      <div className="mt-3 grid grid-cols-2 gap-2.5">
        {DESTS.map((d) => {
          const key = d.sub === 'friends' ? 'hub:friends' : d.view;
          const line = live[key];
          return (
            <Tile key={`${d.view}:${d.sub ?? ''}`} Icon={d.Icon} label={d.label} line={line ?? d.hint} hot={!!line} onClick={() => onOpen(d.view, d.sub)}>
              {d.view === 'mmr' && chip.data?.est?.icon ? <Img src={img(chip.data.est.icon)} alt="" className="absolute right-3 top-3 h-7 w-7 opacity-90" /> : null}
            </Tile>
          );
        })}
      </div>

      <div className="mt-3 overflow-hidden rounded-[22px] bg-[#0c0c0e] ring-1 ring-inset ring-white/[0.07]">
        <button type="button" onClick={() => onOpen('settings')} className="press flex min-h-[58px] w-full items-center gap-3 px-4 text-left">
          <GearSix size={20} weight="fill" className="shrink-0 text-ink" />
          <span className="flex-1 text-[15px] font-medium text-ink">Settings</span>
          <CaretRight size={14} weight="bold" className="text-faint" />
        </button>
      </div>
      <Connection state={state} />
    </div>
  );
}

function Tile({ Icon, label, line, hot, onClick, children }: { Icon: ComponentType<IconProps>; label: string; line: string; hot: boolean; onClick: () => void; children?: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="press relative flex h-[112px] flex-col justify-between rounded-[22px] bg-[#0c0c0e] p-3.5 text-left ring-1 ring-inset ring-white/[0.07]">
      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/[0.08]">
        <Icon size={19} weight="fill" className="text-ink" />
      </span>
      {children}
      <span className="min-w-0">
        <span className="block truncate text-[15px] font-semibold text-ink">{label}</span>
        <span className={cx('block truncate text-[12px]', hot ? 'text-ink/75' : 'text-faint')}>{line}</span>
      </span>
    </button>
  );
}

function Connection({ state }: { state: AppState }) {
  const c = state.conn;
  const ok = c.status === 'connected';
  return (
    <p className="mt-4 flex items-center justify-center gap-2 text-[12px] text-faint">
      <span className={cx('h-1.5 w-1.5 rounded-full', ok ? 'bg-win' : c.status === 'error' ? 'bg-loss' : 'bg-warn')} />
      {ok ? 'Connected to Riot' : c.message || 'Connecting…'}
      {c.region ? ` · ${c.region.toUpperCase()}` : ''}
      {c.mock ? ' · mock server' : ''}
    </p>
  );
}
