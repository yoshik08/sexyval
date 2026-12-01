// Round-by-round performance (2.5): a match's per-round breakdown and a player's form over their last 25
// competitive matches. The engine is shared/rounds.ts; this service fetches the matches (details cached before
// 2.5 are fetched once more for their rounds), refits the round-win model on them, and resolves names and art.
import { analyzeMatch, fitWinModel, matchSamples, PRIOR, summarizeForm, winProb, type MatchAnalysis, type PlayerMatch, type WinModel } from '../../shared/rounds';
import { pickHistoryIds, summarizeMatch, type TrimmedDetails } from '../../shared/last5';
import { queueTag } from '../../shared/queues';
import type { FormView, MatchAnalysisView, PlayerAnalysisView } from '../../shared/features';
import type { RiotApi } from '../riot/api';
import type { AssetService } from './assets';
import type { HistoryService, NameService } from './history';
import type { ProfileService } from './profiles';
import { log } from '../io';

const FORM_TTL = 5 * 60_000;
const FORM_MATCHES = 25;

export class PerformanceService {
  /** The round model learned from the signed-in player's recent matches (PRIOR until a form was loaded). */
  private model: WinModel = PRIOR;
  private learned = false;
  private forms = new Map<string, FormView>();
  private inflight = new Map<string, Promise<FormView>>();

  constructor(
    private readonly api: RiotApi,
    private readonly assets: AssetService,
    private readonly history: HistoryService,
    private readonly names: NameService,
    private readonly profiles: ProfileService,
    /** Players the live match marks hidden are never looked up. */
    private readonly isHidden: (puuid: string) => boolean = () => false,
  ) {}

  private analyze(d: TrimmedDetails, model: WinModel = this.model): MatchAnalysis | null {
    if (!d.rounds?.length) return null;
    return analyzeMatch({ rounds: d.rounds, extras: d.extras, players: d.players, teams: d.teams }, model);
  }

  private label(puuid: string, d?: TrimmedDetails): { name?: string; tag?: string } {
    const n = this.names.get(puuid);
    const p = d?.players.find((x) => x.subject === puuid);
    return { name: p?.gameName || n?.name, tag: p?.tagLine || n?.tag };
  }

  /** One match, round by round, from the signed-in player's view. */
  async match(matchId: string): Promise<MatchAnalysisView> {
    const d = await this.history.getDetails(matchId, { needRounds: true });
    if (!d) throw new Error('Match details aren’t available yet');
    const a = this.analyze(d);
    if (!a) throw new Error('This match has no round data (Deathmatch and some modes don’t)');
    await this.names.waitFor(d.players.filter((p) => !p.gameName).map((p) => p.subject), 3000);
    const me = this.api.session.puuid;
    const myTeam = d.players.find((p) => p.subject === me)?.teamId;
    const icon = (p: string) => this.assets.agent(d.players.find((x) => x.subject === p)?.characterId)?.icon;
    const players: PlayerAnalysisView[] = a.players.map((x) => this.playerView(x, d, me));
    players.sort((x, y) => (x.team === y.team ? y.swing - x.swing : x.team === myTeam ? -1 : 1));
    return {
      matchId,
      mapName: this.assets.mapName(d.mapId),
      queueTag: queueTag(d.queueId),
      startTime: d.startTime,
      myTeam,
      teams: d.teams,
      players,
      rounds: a.rounds.map((r) => ({
        n: r.n,
        won: myTeam ? r.winner === myTeam : undefined,
        winner: r.winner,
        attackers: r.attackers,
        wpStart: r.wpStart,
        events: r.events,
        mvp: r.mvp,
        buys: r.buys,
        players: r.players.map((x) => ({ puuid: x.p, name: this.label(x.p, d).name, agentIcon: icon(x.p), team: x.team, isMe: x.p === me, swing: x.swing, kills: x.kills, deaths: x.deaths, damage: x.damage, tags: x.tags })),
      })),
      story: a.story,
      learned: this.learned,
    };
  }

  private playerView(x: PlayerMatch, d: TrimmedDetails, me: string | null): PlayerAnalysisView {
    const pl = d.players.find((p) => p.subject === x.p);
    const agent = this.assets.agent(pl?.characterId);
    return {
      puuid: x.p,
      ...this.label(x.p, d),
      agentIcon: agent?.icon,
      agentName: agent?.name,
      team: x.team,
      isMe: x.p === me,
      rank: this.assets.rank(pl?.tier),
      swing: x.swing,
      rating: x.rating,
      trs: x.trs,
      kast: x.kast,
      adr: x.adr,
      ddelta: x.ddelta,
      acs: x.acs,
      kills: x.kills,
      deaths: x.deaths,
      assists: x.assists,
      openingWins: x.openingWins,
      openingLosses: x.openingLosses,
      trades: x.trades,
      untradedDeaths: x.untradedDeaths,
      clutchesWon: x.clutchesWon,
      clutchesLost: x.clutchesLost,
      multiKills: x.multiKills,
      exitFrags: x.exitFrags,
      utilKills: x.utilKills,
      castsPerRound: x.castsPerRound,
      praise: x.praise.slice(0, 5),
      blame: x.blame.slice(0, 5),
    };
  }

  /** A player's last 25 competitive matches, round by round: form, strengths, weaknesses and teammates. */
  form(query: string, force = false): Promise<FormView> {
    return (async () => {
      const puuid = await this.profiles.resolve(query);
      if (this.isHidden(puuid)) throw new Error('Hidden player: SexyVal doesn’t look up players who hide their name.');
      const hit = this.forms.get(puuid);
      if (hit && !force && Date.now() - hit.fetchedAt < FORM_TTL) return hit;
      let p = this.inflight.get(puuid);
      if (!p) {
        p = this.loadForm(puuid).finally(() => this.inflight.delete(puuid));
        this.inflight.set(puuid, p);
      }
      return p;
    })();
  }

  /** Per-match analysis lines for the MMR estimate (competitive matches only, details already fetched there). */
  linesFor(puuid: string, details: TrimmedDetails[]): PlayerMatch[] {
    const out: PlayerMatch[] = [];
    for (const d of details) {
      const line = this.analyze(d)?.players.find((x) => x.p === puuid);
      if (line) out.push(line);
    }
    return out;
  }

  private async loadForm(puuid: string): Promise<FormView> {
    const namesReady = this.names.waitFor([puuid]);
    let res = await this.api.history(puuid, FORM_MATCHES, 0, 'competitive');
    let ids = pickHistoryIds(res.json, FORM_MATCHES);
    // No ranked games (yet): any mode with rounds.
    if (ids.length < 3) {
      res = await this.api.history(puuid, FORM_MATCHES);
      ids = pickHistoryIds(res.json, FORM_MATCHES);
    }
    const details: TrimmedDetails[] = [];
    // A few at a time: older cached matches are fetched again for their rounds (pd rate limits).
    for (let i = 0; i < ids.length; i += 4) {
      const got = await Promise.all(ids.slice(i, i + 4).map((id) => this.history.getDetails(id, { needRounds: true }).catch((e) => (log.warn(`form details ${id.slice(0, 8)} failed`, e), null))));
      for (const d of got) if (d?.rounds?.length) details.push(d);
    }
    // Learn this lobby's real conversion rates from every round in these matches.
    const model = fitWinModel(details.flatMap((d) => matchSamples({ rounds: d.rounds!, extras: d.extras, players: d.players, teams: d.teams })));
    if (puuid === this.api.session.puuid) {
      this.model = model;
      this.learned = model !== PRIOR;
    }
    const analyses = details.map((d) => ({ d, a: this.analyze(d, model)! })).filter((x) => x.a);
    const mine: PlayerMatch[] = [];
    const mates = new Map<string, { lines: PlayerMatch[]; wins: number; d: TrimmedDetails }>();
    const recent: FormView['recent'] = [];
    for (const { d, a } of analyses) {
      const me = a.players.find((x) => x.p === puuid);
      if (!me) continue;
      mine.push(me);
      const s = summarizeMatch(d, puuid);
      recent.push({
        matchId: d.matchId,
        startTime: d.startTime,
        mapName: this.assets.mapName(d.mapId),
        agentIcon: this.assets.agent(d.players.find((x) => x.subject === puuid)?.characterId)?.icon,
        result: s?.result ?? '-',
        score: s?.score ?? '-',
        rating: me.rating,
        swing: me.swing,
        trs: me.trs,
        top: me.praise[0]?.text,
        worst: me.blame[0]?.text,
      });
      const won = d.teams.find((t) => t.teamId === me.team)?.won ?? false;
      for (const m of a.players) {
        if (m.p === puuid || m.team !== me.team) continue;
        const g = mates.get(m.p) ?? { lines: [], wins: 0, d };
        g.lines.push(m);
        if (won) g.wins++;
        mates.set(m.p, g);
      }
    }
    const f = summarizeForm(mine);
    const regulars = [...mates.entries()].filter(([, g]) => g.lines.length >= 2);
    await Promise.all([namesReady, this.names.waitFor(regulars.map(([p]) => p), 3000)]);
    const you = this.label(puuid);
    const s = (att: number, def: number, planted = false, econ = 0) => winProb({ att, def, planted, econ }, model);
    const view: FormView = {
      status: 'ready',
      puuid,
      name: you.name,
      tag: you.tag,
      matches: f?.matches ?? 0,
      rounds: f?.rounds ?? 0,
      swing: f?.swing ?? 0,
      rating: f?.rating ?? 1,
      kast: f?.kast ?? 0,
      adr: f?.adr ?? 0,
      ddelta: f?.ddelta ?? 0,
      trs: f?.trs ?? 0,
      openingRate: f?.openingRate ?? 0.5,
      tradeRate: f?.tradeRate ?? 0,
      clutches: f?.clutches ?? { won: 0, lost: 0 },
      castsPerRound: f?.castsPerRound,
      strengths: f?.strengths.slice(0, 6) ?? [],
      weaknesses: f?.weaknesses.slice(0, 6) ?? [],
      model: { firstKill: (s(5, 4) + (1 - s(4, 5))) / 2, postPlant: s(5, 5, true), fullVsEco: s(5, 5, false, Math.log(3.9)) },
      recent: recent.sort((a, b) => b.startTime - a.startTime),
      mates: regulars
        .map(([p, g]) => {
          const mf = summarizeForm(g.lines)!;
          const lab = this.label(p, g.d);
          return {
            puuid: p,
            ...lab,
            games: g.lines.length,
            wins: g.wins,
            rating: mf.rating,
            swing: mf.swing,
            trs: mf.trs,
            verdict: verdict(mf.rating),
            praise: mf.strengths.slice(0, 3),
            blame: mf.weaknesses.slice(0, 3),
          };
        })
        .sort((a, b) => b.swing - a.swing),
      fetchedAt: Date.now(),
    };
    this.forms.set(puuid, view);
    return view;
  }
}

/** What a teammate's round impact over shared games amounts to. */
export function verdict(rating: number): string {
  if (rating >= 1.15) return 'Carries you';
  if (rating >= 1.05) return 'Pulls their weight';
  if (rating >= 0.95) return 'Even';
  if (rating >= 0.85) return 'Weak link';
  return 'Costs you rounds';
}
