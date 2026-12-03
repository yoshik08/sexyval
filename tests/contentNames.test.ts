import { describe, expect, it } from 'vitest';
import { parseContentNames, sharedNamePrefix } from '../shared/contentNames';

// Trimmed from the real HenrikDev /valorant/v1/content response on 2026-12-03 (Prime 3.0, patch 13.11).
const real = {
  status: 200,
  data: {
    skins: [
      { id: '8CC15C34-4001-E285-6495-7C81DBF049CF', name: 'Prime Warden', assetName: 'Default__BattleRifle_HypeBeast3_PrimaryAsset_C' },
      { id: 'dec5f6a0-434d-44f9-4b32-02a78ed623f3', name: 'Prime Kunai', assetName: 'Default__Melee_HypeBeast3_PrimaryAsset_C' },
    ],
    skinLevels: [
      { id: '2625c46f-49e7-c8fc-842c-e98968cb0308', name: 'Prime Warden', assetName: 'Default__BattleRifle_HypeBeast3_Lv1_PrimaryAsset_C' },
      { id: '0e5da88e-4c2f-c27c-c626-9e991db3bbd5', name: 'Prime Warden Level 2', assetName: 'Default__BattleRifle_HypeBeast3_Lv2_PrimaryAsset_C' },
      { id: 'd08d8dfe-456f-e3c0-932d-58bdb8a51c87', name: 'Prime Kunai', assetName: 'Default__Melee_HypeBeast3_Lv1_PrimaryAsset_C' },
      // No matching skin: falls back to the level's own name.
      { id: 'aaaaaaaa-0000-0000-0000-000000000000', name: 'Orphan Vandal Level 3', assetName: 'Default__AK_Orphan_Lv3_PrimaryAsset_C' },
      { id: 42, name: null },
    ],
  },
};

describe('content names (HenrikDev /valorant/v1/content)', () => {
  it('maps store level ids to their skin names and ids', () => {
    const n = parseContentNames(real);
    expect(n['2625c46f-49e7-c8fc-842c-e98968cb0308']).toEqual({ name: 'Prime Warden', skinId: '8cc15c34-4001-e285-6495-7c81dbf049cf' });
    expect(n['0e5da88e-4c2f-c27c-c626-9e991db3bbd5'].name).toBe('Prime Warden');
    expect(n['d08d8dfe-456f-e3c0-932d-58bdb8a51c87'].name).toBe('Prime Kunai');
    expect(n['aaaaaaaa-0000-0000-0000-000000000000']).toEqual({ name: 'Orphan Vandal', skinId: undefined });
    expect(n['8cc15c34-4001-e285-6495-7c81dbf049cf'].name).toBe('Prime Warden');
  });

  it('never throws on junk', () => {
    expect(parseContentNames(null)).toEqual({});
    expect(parseContentNames({ data: { skins: 'x', skinLevels: {} } })).toEqual({});
  });

  it('names a bundle from what its skins share', () => {
    expect(sharedNamePrefix(['Prime Kunai', 'Prime Warden', 'Prime Ghost'])).toBe('Prime');
    expect(sharedNamePrefix(['Neo Frontier Odin', 'Neo Frontier Axe'])).toBe('Neo Frontier');
    expect(sharedNamePrefix(['Reaver Vandal', 'Oni Phantom'])).toBeUndefined();
    expect(sharedNamePrefix(['Prime Kunai'])).toBeUndefined();
  });
});
