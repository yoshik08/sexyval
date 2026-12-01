// The Android shell repeats two desktop rules in Kotlin: Riot's placeholder fingerprint (shared/skinArt.ts, CLAUDE.md
// rule 10) and the media host allow-lists (main/protocol.ts). This keeps the copies equal.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PLACEHOLDER_ART } from '../shared/skinArt';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const kotlin = read('../android/app/src/main/java/xyz/yoshik/sexyval/SvMedia.kt');
const protocol = read('../main/protocol.ts');

/** Quoted host names in the one line that matches `pick` (endsWith('.x') entries keep their leading dot). */
function hostsOn(source: string, pick: RegExp): string[] {
  const line = source.split('\n').find((l) => pick.test(l));
  if (!line) throw new Error(`no line matches ${pick}`);
  return [...line.matchAll(/['"](\.?[a-z0-9-]+(?:\.[a-z0-9-]+)+)['"]/g)].map((m) => m[1]).sort();
}

describe('Android media rules match desktop', () => {
  it('refuses the same placeholder images', () => {
    const pairs = [...kotlin.matchAll(/(\d+) to "([0-9a-f]{64})"/g)].map((m) => ({ bytes: Number(m[1]), sha256: m[2] }));
    expect(pairs).toEqual(PLACEHOLDER_ART.map(({ bytes, sha256 }) => ({ bytes, sha256 })));
  });

  it('allows the same image and video hosts', () => {
    const img = hostsOn(protocol, /remote\.hostname === 'valorant-api\.com'/);
    const video = hostsOn(protocol, /const videoHostOk/);
    expect(img).toEqual(['.valorant-api.com', 'blitz-cdn.blitz.gg', 'valorant-api.com']);
    expect(video.length).toBe(4);
    expect(hostsOn(kotlin, /fun imgHostOk/)).toEqual(img);
    expect(hostsOn(kotlin, /fun videoHostOk/)).toEqual(video);
  });
});
