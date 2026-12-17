import { expect, it } from 'vitest';
import { sinceLast } from '../shared/sinceLast';

const base = { at: 0, puuid: 'me', storeEndsAt: 100, tier: 15, rr: 40, rankName: 'Gold 1', missionsDone: 1 };

it('lists what changed since the last glance, from data already on the device', () => {
  const later = { ...base, at: 3_600_000, storeEndsAt: 200, rr: 58, missionsDone: 3 };
  expect(sinceLast(base, later)).toEqual(['Your store has new skins', '+18 RR', '2 missions completed']);
  expect(sinceLast(base, { ...later, tier: 16, rankName: 'Gold 2' })).toContain('Ranked up to Gold 2');
  expect(sinceLast(base, { ...base, at: 60_000, rr: 60 })).toEqual([]); // just looked
  expect(sinceLast(base, { ...later, puuid: 'other' })).toEqual([]); // another account
  expect(sinceLast(null, later)).toEqual([]);
});
