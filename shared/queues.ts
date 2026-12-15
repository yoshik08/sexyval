const TAGS: Record<string, string> = {
  competitive: 'COMP',
  unrated: 'UNR',
  swiftplay: 'SWIFT',
  spikerush: 'SPIKE',
  deathmatch: 'DM',
  hurm: 'TDM',
  ggteam: 'ESC',
  onefa: 'REPL',
  snowball: 'SNOW',
  premier: 'PREM',
  newmap: 'NEW',
  skirmish2v2: 'SKRM',
  skirmish: 'SKRM',
  '': 'CUSTOM',
};

const NAMES: Record<string, string> = {
  competitive: 'Competitive',
  unrated: 'Unrated',
  swiftplay: 'Swiftplay',
  spikerush: 'Spike Rush',
  deathmatch: 'Deathmatch',
  hurm: 'Team Deathmatch',
  ggteam: 'Escalation',
  onefa: 'Replication',
  premier: 'Premier',
  newmap: 'New Map',
  snowball: 'Snowball Fight',
  '': 'Custom',
};

/** "competitive" -> "Competitive"; unknown ids are made readable ("skirmish2v2" -> "Skirmish 2v2"). */
export function queueName(queueId: string | null | undefined): string {
  const q = String(queueId ?? '').toLowerCase();
  if (NAMES[q] != null) return NAMES[q];
  const raw = String(queueId ?? '')
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([a-zA-Z])(\d+v\d+)/gi, '$1 $2')
    .trim();
  return raw ? raw[0].toUpperCase() + raw.slice(1) : '';
}

export function queueTag(queueId: string | null | undefined): string {
  if (queueId == null) return '—';
  const q = String(queueId).toLowerCase();
  return TAGS[q] ?? q.slice(0, 6).toUpperCase();
}

/** "/Game/GameModes/Bomb/BombGameMode.BombGameMode_C" -> "Bomb" */
export function modeName(mode: string | null | undefined): string {
  if (!mode) return 'Unknown';
  const m = /GameModes\/([^/]+)\//.exec(mode);
  const raw = m ? m[1] : mode;
  const pretty: Record<string, string> = {
    Bomb: 'Standard',
    QuickBomb: 'Spike Rush',
    Deathmatch: 'Deathmatch',
    GunGame: 'Escalation',
    OneForAll: 'Replication',
    HURM: 'Team Deathmatch',
    SnowballFight: 'Snowball Fight',
    NewPlayerExperience: 'Tutorial',
  };
  return pretty[raw] ?? raw;
}

export function isBombMode(mode: string | null | undefined): boolean {
  return typeof mode === 'string' && mode.includes('Bomb');
}
