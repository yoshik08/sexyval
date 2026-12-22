// The Estimated MMR chip (Home and Career rank cards): the solo estimate on every screen. It used to switch to the
// team estimate once that slower lookup finished, so the same player read Silver 2, then Silver 1 (AND-014, AND-026).
import type { MmrChip } from '../../../shared/features';
import { useRpc } from '../components/kit';

export function useMmrChip(puuid: string | undefined | null, enabled: boolean) {
  return useRpc<MmrChip>('mmr:chip', [puuid ?? ''], enabled && !!puuid);
}
