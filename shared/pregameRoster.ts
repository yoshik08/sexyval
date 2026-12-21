import type { PlayerRow } from './types';

/** A display label only. Only a current name and tag belong in clipboard and tracker actions. */
export function liveName(p: PlayerRow, showAgent = true): string {
  if (p.name) return p.name;
  if (p.recentName) return p.recentName + ' · Recent';
  if (showAgent && p.agent?.name) return p.agent.name;
  return p.rosterNumber ? `Player ${p.rosterNumber}` : 'Player';
}

/** Only use the current pregame response. Never carry opponents over from another lobby. */
export function pregameOpponents(match: any, ally: any, me: string) {
  const side = ally?.TeamID;
  const opposite = side === 'Red' ? 'Blue' : side === 'Blue' ? 'Red' : '';
  const direct = match?.EnemyTeam;
  const teamId = opposite || (typeof direct?.TeamID === 'string' && direct.TeamID !== side ? direct.TeamID : '');
  const teams: any[] = Array.isArray(match?.Teams) ? match.Teams : [];
  const allies = new Set<string>([me]);
  for (const team of [ally, ...teams.filter((t) => side && t?.TeamID === side)]) {
    if (Array.isArray(team?.Players)) for (const p of team.Players) allies.add(p?.Subject);
  }
  const players = new Map<string, any>();
  const sources = [direct, ...teams.filter((team) => teamId && team?.TeamID === teamId)];
  for (const team of sources) {
    if (!Array.isArray(team?.Players) || (team.TeamID && team.TeamID !== teamId)) continue;
    for (const p of team.Players) {
      const id = p?.Subject;
      if (typeof id !== 'string' || !id.trim() || allies.has(id)) continue;
      const prev = players.get(id);
      if (!prev) players.set(id, p);
      else {
        // A partial copy in EnemyTeam can lack the tier or privacy flag supplied in Teams.
        const hidden = prev.PlayerIdentity?.Incognito === true || p.PlayerIdentity?.Incognito === true;
        players.set(id, {
          ...p, ...prev,
          CompetitiveTier: prev.CompetitiveTier > 2 ? prev.CompetitiveTier : p.CompetitiveTier,
          PlayerIdentity: { ...p.PlayerIdentity, ...prev.PlayerIdentity, Incognito: hidden },
        });
      }
    }
  }
  return { teamId, players: [...players.values()] };
}

/** Use the tier already in the lobby until current-act MMR arrives. Never substitute a peak. */
export function selectRank(p: Pick<PlayerRow, 'rank' | 'mmr'>) {
  if (p.mmr?.status === 'done' && p.mmr.current) return p.mmr.current.rank;
  return p.rank && p.rank.tier > 2 ? p.rank : undefined;
}
