import { expect, it } from 'vitest';
import { accountScreen } from '../shared/accountScreen';

it('keeps saved accounts accessible with no active tokens', () => {
  const expired = { active: true, status: 'expired' };
  expect(accountScreen(true, [expired, { active: false, status: 'ok' }])).toBe('accounts');
  expect(accountScreen(true, [expired])).toBe('accounts');
  expect(accountScreen(true, [{ active: true, status: 'offline' }])).toBe('accounts');
  expect(accountScreen(true, [])).toBe('welcome');
  expect(accountScreen(false, [])).toBe('accounts');
});
