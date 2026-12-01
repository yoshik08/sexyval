import { describe, expect, it } from 'vitest';
import { parsePresences, parseRoster, decodePriv } from '../core/services/riotChat';

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';
const C = '33333333-3333-3333-3333-333333333333';
const ME = '99999999-9999-9999-9999-999999999999';

describe('Riot chat roster', () => {
  it('reads friends, notes, last online and pending requests', () => {
    const xml = `<iq id='sv_roster' type='result'><query xmlns='jabber:iq:riotgames:roster'>
      <item jid='${A}@jp1.pvp.net' subscription='both' puuid='${A}'><state>offline</state><last_online>2026-11-27 16:50:44.360</last_online><id name='KOG &amp; Co' tagline='2801'/><note>duo</note></item>
      <item jid='${B}@jp1.pvp.net' subscription='pending_in' puuid='${B}'><id name='Asker' tagline='ASK'/></item>
      <item jid='${C}@jp1.pvp.net' subscription='pending_out' puuid='${C}'><id name='Wanted' tagline='W'/></item>
    </query></iq>`;
    const r = parseRoster(xml);
    expect(r.friends).toEqual([{ puuid: A, game_name: 'KOG & Co', game_tag: '2801', note: 'duo', last_online_ts: Date.parse('2026-11-27T16:50:44.360Z') }]);
    expect(r.requests.map((x) => [x.game_name, x.subscription])).toEqual([['Asker', 'pending_in'], ['Wanted', 'pending_out']]);
  });
});

describe('Riot chat presences', () => {
  it('splits Valorant, Riot Client, mobile and last-seen markers', () => {
    const priv = Buffer.from(JSON.stringify({ sessionLoopState: 'INGAME', partySize: 3 })).toString('base64');
    const xml = `<presence from='${A}@jp1.pvp.net/RC-1' id='p1'><games><valorant><st>chat</st><s.p>valorant</s.p><p>${priv}</p></valorant><riot_client><st>chat</st></riot_client></games><platform>windows</platform><show>chat</show><status/></presence>
      <presence from='${B}@jp1.pvp.net/RC-2' id='p2'><games><riot_client><st>away</st></riot_client></games><show>away</show></presence>
      <presence from='${C}@jp1.pvp.net' type='available'><platform>absent</platform><show>mobile</show><last_online>2026-12-01 06:50:07.245</last_online></presence>
      <presence from='${ME}@jp1.pvp.net/RC-SexyVal'><show>mobile</show></presence>`;
    const p = parsePresences(xml, ME);
    expect(p.map((x) => [x.puuid, x.state, x.product])).toEqual([
      [A, 'chat', 'valorant'],
      [B, 'away', 'riot_client'],
      [C, 'offline', undefined],
    ]);
    expect(decodePriv(p[0].private).partySize).toBe(3);
  });
});
