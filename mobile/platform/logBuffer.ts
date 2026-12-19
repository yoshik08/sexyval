// The Android log: console plus the redacted tail Settings › Diagnostics shows (core/services/debug.ts reads
// `log.tail`). Without `tail` the phone's Diagnostics log was always empty (AND-009). No DOM here, so vitest covers it.
import type { Logger } from '../../core/platform';
import { redactString } from '../../shared/redact';

const fmt = (p: unknown[]) => redactString(p.map((x) => (x instanceof Error ? `${x.name}: ${x.message}` : typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
const LOG_MAX = 400;
/** The last lines, for Settings › Debug (desktop: main/log.ts tail). Already redacted. */
export const logLines: string[] = [];

function line(level: string, p: unknown[], out: (s: string) => void) {
  const s = `${new Date().toISOString().slice(11, 23)} ${level} ${fmt(p)}`;
  logLines.push(s);
  if (logLines.length > LOG_MAX) logLines.splice(0, logLines.length - LOG_MAX);
  out(s);
}

export function makeLog(): Logger {
  return {
    info: (...p) => line('INFO', p, console.info),
    warn: (...p) => line('WARN', p, console.warn),
    error: (...p) => line('ERR ', p, console.error),
    debug: (...p) => line('DBG ', p, console.debug),
    tail: (n = 200) => logLines.slice(-n),
  };
}
