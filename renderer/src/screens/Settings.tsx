import { CACHE_LIMITS } from '../../../shared/cacheStorage';
import type { CacheStats } from '../../../shared/savedViews';
import { onPhone } from '../lib/platform';
import { AccountSection } from './mobile/More';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { AppState, DebugDump, Settings, UpdateStatus } from '../../../shared/types';
import type { AccountInfo, OffersStatus } from '../../../shared/features';
import { api } from '../lib/api';
import { ago, cx, fmtBytes } from '../lib/format';
import { saveSettings, useSettings } from '../lib/store';
import { Panel, Segmented, Select, Toggle, showToast } from '../components/ui';
import { recheckAccount } from '../components/AccountSwitcher';
import { WarningCircle } from '../lib/icons';
import { forgetPages } from '../lib/careerPages';
import { clearCategory } from '../lib/rpcMemory';
import { clearRpcCache, Bar, BetaTag, Btn, Note, PageHeader } from '../components/kit';
import { BoostTab, StretchTab } from './SystemSettings';
import { DataRecoveryTab } from './DataRecovery';
import { NetworkTab, PerformanceTab } from './PhoenixSettings';
import { PlayerName } from '../components/PlayerName';

type Tab = 'general' | 'overlays' | 'accounts' | 'data' | 'network' | 'performance' | 'stretch' | 'boost' | 'debug';
const ALL_TABS: [Tab, ReactNode][] = [
  ['general', 'General'],
  ['overlays', 'Overlays'],
  ['accounts', 'Accounts'],
  ['data', 'Data & Recovery'],
  ['network', 'Network'],
  ['performance', 'Performance'],
  [
    'stretch',
    <span key="s" className="inline-flex items-center gap-1.5">
      Stretch <BetaTag />
    </span>,
  ],
  ['boost', 'Boost'],
  ['debug', 'Diagnostics'],
];
/** Performance, Stretch and Boost are about the Windows PC and the game on it: not on a phone. */
const TABS = ALL_TABS.filter(([t]) => !onPhone || !['overlays', 'performance', 'stretch', 'boost'].includes(t));

export function SettingsScreen({ state, initialTab }: { state: AppState | null; initialTab: Tab }) {
  const [tab, setTab] = useState<Tab>(initialTab);
  useEffect(() => setTab(initialTab), [initialTab]);
  return (
    <div className="mx-auto max-w-[1100px] px-6 xl:px-10 pb-20 pt-6 m:px-4 m:pt-2">
      <PageHeader title="Settings" />
      <Segmented value={tab} options={TABS} onChange={setTab} className="mb-8" />
      {tab === 'general' && <General state={state} />}
      {tab === 'overlays' && <Overlays />}
      {tab === 'accounts' && (onPhone ? <AccountSection /> : <Accounts state={state} />)}
      {tab === 'data' && <DataRecoveryTab />}
      {tab === 'network' && <NetworkTab />}
      {tab === 'performance' && <PerformanceTab />}
      {tab === 'stretch' && <StretchTab />}
      {tab === 'boost' && <BoostTab />}
      {tab === 'debug' && <Debug />}
    </div>
  );
}

function Group({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <h2 className="t-head mb-3 px-1 text-md text-ink">{title}</h2>
      <Panel className="divide-y divide-white/[0.06] px-6">{children}</Panel>
      {note && <p className="text-pretty mt-2.5 px-1 text-xs text-faint">{note}</p>}
    </section>
  );
}

const PLACE = onPhone ? 'this phone' : 'this PC';
const SYNCED = 5;

/** What SexyVal can download again, by category, with one size limit (core/savedApp.ts cache:info, cache:sync). */
function OfflineCache() {
  const [info, setInfo] = useState<CacheStats>();
  const [busy, setBusy] = useState<'read' | 'clear' | 'sync' | null>(null);
  const [message, setMessage] = useState<{ text: string; tone?: 'ok' | 'bad' } | null>(null);
  const update = async (clear?: string, limit?: number, sync = false) => {
    if (clear && !window.confirm(`Clear ${clear === 'all' ? 'all cached data' : clear.toLowerCase() + ' cache'} for all accounts? Saved accounts, settings and personal data stay on ${PLACE}.`)) return;
    setBusy(sync ? 'sync' : clear ? 'clear' : 'read');
    setMessage(null);
    try {
      if (sync) {
        const count = await api.rpc<number>('cache:sync');
        setMessage(count === SYNCED ? { text: 'Everything is up to date.', tone: 'ok' } : { text: `Refreshed ${count} of ${SYNCED} sources. The rest keep their saved copy; try again in a minute.`, tone: 'bad' });
      }
      const next = await api.rpc<CacheStats>('cache:info', clear, limit);
      setInfo(next);
      // Only what was cleared: a refresh or another limit leaves the screens you had open as they are.
      if (clear === 'all') clearRpcCache();
      else if (clear) clearCategory(clear);
      if (clear === 'all' || clear === 'Players' || clear === 'Matches') forgetPages();
      if (clear) {
        const kept = next.kept?.files ?? 0;
        const inUse = kept ? `${kept} file${kept === 1 ? ' is' : 's are'} in use` : 'Some files are in use';
        setMessage(next.kept?.bytes ? { text: `${clear === 'all' ? 'Cache' : clear} partly cleared. ${inUse} (${fmtBytes(next.kept.bytes)}). Close the skin or video that's open and clear again.`, tone: 'bad' } : { text: 'Cache cleared. Open screens may still show loaded data.', tone: 'ok' });
      }
    } catch {
      setMessage({ text: sync ? 'Could not refresh. Check your connection.' : 'Could not read cache storage.', tone: 'bad' });
    } finally {
      setBusy(null);
    }
  };
  useEffect(() => { void update(); }, []);
  const total = Object.values(info?.groups ?? {}).reduce((n, v) => n + v, 0);
  // A larger limit from an earlier version stays, and stays selectable.
  const sizes = [...new Set([...CACHE_LIMITS, ...(info ? [info.limitMb] : [])])].sort((a, b) => a - b);
  return (
    <Group title="Offline cache" note="All accounts share the limit. Half is reserved for videos, a quarter for images and a quarter for data. Your archive, match records, presets and Vault are kept separately.">
      <div className="py-4">
        <div className="mb-2 flex h-9 items-center justify-between text-sm">
          <span>{info ? `${fmtBytes(total)} used` : 'Checking…'}</span>
          {info && <Select value={String(info.limitMb)} options={sizes.map((m) => ({ value: String(m), label: fmtBytes(m * 1048576) }))} onChange={(v) => void update(undefined, Number(v))} align="right" width={onPhone ? 112 : 130} />}
        </div>
        <Bar value={total} max={(info?.limitMb ?? 1) * 1048576} />
        <p className="mt-2 text-xs text-muted">Last sync · {info?.synced ? new Date(info.synced).toLocaleString() : info ? 'No saved reads yet' : '…'}</p>
      </div>
      <div className={onPhone ? 'divide-y divide-white/[0.06]' : 'grid grid-cols-2 gap-x-6 py-2'}>
        {Object.entries(info?.groups ?? {}).sort(([ak, a], [bk, b]) => (onPhone ? ak.localeCompare(bk) : b - a)).map(([group, bytes]) => (
          <div key={group} className="flex h-10 items-center gap-2 text-sm">
            <span className="flex-1">{group}</span>
            <span className="num text-muted">{fmtBytes(bytes)}</span>
            <Btn size="sm" tone="ghost" title={'Clear ' + group} disabled={!!busy || !bytes} onClick={() => void update(group)}>Clear</Btn>
          </div>
        ))}
      </div>
      <div className="py-4">
        <div className="flex flex-wrap gap-2">
          <Btn size="sm" disabled={!!busy} onClick={() => void update(undefined, undefined, true)}>{busy === 'sync' ? 'Refreshing…' : 'Refresh now'}</Btn>
          <Btn size="sm" tone="danger" disabled={!!busy || !total} onClick={() => void update('all')}>Clear all cache</Btn>
        </div>
        <p role="status" className={cx('mt-2 text-xs', message?.tone === 'bad' ? 'text-warn' : message?.tone === 'ok' ? 'text-win' : 'text-muted')}>
          {busy === 'sync' ? 'Asking Riot for your profile, missions, loadout, store and collection…' : busy ? 'Checking…' : message?.text ?? 'Refresh your profile, missions, loadout, store and collection.'}
        </p>
      </div>
    </Group>
  );
}

function Row({ title, hint, children }: { title: string; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-8 py-3.5 m:flex-col m:items-stretch m:gap-2.5">
      <div className="min-w-0">
        <div className="text-base text-ink">{title}</div>
        {hint && <div className="mt-0.5 text-sm text-muted">{hint}</div>}
      </div>
      {children != null && <div className="shrink-0">{children}</div>}
    </div>
  );
}

function Info({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 py-3">
      <span className="text-sm text-muted">{k}</span>
      <span className="num truncate text-sm text-ink">{v ?? '–'}</span>
    </div>
  );
}

const ICONS: { id: Settings['appIcon']; label: string; tile: string; glyph: string }[] = [
  { id: 'mono', label: 'White', tile: '#f5f5f7', glyph: '#000' },
  { id: 'red', label: 'Ember', tile: '#ff453a', glyph: '#fff' },
  { id: 'teal', label: 'Mint', tile: '#5ad8c6', glyph: '#000' },
  { id: 'gold', label: 'Amber', tile: '#ffd60a', glyph: '#000' },
];

const UPDATE_LABEL: Record<UpdateStatus['state'], string> = {
  idle: 'Not checked yet',
  checking: 'Checking…',
  'up-to-date': "You're on the latest version",
  available: 'Update available',
  downloading: 'Downloading update…',
  // Android installs only on a tap (and asks to confirm); desktop waits for a quiet moment.
  downloaded: onPhone ? 'Update ready to install' : 'Update ready — installing at the next quiet moment',
  error: 'Update check failed',
};

function Updates({ s, set }: { s: Settings; set: (patch: Partial<Settings>) => void }) {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  useEffect(() => {
    void api.rpc<UpdateStatus>('update:status').then(setStatus);
    return api.on<UpdateStatus>('update', setStatus);
  }, []);
  if (!status) return null;
  if (status.portable) {
    return (
      <Group title="Updates">
        <Info k="Version" v={status.currentVersion} />
        <Row title={onPhone ? 'Debug build' : 'Portable build'} hint="This build can't update itself.">
          <Btn size="sm" tone="ghost" onClick={() => void api.rpc('update:openReleases')}>
            New version on GitHub
          </Btn>
        </Row>
      </Group>
    );
  }
  const canUpdate = status.state === 'downloaded' || (onPhone && status.state === 'available');
  return (
    <Group title="Updates">
      {onPhone ? (
        <Toggle checked={s.autoUpdate} onChange={(v) => set({ autoUpdate: v })} label="Download updates automatically" hint="New versions download in the background. You tap Update now, and Android asks you to confirm." />
      ) : (
        <Toggle checked={s.autoUpdate} onChange={(v) => set({ autoUpdate: v })} label="Install updates automatically" hint="Downloads in the background and installs itself the next time you're away, with no prompts." />
      )}
      <Row
        title="Version"
        hint={
          <>
            {status.currentVersion}
            {status.availableVersion && status.availableVersion !== status.currentVersion ? ` → ${status.availableVersion}` : ''} · {UPDATE_LABEL[status.state]}
            {status.state === 'downloading' && status.progressPercent != null ? ` (${status.progressPercent}%)` : ''}
            {status.lastCheckedAt ? ` · checked ${ago(status.lastCheckedAt)}` : ''}
            {onPhone && status.error ? <span className="mt-1 block text-warn">{status.error}</span> : null}
          </>
        }
      >
        <div className="flex items-center gap-2">
          {canUpdate && (
            <Btn size="sm" onClick={() => void api.rpc('update:install')}>
              Update now
            </Btn>
          )}
          <Btn size="sm" tone="ghost" disabled={status.state === 'checking' || status.state === 'downloading'} onClick={() => void api.rpc('update:check')}>
            Check now
          </Btn>
        </div>
      </Row>
    </Group>
  );
}

type NotifyPermission = 'granted' | 'prompt' | 'denied';

/** Android: the app's switch plus Android's own permission (asked on 13+, or off in Android's settings). */
function PhoneNotifications({ on, set }: { on: boolean; set: (patch: Partial<Settings>) => void }) {
  const [perm, setPerm] = useState<NotifyPermission | null>(null);
  const refresh = () => void api.rpc<NotifyPermission>('notify:permission').then(setPerm).catch(() => undefined);
  useEffect(() => {
    refresh();
    // Coming back from Android's settings page.
    const vis = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', vis);
    return () => document.removeEventListener('visibilitychange', vis);
  }, []);
  const turnOn = async () => {
    const p = await api.rpc<NotifyPermission>('notify:request').catch(() => null);
    if (p) setPerm(p);
    if (p === 'denied') await api.rpc('notify:openSettings').catch(() => undefined);
  };
  return (
    <>
      <Toggle
        checked={on}
        onChange={(v) => {
          set({ notifications: v });
          if (v && perm !== 'granted') void turnOn();
        }}
        label="Notifications"
        hint="A skin on your watchlist is in your store, a new bundle is out, a friend you watch comes online, or an update is ready."
      />
      {on && perm && perm !== 'granted' && (
        <Row title="Android has them turned off" hint={perm === 'prompt' ? 'Android asks once.' : "Turn them on in Android's settings for SexyVal."}>
          <Btn size="sm" tone="ghost" onClick={() => void turnOn()}>
            {perm === 'prompt' ? 'Allow' : 'Open settings'}
          </Btn>
        </Row>
      )}
    </>
  );
}

/** Always-on-top windows over the PC game (a phone gets notifications instead). */
function Overlays() {
  const s = useSettings();
  const [displays, setDisplays] = useState<{ id: number; label: string }[]>([]);
  const [displayMode, setDisplayMode] = useState<string | null>(null);
  useEffect(() => {
    void api.rpc<{ id: number; label: string }[]>('overlay:displays').then(setDisplays);
    void api.rpc<string | null>('overlay:displayMode').then(setDisplayMode);
  }, []);
  const set = (patch: Partial<Settings>) => void saveSettings(patch);
  if (!s) return null;
  return (
    <div className="settings-cols">
      <Group title="Agent select overlay" note="A small always-on-top window, nothing more: no injection, no memory reading, no screen capture. It never takes focus and clicks pass through it. It shows only the map and your starting side, only during agent select.">
        {displayMode === 'fullscreen' && s.overlayEnabled && (
          <div data-fullscreen-note className="flex items-start gap-2.5 py-3.5 text-sm">
            <WarningCircle size={18} weight="fill" className="mt-0.5 shrink-0 text-warn" />
            <span className="text-ink/90">
              Valorant is in Fullscreen. Switch Display Mode to <span className="text-ink">Windowed Fullscreen</span> to see the overlay.
            </span>
          </div>
        )}
        <Toggle
          checked={s.overlayEnabled}
          onChange={(v) => set({ overlayEnabled: v })}
          label="Show map and side over the game"
          hint="Works with Valorant in Windowed or Windowed Fullscreen. Windows can’t draw anything over exclusive Fullscreen."
        />
        <Toggle checked={s.overlayMatchFound} onChange={(v) => set({ overlayMatchFound: v })} label="Match found" hint="Pop up the moment your queue finds a match, before the map is known." />
        <Row title="Position">
          <Select
            value={s.overlayPosition}
            onChange={(v) => set({ overlayPosition: v })}
            options={[
              { value: 'top-center', label: 'Top center' },
              { value: 'top-left', label: 'Top left' },
              { value: 'top-right', label: 'Top right' },
            ]}
            align="right"
            width={190}
          />
        </Row>
        <Row title="Size">
          <Select value={s.overlayScale} onChange={(v) => set({ overlayScale: v })} options={[{ value: 'small', label: 'Small' }, { value: 'medium', label: 'Medium' }]} align="right" width={190} />
        </Row>
        {displays.length > 1 && (
          <Row title="Display">
            <Select
              value={String(s.overlayDisplay ?? '')}
              onChange={(v) => set({ overlayDisplay: v ? Number(v) : null })}
              options={[{ value: '', label: 'Primary display' }, ...displays.map((d) => ({ value: String(d.id), label: d.label }))]}
              align="right"
              width={280}
            />
          </Row>
        )}
      </Group>

      <Group title="Ranks overlay" note="Ranks and peaks over the game, in the same kind of window as the map overlay. It uses the ranks SexyVal already loads for Live, and shows names because Valorant’s own rows can’t be matched to players.">
        <Toggle
          checked={s.overlayRanks}
          onChange={(v) => set({ overlayRanks: v })}
          label="Ranks in agent select and on the loading screen"
          hint="Your team’s ranks next to their cards in agent select, then the enemy team’s ranks and peaks under VS while the match loads."
        />
        <Toggle
          checked={s.overlayTab}
          onChange={(v) => set({ overlayTab: v })}
          label="Hold Tab for ranks"
          hint="While you hold Tab in a match, both teams’ ranks and peaks show next to the scoreboard. SexyVal only checks whether Tab is held while Valorant is in front, and only during a match; the game still gets the key."
        />
      </Group>
    </div>
  );
}

function General({ state }: { state: AppState | null }) {
  const s = useSettings();
  const [mock, setMock] = useState(false);
  useEffect(() => {
    void api.isMock().then(setMock);
  }, []);
  const set = (patch: Partial<Settings>) => void saveSettings(patch);
  const c = state?.conn;
  if (!s) return null;
  return (
    <div className={onPhone ? 'grid grid-cols-1 gap-y-8' : 'settings-cols'}>
      <Group title="App">
        {!onPhone && (
          <>
            <Toggle checked={s.launchAtStartup} onChange={(v) => set({ launchAtStartup: v })} label="Launch at startup" hint="Start SexyVal when you sign in to Windows (installed build only)." />
            <Toggle checked={s.closeToTray} onChange={(v) => set({ closeToTray: v })} label="Close to tray" hint="Closing the window keeps SexyVal running in the tray." />
          </>
        )}
        {onPhone ? (
          <>
            <PhoneNotifications on={s.notifications} set={set} />
            <Toggle
              checked={s.liveWatch}
              onChange={(v) => set({ liveWatch: v })}
              label="Live watch"
              hint="Get the map and starting side (ATK or DEF) for Competitive matches even with the app closed. A quiet notification stays visible while watching. Live watch stops 15 minutes after Valorant closes."
            />
            <Toggle checked={s.dataSaver} onChange={(v) => set({ dataSaver: v })} label="Data saver" hint="No skin videos and nothing loaded ahead of time. Animations are kept to a minimum." />
          </>
        ) : (
          <Toggle checked={s.notifications} onChange={(v) => set({ notifications: v })} label="Windows notifications" hint="A skin on your watchlist shows up in your store, or a session expires." />
        )}
      </Group>

      <Updates s={s} set={set} />


      <OfflineCache />
      <Group title="Skin videos" note="Videos are 1080p and range from about 3 to 150 MB. They stream while you watch; caching keeps the ones you play so they start instantly next time.">
        <Toggle checked={s.soundOn} onChange={(v) => set({ soundOn: v })} label="Play with sound" hint="Skin videos in the detail view start with their weapon audio." />
        {/* Hover previews and the video cache are desktop features. */}
        {!onPhone && (
          <>
        <Toggle checked={s.hoverPreviews} onChange={(v) => set({ hoverPreviews: v })} label="Hover previews" hint="Point at a skin to play its highest level, muted. While Valorant runs this works only with SexyVal in front." />
        <Toggle checked={s.cacheVideos} onChange={(v) => set({ cacheVideos: v })} label="Keep watched videos on this PC" hint="A clip you open, or keep pointing at, is saved in full once and plays without a connection afterwards." />
        <Toggle checked={s.dataSaver} onChange={(v) => set({ dataSaver: v })} label="Data saver" hint="No hover previews, videos wait for you to press play, and nothing is saved in the background." />
          </>
        )}
      </Group>

      {onPhone && (
        <Group title="Store history" note="Your stores are kept on this phone only. The background check signs in with your saved Riot sign-in, like the Store widget, and fetches only your store.">
          <Toggle
            checked={s.backgroundStore}
            onChange={(v) => set({ backgroundStore: v })}
            label="Save stores in the background"
            hint="A few minutes after each daily reset, SexyVal fetches your new store even when the app is closed, so Store › History has every day."
          />
        </Group>
      )}

      <Group title="Live and history">
        <Row title="Live poll rate" hint="How often the menus and running matches are checked. Queue and agent select are checked every second.">
          <Select value={String(s.pollMs)} onChange={(v) => set({ pollMs: Number(v) })} options={[3000, 5000, 8000, 12000].map((v) => ({ value: String(v), label: `Every ${v / 1000} seconds` }))} align="right" width={190} />
        </Row>
        <Row title="History queue" hint="What Career and other players’ match history open on.">
          <Select
            value={s.historyQueue || 'competitive'}
            onChange={(v) => set({ historyQueue: v })}
            options={[['competitive', 'Competitive'], ['all', 'All queues'], ['unrated', 'Unrated'], ['swiftplay', 'Swiftplay'], ['deathmatch', 'Deathmatch'], ['premier', 'Premier']].map(([value, label]) => ({ value, label }))}
            align="right"
            width={190}
          />
        </Row>
        <Row title="Platform" hint="Only changes a request header. PC is the verified value.">
          <Select value={s.platformType} onChange={(v) => set({ platformType: v as Settings['platformType'] })} options={[{ value: 'PC', label: 'PC' }, { value: 'xbox', label: 'Xbox (untested)' }, { value: 'playstation', label: 'PlayStation (untested)' }]} align="right" width={190} />
        </Row>
      </Group>

      {/* The icon picker sets the Windows taskbar and tray icon (the Android launcher icon comes later). */}
      {!onPhone && (
      <Group title="Appearance">
        <Row title="App icon" hint="Shown in the taskbar and tray.">
          <div className="flex gap-2.5">
            {ICONS.map((i) => (
              <button
                key={i.id}
                onClick={() => set({ appIcon: i.id })}
                aria-label={`${i.label} icon`}
                aria-pressed={s.appIcon === i.id}
                title={i.label}
                className={cx('press flex h-10 w-10 items-center justify-center rounded-[13px] transition-shadow', s.appIcon === i.id ? 'ring-2 ring-white ring-offset-2 ring-offset-[#0b0b0d]' : 'ring-1 ring-white/10 hover:ring-white/30')}
                style={{ background: i.tile }}
              >
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke={i.glyph} strokeWidth="3.2" strokeLinecap="round" aria-hidden>
                  <path d="M18 18 6 6M17.5 7.5h-6M12.5 16.5h-6" />
                </svg>
              </button>
            ))}
          </div>
        </Row>
      </Group>
      )}

      <Group title="Riot connection">
        {!onPhone && <Info k="Riot Client" v={c?.riotClient === 'up' ? 'Running' : 'Not running'} />}
        <Info k="Valorant" v={c?.valorant ? (onPhone ? 'Open on your PC' : 'Running') : 'Closed'} />
        {!onPhone && <Info k="Instant updates" v={c?.events === 'connected' ? 'Connected' : c?.events === 'connecting' ? 'Connecting…' : 'Off (polling)'} />}
        <Info k="Token source" v={c?.tokenSource === 'riot-client' ? 'Riot Client' : c?.tokenSource === 'signin' ? `Signed in (${c.account ?? '?'})` : 'None'} />
        <Info k="Region" v={c?.region ? `${c.region} / ${c.shard}` : undefined} />
        <Info k="Game version" v={c?.version} />
        <Info k="Account ID" v={c?.puuid ? `${c.puuid.slice(0, 8)}…` : undefined} />
      </Group>

      {mock && (
        <Group title="Mock mode" note="You are running against the built-in fake Riot server. Pick a scenario to drive it.">
          <div className="flex flex-wrap gap-2 py-4">
            {(['auto', 'offline', 'noval', 'idle', 'queue', 'pregame', 'ingame'] as const).map((p) => (
              <Btn key={p} size="sm" onClick={() => void api.mockSetPhase(p)}>
                {p === 'noval' ? 'Valorant closed' : p === 'offline' ? 'Client closed' : p}
              </Btn>
            ))}
          </div>
        </Group>
      )}

      <p className="text-pretty col-span-2 max-w-3xl m:col-span-1 px-1 text-xs text-faint">
        {onPhone
          ? 'Personal, unofficial tool. Not affiliated with Riot Games. It never touches the game: no agent locking, no gameplay automation; party, queue and loadout changes only happen when you press a button. Riot tokens stay in memory; your sign-in is encrypted on this phone.'
          : 'Personal, unofficial tool. Not affiliated with Riot Games. The only overlay is the optional agent-select pill with the map and your starting side (a plain always-on-top window). No agent locking, no gameplay automation: party, queue and loadout changes only happen when you press a button. Tokens stay in memory in the main process.'}
      </p>
    </div>
  );
}

function Accounts({ state }: { state: AppState | null }) {
  const [list, setList] = useState<AccountInfo[]>([]);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    void api.rpc<AccountInfo[]>('accounts:list').then(setList);
    return api.on<AccountInfo[]>('accounts', setList);
  }, []);
  const c = state?.conn;
  return (
    <div className="flex max-w-[820px] flex-col gap-8">
      <Note>
        <span className="text-ink">This is an unofficial login flow.</span> “Sign in with Riot” opens Riot’s own login page and SexyVal never sees your password; it reads the token from the redirect. Riot can change the flow or show captchas at any time. Cookies stay in a private per-account browser partition and tokens are kept in memory only.
      </Note>
      <Group title="Token source">
        <Row title={c?.tokenSource === 'riot-client' ? 'Riot Client' : c?.tokenSource === 'signin' ? 'Signed-in session' : 'None'} hint={c?.tokenSource === 'riot-client' ? 'Preferred while the Riot Client runs (unless you pin an account below).' : c?.tokenSource === 'signin' ? c.account : 'Start the Riot Client or sign in.'}>
          <Btn
            tone="primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await api.rpc('accounts:add');
              setBusy(false);
              setList(await api.rpc('accounts:list'));
            }}
          >
            {busy ? 'Waiting for login…' : 'Add a Riot account'}
          </Btn>
        </Row>
        <Row title="Check for an account change" hint="Switched accounts in the Riot Client? This asks the client who is signed in now and reloads your store and collection. SexyVal also checks on its own every few seconds.">
          <Btn
            disabled={checking}
            onClick={async () => {
              setChecking(true);
              await recheckAccount();
              setChecking(false);
              setList(await api.rpc('accounts:list'));
            }}
          >
            {checking ? 'Checking…' : 'Check now'}
          </Btn>
        </Row>
      </Group>
      <PriceSource />
      <section>
        <h2 className="t-head mb-3 px-1 text-md">Signed-in accounts</h2>
        <Panel className="divide-y divide-white/[0.06]">
          {list.map((a) => (
            <div key={a.id} className="flex items-center gap-4 px-6 py-4">
              <span className={cx('h-2.5 w-2.5 rounded-full', a.status === 'ok' ? 'bg-win' : a.status === 'expired' ? 'bg-loss' : a.status === 'error' || a.status === 'offline' ? 'bg-warn' : 'bg-faint', a.status === 'recovering' && 'pulse-dot')} />
              <div className="min-w-0 flex-1">
                <div className="text-base">
                  <PlayerName name={a.name} tag={a.tag} fallback="Account" />
                  {state?.conn.puuid && a.puuid === state.conn.puuid ? (
                    <span className="ml-2 rounded-full bg-white/[0.12] px-2 py-0.5 text-2xs font-semibold text-ink">Showing</span>
                  ) : (
                    a.active && <span className="ml-2 rounded-full bg-white/[0.06] px-2 py-0.5 text-2xs font-semibold text-muted">Active</span>
                  )}
                </div>
                <div className="text-sm text-muted">
                  {a.region?.toUpperCase() ?? 'Region not known yet'} · {ACCOUNT_STATE[a.status]}
                  {a.retryAt && a.status !== 'expired' ? ` · next try ${new Date(a.retryAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}` : ''}
                  {a.error && a.status !== 'ok' ? ` · ${a.error}` : ''}
                </div>
              </div>
              {!(a.active && state?.conn.puuid === a.puuid) && a.status !== 'expired' && (
                <Btn size="sm" onClick={() => void api.rpc('accounts:use', a.id).then(() => api.rpc<AccountInfo[]>('accounts:list').then(setList)).catch((e) => showToast(String((e as Error).message ?? e), 'error'))}>
                  Show this account
                </Btn>
              )}
              {(a.status === 'offline' || a.status === 'error') && (
                <Btn size="sm" onClick={() => void api.rpc('accounts:retry', a.id)}>
                  Retry now
                </Btn>
              )}
              {(a.status === 'expired' || a.suggestSignIn) && (
                <Btn size="sm" tone={a.status === 'expired' ? 'primary' : undefined} onClick={() => void api.rpc('accounts:signInAgain', a.id)}>
                  Sign in again
                </Btn>
              )}
              <Btn size="sm" tone="danger" onClick={() => window.confirm(`Remove ${a.name ?? 'this account'}? Its saved login is deleted; you can sign in again later.`) && void api.rpc('accounts:remove', a.id)}>
                Remove
              </Btn>
            </div>
          ))}
          {!list.length && <div className="px-6 py-5 text-sm text-muted">No signed-in accounts. The Riot Client is used while it is running.</div>}
        </Panel>
        <AccountMode />
        <p className="mt-2.5 px-1 text-xs text-faint">Sessions refresh silently about every 50 minutes. If Riot can’t be reached, errors or shows a check page, the account is kept and retried. Only Riot’s own login page, three times in a row and hours apart, asks you to sign in again, and nothing you saved is lost.</p>
      </section>
    </div>
  );
}

const ACCOUNT_STATE: Record<AccountInfo['status'], string> = {
  ok: 'Signed in',
  pending: 'Ready',
  recovering: 'Reconnecting…',
  offline: 'Riot unreachable, kept',
  expired: 'Needs a new login',
  error: 'Riot returned an error',
};

function AccountMode() {
  const s = useSettings();
  if (!s) return null;
  return (
    <div className="mt-4 flex items-center justify-between gap-6 rounded-[20px] bg-surface px-6 py-4 ring-1 ring-inset ring-white/[0.07]">
      <div className="min-w-0">
        <div className="text-sm font-medium text-ink">Which account SexyVal shows</div>
        <div className="text-xs text-muted">
          {s.accountMode === 'pinned'
            ? 'Pinned: the Active saved account above, even while the Riot Client runs another one. Live and friends still follow the Riot Client. “Show this account” pins it.'
            : 'Follow: whoever is signed in to the Riot Client (switches are picked up within seconds). The Active saved account is used when the client is closed.'}
        </div>
      </div>
      <Segmented<'follow' | 'pinned'> size="sm" value={s.accountMode ?? 'follow'} onChange={(v) => void saveSettings({ accountMode: v })} options={[['follow', 'Follow client'], ['pinned', 'Pinned']]} />
    </div>
  );
}

const OFFER_STATE: Record<OffersStatus['state'], string> = {
  'no-key': 'No key: prices come from your store and the bundled price list.',
  loading: 'Checking…',
  ok: 'Connected',
  'bad-key': 'HenrikDev rejected this key.',
  removed: 'HenrikDev reports that Riot removed store offers. Prices come from your store and the bundled price list.',
  'rate-limited': 'Rate limited; SexyVal tries again later.',
  error: 'Could not reach HenrikDev.',
};

/** HenrikDev key. The saved key never comes back to this page: only "set, ending in …". */
function PriceSource() {
  const s = useSettings();
  const [draft, setDraft] = useState('');
  const [status, setStatus] = useState<OffersStatus | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void api.rpc<OffersStatus>('offers:status').then(setStatus);
  }, [s?.henrikKey]);
  // A fetch started elsewhere (key saved, game update): follow it until it settles.
  useEffect(() => {
    if (status?.state !== 'loading') return;
    const t = setInterval(() => void api.rpc<OffersStatus>('offers:status').then(setStatus), 800);
    return () => clearInterval(t);
  }, [status?.state]);
  const save = async (key: string) => {
    setBusy(true);
    await saveSettings({ henrikKey: key });
    setDraft('');
    setStatus(await api.rpc<OffersStatus>('offers:refresh'));
    setBusy(false);
  };
  const has = !!s?.henrikKey;
  const cov = status?.coverage;
  return (
    <Group
      title="Price source"
      note={
        <>
          Prices come from your own store first, then the HenrikDev store offers list (needs a key; unofficial, third party, free at api.henrikdev.xyz), then the price list bundled with SexyVal. Skins newer than all of these show an approximate price (≈) until they appear in your store. The key also names skins released after valorant-api.com's last update (from Riot's content list). The key is stored in settings.json on this PC, sent only to api.henrikdev.xyz and never logged.
        </>
      }
    >
      <Row title="HenrikDev API key" hint={has ? `Saved, ending in ${s!.henrikKey.slice(-4)}` : 'Not set'}>
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.trim()) void save(draft.trim());
          }}
        >
          <input
            data-henrik-key
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={has ? 'Replace key' : 'HDEV-…'}
            className="field w-[220px]"
            aria-label="HenrikDev API key"
          />
          <Btn type="submit" size="sm" tone="primary" disabled={busy || !draft.trim()}>
            Save
          </Btn>
          {has && (
            <Btn size="sm" tone="ghost" disabled={busy} onClick={() => void save('')}>
              Remove
            </Btn>
          )}
        </form>
      </Row>
      <Row
        title="Store offers"
        hint={
          <span className={cx(status?.state === 'bad-key' || status?.state === 'error' ? 'text-loss' : status?.state === 'removed' || status?.state === 'rate-limited' ? 'text-warn' : '')}>
            {status ? OFFER_STATE[status.state] : '…'}
            {cov ? ` · ${cov.priced.toLocaleString('en-US')} of ${cov.total.toLocaleString('en-US')} store skins priced` : ''}
            {status?.fetchedAt ? ` · fetched ${ago(status.fetchedAt)}` : ''}
          </span>
        }
      >
        {has && (
          <Btn size="sm" disabled={busy || status?.state === 'loading'} onClick={async () => setStatus(await api.rpc<OffersStatus>('offers:refresh'))}>
            Check now
          </Btn>
        )}
      </Row>
    </Group>
  );
}

function Debug() {
  const [d, setD] = useState<DebugDump | null>(null);
  const [key, setKey] = useState<string>('pregameMatch');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const load = () => void api.getDebug().then(setD);
    load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, []);
  const keys = useMemo(() => Object.keys(d?.raw ?? {}).sort(), [d]);
  const active = d?.raw[key] ?? (keys[0] ? d?.raw[keys[0]] : undefined);
  const activeKey = d?.raw[key] ? key : keys[0];
  const text = active ? JSON.stringify(active.data, null, 2) : '';
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      /* clipboard unavailable */
    }
  };
  const unknown = Object.entries(d?.unknownKeys ?? {}).filter(([, v]) => v.length);
  return (
    <div className="flex flex-col gap-6">
      <Panel className="px-6 py-4">
        <h3 className="t-head text-md">Fields we do not parse yet</h3>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {unknown.length ? (
            unknown.flatMap(([k, v]) =>
              v.map((f) => (
                <span key={k + f} className="rounded-full bg-warn/[0.12] px-2.5 py-1 font-mono text-2xs text-warn">
                  {k}.{f}
                </span>
              )),
            )
          ) : (
            <span className="text-sm text-muted">None seen yet. Enter agent select to capture the pregame JSON.</span>
          )}
        </div>
      </Panel>
      <div className="grid grid-cols-[210px_1fr] gap-6 m:grid-cols-1 m:gap-3">
        <Panel className="max-h-[520px] overflow-y-auto p-2">
          {keys.length ? (
            keys.map((k) => (
              <button key={k} onClick={() => setKey(k)} className={cx('block w-full truncate rounded-xl px-3 py-2 text-left text-sm transition-colors', activeKey === k ? 'bg-white/[0.1] text-ink' : 'text-muted hover:text-ink')}>
                {k}
              </button>
            ))
          ) : (
            <div className="px-3 py-3 text-sm text-muted">No responses captured.</div>
          )}
        </Panel>
        <Panel className="min-w-0">
          <div className="flex items-center justify-between px-5 py-3">
            <span className="text-xs text-muted">
              {activeKey ?? '—'} {active && <span className="text-faint">· {ago(active.at)} · tokens redacted</span>}
            </span>
            <Btn size="sm" tone="ghost" onClick={() => void copy()}>
              {copied ? 'Copied' : 'Copy'}
            </Btn>
          </div>
          <pre className="max-h-[420px] select-text overflow-auto whitespace-pre px-5 pb-5 font-mono text-2xs leading-relaxed text-ink/85">{text || '—'}</pre>
        </Panel>
      </div>
      <Panel>
        <h3 className="t-head px-5 pb-1 pt-4 text-md">Log</h3>
        <pre className="max-h-[220px] select-text overflow-auto whitespace-pre-wrap px-5 pb-5 font-mono text-2xs leading-relaxed text-muted">{(d?.logs ?? []).slice(-120).join('\n')}</pre>
      </Panel>
    </div>
  );
}
