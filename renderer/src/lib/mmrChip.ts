// The Estimated MMR chip (Home and Career rank cards). `mmr:chip` answers the solo estimate until the team estimate
// for that player is ready, then the team one (core/app.ts). The screens asked once, so whichever loaded first kept
// the solo number while the other showed the team number (AND-014): they now ask again when the team estimate lands.
import { useEffect, useRef } from 'react';
import type { MmrChip, MmrTeamView } from '../../../shared/features';
import { api } from './api';
import { useRpc } from '../components/kit';

export function useMmrChip(puuid: string | undefined | null, enabled: boolean) {
  const chip = useRpc<MmrChip>('mmr:chip', [puuid ?? ''], enabled && !!puuid);
  const reload = useRef(chip.reload);
  reload.current = chip.reload;
  useEffect(() => {
    if (!puuid) return;
    return api.on<MmrTeamView>('mmr-team', (v) => {
      if (v?.puuid === puuid) void reload.current();
    });
  }, [puuid]);
  return chip;
}
