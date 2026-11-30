// Mock answer for Riot's purchase history (same shape as /api/v1/sspd/valorant_purchase_history).
const VP = '85ad13f7-3d1b-5128-9eb2-7cd8ee0b5741';

export const MOCK_RIOT_HISTORY = {
  account: {
    billing: {
      paymentHistory: [
        { storefrontAccountCode: 'valorant-ap', dateCreatedStr: '2026-11-21T18:02:11Z', paymentMethodId: 'epay', amount: '2905', currency: 'INR' },
        { storefrontAccountCode: 'valorant-ap', dateCreatedStr: '2026-10-03T12:40:09Z', paymentMethodId: 'riotaccess', amount: '14.99', currency: 'USD' },
        { storefrontAccountCode: 'valorant-ap', dateCreatedStr: '2026-08-15T09:12:44Z', paymentMethodId: 'epay', amount: '1660', currency: 'INR' },
        { storefrontAccountCode: 'valorant-ap', dateCreatedStr: '2026-04-30T16:20:02Z', paymentMethodId: 'epay', amount: '830', currency: 'INR' },
        { storefrontAccountCode: 'valorant-ap', dateCreatedStr: '2025-12-24T20:01:37Z', paymentMethodId: 'epay', amount: '4150', currency: 'INR' },
        { storefrontAccountCode: 'valorant-ap', dateCreatedStr: '2025-06-09T07:45:18Z', paymentMethodId: 'epay', amount: '599', currency: 'INR' },
      ],
    },
    ares: {
      walletTransactions: [
        { deltas: [{ amount: 3650, type: VP }], createdTime: '20261121T180213.000Z' },
        { deltas: [{ amount: 1525, type: VP }], createdTime: '20261003T124011.000Z' },
        { deltas: [{ amount: -3550, type: VP }], createdTime: '20261122T101500.000Z' },
      ],
    },
  },
};
