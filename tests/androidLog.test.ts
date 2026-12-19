// Settings › Diagnostics on the phone shows the app's log (AND-009): the Android logger keeps a redacted tail.
import { expect, it, vi } from 'vitest';
import { makeLog } from '../mobile/platform/logBuffer';

it('keeps the last log lines, redacted, for Diagnostics', () => {
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  const log = makeLog();
  log.info('store refresh failed', 'Bearer eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJlc2lnbmF0dXJlc2lnbmF0dXJl');
  const tail = log.tail?.(5) ?? [];
  expect(tail.at(-1)).toContain('store refresh failed');
  expect(tail.join('\n')).not.toContain('eyJzdWIiOiJ4In0');
});
