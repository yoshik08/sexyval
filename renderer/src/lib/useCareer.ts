// Career's data, for the desktop screen (screens/Profiles.tsx) and the phone's (mobile/CareerScreen.tsx): one player and
// queue, filled in while Riot answers, and the older pages below it. What each answer does to the list is decided in
// shared/career.ts; this file only asks, listens and retries.
import { useCallback, useEffect, useRef, useState } from 'react';
import { applyAnswer, applyLate, applyPage, applyPart, sameRows } from '../../../shared/career';
import type { CareerRow, ProfileView } from '../../../shared/features';
import { mergeMatchPages, pageRetryDelay, shouldLoadMore, type ProfilePage } from '../../../shared/last5';
import { mergeProfile, type SeenProfile } from '../../../shared/savedViews';
import { act, peek } from '../components/kit';
import { api } from './api';
import { pagesOf, rememberPages } from './careerPages';
import { keep, recall } from './screenMemory';
import { onWake } from './wake';

/** 'profile-part' and 'profile-late' (core/app.ts): what is known so far, while loading and after the deadline. */
interface Part {
  query: string;
  owner?: string;
  queue: string;
  view: ProfileView;
}
/** 'profile-page': an older page's rows as they arrive. */
interface PagePart {
  puuid: string;
  queue: string;
  start: number;
  matches: CareerRow[];
}

/** Riot has said nothing for this long: Career says so and offers to ask again. */
const SLOW_MS = 6000;
/** Refreshes tried by itself when Riot left something out: 8, 16, 24 s apart. */
const MAX_RETRIES = 3;
/** Failed older pages in a row before Career waits for a click. */
const MAX_PAGE_FAILURES = 4;
/** Older pages read in a row without one row passing the filters: then it asks before reading on. */
const MAX_EMPTY_PAGES = 3;

export type CareerUpdate = (fn: (s: SeenProfile | null) => SeenProfile | null) => void;

/**
 * Loads one player and queue: what was on screen last time, then the saved copy, then Riot. Rows are kept per account,
 * player and queue (`key`), so nothing of one can show under another; a queue change keeps the header and swaps the rows.
 */
export function useCareer(owner: string | undefined, target: string, queue: string, connected: boolean, /** The phone's Career tab stays open under another player's screen: it never says that it is the one on screen. */ behind = false) {
  const key = `${owner}|career|${target.toLowerCase()}|${queue}`;
  const who = `${owner}|${target.toLowerCase()}`;
  const [state, setState] = useState<{ key: string; seen: SeenProfile | null }>(() => ({ key, seen: recall<SeenProfile>(key) ?? null }));
  const seen = state.key === key ? state.seen : (recall<SeenProfile>(key) ?? null);
  // The header (name, rank, card) is the player's, whatever the queue: it stays while the new queue's rows load.
  const header = useRef<{ who: string; view: ProfileView | null }>({ who, view: seen?.profile ?? null });
  if (header.current.who !== who) header.current = { who, view: null };
  if (seen) header.current.view = seen.profile;
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [slow, setSlow] = useState(false);
  const request = useRef(0);
  const busy = useRef(false);
  const retries = useRef(0);
  const [retryAt, setRetryAt] = useState<number | null>(null);
  const now = useRef(key);
  now.current = key;

  const update = useCallback<CareerUpdate>(
    (fn) =>
      setState((s) => {
        const next = fn(s.key === key ? s.seen : (recall<SeenProfile>(key) ?? null));
        if (next) keep(key, next);
        return { key, seen: next };
      }),
    [key],
  );

  /** After a restart: the older pages that were loaded, from this device, once the first page is seen to join up with them. */
  const deeper = useCallback(
    async (first: ProfileView) => {
      const pages = pagesOf(`${owner}|${first.puuid}|${queue}`);
      const shown = recall<SeenProfile>(key);
      if (!pages || !shown || shown.profile.puuid !== first.puuid || pages.ids.length <= shown.profile.matches.length) return;
      const have = new Set(shown.profile.matches.map((m) => m.matchId));
      if (!pages.ids.some((id) => have.has(id))) return;
      const wanted = pages.ids.filter((id) => !have.has(id));
      const r = await act<CareerRow[]>('profile:known', first.puuid, wanted);
      // One line short (the cache was cleared) and the list would have a hole: it loads page by page instead.
      if (now.current !== key || !r.ok || r.data.length !== wanted.length) return;
      update((s) => {
        if (!s || s.profile.puuid !== first.puuid || (s.cursor?.nextIndex ?? 0) >= pages.cursor.nextIndex) return s;
        return { profile: { ...s.profile, matches: mergeMatchPages(s.profile.matches, r.data) }, cursor: pages.cursor };
      });
    },
    [key, owner, queue, update],
  );

  const load = useCallback(
    async (force = false) => {
      if (!target) return;
      const id = ++request.current;
      const current = () => request.current === id && now.current === key;
      busy.current = true;
      setLoading(true);
      setErr(null);
      setRetryAt(null);
      // Says who is on screen, so matches the last player still waits for are dropped, and learns their id.
      let puuid: string | null = null;
      if (!behind) void act<string | null>('profile:viewing', target, queue).then((r) => (puuid = r.ok ? r.data : null));
      if (!recall<SeenProfile>(key)?.profile.matches.length) {
        const hit = await peek<ProfileView>('profile:get', target, queue);
        if (!current()) return;
        if (hit) {
          update((s) => (s?.profile.matches.length ? s : { profile: hit, cursor: hit.historyCursor }));
          void deeper(hit);
        } else if (!header.current.view?.rank)
          void act<ProfileView>('profile:header', target).then((r) => {
            if (current() && r.ok) update((s) => (s ? (s.profile.puuid === r.data.puuid ? { ...s, profile: mergeProfile(r.data, s.profile) } : s) : { profile: r.data }));
          });
      }
      const off = api.on<Part>('profile-part', (p) => {
        if (!current() || p.queue !== queue) return;
        if (p.query.toLowerCase() !== target.toLowerCase() && p.view.puuid !== (puuid ?? target.toLowerCase())) return;
        update((s) => applyPart(s, p.view));
      });
      const r = force ? await act<ProfileView>('cache:refresh', 'profile:get', target, queue) : await act<ProfileView>('profile:get', target, queue);
      off();
      if (!current()) return;
      busy.current = false;
      setLoading(false);
      let missing: boolean;
      if (r.ok) {
        update((s) => applyAnswer(s, r.data));
        if (!r.data.matchesLoading) void deeper(r.data);
        missing = r.data.matchesLoading || !!r.data.missing || !!r.data.refreshFailed;
      } else {
        setErr(r.error);
        missing = true;
      }
      if (!missing) retries.current = 0;
      else if (retries.current < MAX_RETRIES) setRetryAt(Date.now() + 8000 * ++retries.current);
    },
    [key, target, queue, update, deeper, behind],
  );

  useEffect(() => {
    retries.current = 0;
    void load();
    const again = () => void load();
    const offWake = onWake(again);
    const offExpired = api.on('cache:expired', again);
    const asked = request;
    return () => {
      asked.current++;
      offWake();
      offExpired();
    };
  }, [load]);

  // Answers after the deadline still fill the player, queue and account on screen; they never replace anything.
  const shown = seen?.profile.puuid;
  useEffect(
    () =>
      api.on<Part>('profile-late', (p) => {
        if (p.owner !== owner || p.queue !== queue) return;
        if (p.query.toLowerCase() !== target.toLowerCase() && p.view.puuid !== shown) return;
        update((s) => applyLate(s, p.view, busy.current));
        if (busy.current) return;
        if (p.view.matches.length) setErr(null);
        if (!p.view.matchesLoading && !p.view.missing) {
          setRetryAt(null);
          retries.current = 0;
        }
      }),
    [owner, queue, target, shown, update],
  );

  // Riot came back (or the sign-in did): what couldn't be loaded before is asked for now.
  const was = useRef(connected);
  useEffect(() => {
    if (connected && !was.current) {
      retries.current = 0;
      void load();
    }
    was.current = connected;
  }, [connected, load]);
  useEffect(() => {
    if (retryAt == null || !connected) return;
    const t = setTimeout(() => document.visibilityState === 'visible' && void load(true), Math.max(0, retryAt - Date.now()));
    return () => clearTimeout(t);
  }, [retryAt, connected, load]);

  useEffect(() => {
    setSlow(false);
    if (!loading) return;
    const t = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(t);
  }, [loading, key]);
  // How far down the list goes, for the next start.
  const depth = seen && !seen.profile.matchesLoading && !seen.profile.missing && seen.cursor ? seen : null;
  useEffect(() => {
    if (depth && depth.profile.matches.length > 15) rememberPages(`${owner}|${depth.profile.puuid}|${queue}`, depth.profile.matches.map((m) => m.matchId), depth.cursor!);
  }, [depth, owner, queue]);

  return { seen, header: seen?.profile ?? header.current.view, err, loading, slow, load, update, willRetry: retryAt != null && connected };
}

/**
 * The older pages of an endless list: near the end, the next one is asked for, one at a time. A failed page (Riot's
 * 429s) waits 4, 8, 16 s, then for a tap. `fits` counts the rows the filters let through, so a filter nothing passes
 * doesn't read a player's whole history by itself. `rows`: the page on its way, as its matches arrive.
 */
export function useOlderPages(o: { seen: SeenProfile | null; queue: string; enabled: boolean; nearEnd: boolean; update: CareerUpdate; fits?: (rows: CareerRow[]) => number }) {
  const { seen, queue, enabled, nearEnd, update } = o;
  const player = seen?.profile.puuid;
  const start = seen?.cursor?.nextIndex;
  const done = seen?.cursor?.done !== false;
  const [paging, setPaging] = useState(false);
  const [failures, setFailures] = useState(0);
  const [empties, setEmpties] = useState(0);
  const [part, setPart] = useState<{ start: number; rows: CareerRow[] } | null>(null);
  const page = useRef(0);
  const fits = useRef(o.fits);
  fits.current = o.fits;

  useEffect(() => {
    const asked = page;
    asked.current++;
    setPaging(false);
    setFailures(0);
    setEmpties(0);
    setPart(null);
    return () => void asked.current++;
  }, [queue, player]);
  useEffect(
    () =>
      api.on<PagePart>('profile-page', (p) => {
        if (p.puuid === player && p.queue === queue && p.start === start) setPart((old) => ({ start: p.start, rows: sameRows(old?.rows ?? [], mergeMatchPages(p.matches, old?.start === p.start ? old.rows : [])) }));
      }),
    [player, queue, start],
  );

  const gaveUp = failures >= MAX_PAGE_FAILURES;
  const asks = empties >= MAX_EMPTY_PAGES;
  useEffect(() => {
    if (!enabled || !player || start == null || gaveUp || asks || !shouldLoadMore({ nearEnd, inFlight: paging, done, waitingForFirstPage: false })) return;
    const timer = window.setTimeout(() => {
      const id = ++page.current;
      setPaging(true);
      void act<ProfilePage>('profile:more', player, start, queue).then((r) => {
        if (id !== page.current) return;
        setPaging(false);
        if (!r.ok || r.data.puuid !== player) return setFailures((n) => n + 1);
        const hits = fits.current ? fits.current(r.data.matches) : r.data.matches.length;
        setEmpties((n) => (hits ? 0 : n + 1));
        setFailures(0);
        setPart(null);
        update((s) => applyPage(s, start, r.data));
      });
    }, failures ? pageRetryDelay(failures) : 0);
    return () => window.clearTimeout(timer);
  }, [enabled, player, start, done, nearEnd, paging, failures, gaveUp, asks, queue, update]);

  return {
    paging,
    failures,
    gaveUp,
    /** Nothing to show for the last pages (a filter, or matches Riot no longer has): it asks before reading on. */
    asks,
    rows: part && part.start === start ? part.rows : NONE,
    retry: useCallback(() => setFailures(0), []),
    lookFurther: useCallback(() => setEmpties(0), []),
  };
}
const NONE: CareerRow[] = [];
