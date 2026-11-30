import { describe, expect, it } from 'vitest';
import { FALLBACK_FX, parseRiotHistory, summarize, VP_CURRENCY_ID } from '../shared/spending';

const KC = '85ca954a-41f2-ce94-9b45-8ca3dd39a00d';
// Same shape as Riot's /api/v1/sspd/valorant_purchase_history answer.
const body = {
  account: {
    billing: {
      paymentHistory: [
        { storefrontAccountCode: 'valorant-ap', dateCreatedStr: '2026-11-01T07:58:55Z', paymentMethodId: 'epay', amount: '1660', currency: 'INR' },
        { storefrontAccountCode: 'valorant-ap', dateCreatedStr: '2026-09-26T09:05:01Z', paymentMethodId: 'riotaccess', amount: '14.99', currency: 'USD' },
        { storefrontAccountCode: 'valorant-ap', dateCreatedStr: '2026-07-02T15:17:13Z', paymentMethodId: 'riotaccess', amount: '14.99', currency: 'USD' },
        { storefrontAccountCode: 'valorant-ap', dateCreatedStr: '2026-05-16T03:27:55Z', paymentMethodId: 'epay', amount: '415', currency: 'INR' },
        { storefrontAccountCode: 'valorant-ap', dateCreatedStr: '2026-05-14T07:31:15Z', paymentMethodId: 'epay', amount: '777', currency: 'INR' },
        { storefrontAccountCode: 'lol-euw', dateCreatedStr: '2026-05-10T07:31:15Z', paymentMethodId: 'paypal', amount: '10', currency: 'EUR' },
      ],
    },
    ares: {
      walletTransactions: [
        { deltas: [{ amount: 20, type: KC }], createdTime: '20260902T201213.000Z' },
        { deltas: [{ amount: 1525, type: VP_CURRENCY_ID }], createdTime: '20260926T090502.000Z' },
        { deltas: [{ amount: 2050, type: VP_CURRENCY_ID }], createdTime: '20261101T075856.000Z' },
        { deltas: [{ amount: -1775, type: VP_CURRENCY_ID }], createdTime: '20261102T100000.000Z' },
        { deltas: [{ amount: 300, type: VP_CURRENCY_ID }], createdTime: '20261110T100000.000Z' },
      ],
    },
  },
};

describe('parseRiotHistory', () => {
  const r = parseRiotHistory(body, 'me');
  const by = (d: string) => r.purchases.find((p) => new Date(p.at).toISOString().startsWith(d))!;

  it('keeps only VALORANT payments, newest first, with exact amounts and UTC times', () => {
    expect(r.payments).toBe(5);
    expect(r.purchases.map((p) => new Date(p.at).toISOString())).toEqual([
      '2026-11-01T07:58:55.000Z',
      '2026-09-26T09:05:01.000Z',
      '2026-07-02T15:17:13.000Z',
      '2026-05-16T03:27:55.000Z',
      '2026-05-14T07:31:15.000Z',
    ]);
    expect(by('2026-11-01')).toMatchObject({ amount: 1660, currency: 'INR', method: 'epay', source: 'riot', puuid: 'me' });
  });

  it('takes VP from the wallet credit made right after the payment', () => {
    expect(by('2026-11-01')).toMatchObject({ vp: 2050, vpFrom: 'wallet' });
    expect(by('2026-09-26')).toMatchObject({ vp: 1525, vpFrom: 'wallet' });
  });

  it('reuses a same-price payment the wallet explained, then the pack list, else leaves VP unknown', () => {
    expect(by('2026-07-02')).toMatchObject({ vp: 1525, vpFrom: 'price-list' });
    expect(by('2026-05-16')).toMatchObject({ vp: 475, vpFrom: 'price-list' });
    expect(by('2026-05-14')).toMatchObject({ vp: 0, vpFrom: undefined });
  });

  it('counts VP credits no payment explains, and spends nothing for them', () => {
    expect(r.unmatchedCredits).toBe(1);
  });

  it('gives stable ids so a refetch keeps refunded marks', () => {
    expect(parseRiotHistory(body).purchases.map((p) => p.id)).toEqual(r.purchases.map((p) => p.id));
  });

  it('totals real amounts and never prices unknown-VP payments from VP', () => {
    const s = summarize(r.purchases, 'INR', FALLBACK_FX);
    const usd = 2 * 14.99 * FALLBACK_FX.rates.INR;
    expect(s.spent).toBeCloseTo(1660 + 415 + 777 + usd, 6);
    expect(s.vp).toBe(2050 + 1525 + 1525 + 475);
    expect(s.vpUnknown).toBe(1);
    expect(s.pricedFromVp).toBe(0);
    expect(s.converted).toBe(2);
  });

  it('rejects an answer that has neither list', () => {
    expect(() => parseRiotHistory({ error: 'x' })).toThrow();
    expect(parseRiotHistory({ account: { billing: { paymentHistory: [] } } }).purchases).toEqual([]);
  });
});
