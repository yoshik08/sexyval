// Haptics on the phone (docs/android-design.md C7): a tick on long-press preview, confirm when a write the user
// pressed worked (loadout, party), reject when it failed, a double pulse on Match found. Through the Android shell's
// 'haptic' RPC, so Android's own haptics setting decides; desktop has no haptics and never calls it.
import { api } from './api';
import { onPhone } from './platform';

export type Haptic = 'tick' | 'confirm' | 'reject' | 'match';

export function haptic(kind: Haptic): void {
  if (!onPhone) return;
  void api.rpc('haptic', kind).catch(() => undefined);
}
