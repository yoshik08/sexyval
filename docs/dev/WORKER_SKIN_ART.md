# yoshik.xyz/val Worker: never show Riot's placeholder art

The web page and both widgets draw `snapshot.daily[].icon` (and the Night Market / bundle items) exactly as the Worker serves it from `/api/store`. Stores uploaded by SexyVal 2.4.2+ are already checked (`toVerifiedSnapshot` in `main/services/valWebSync.ts`). **Stores the Worker fetches itself** (the 05:30 refresh and the widget's Refresh) pick their pictures in the Worker, and that code takes Riot's skin `displayIcon` first, which is a grey X for Luxe Knife, Prime Guardian, Sovereign Guardian and Sovereign Marshal. That's the X seen on the phone on 30 Nov 2026.

The Worker's source isn't in this repository, so this is the change to make there. It uses only Web APIs (`fetch`, `crypto.subtle`), so it runs as-is in a Cloudflare Worker.

## 1. The rule (copy as `src/skinArt.ts`)

```ts
// Same rule as SexyVal's shared/skinArt.ts: base level icon, then base variant render, then the skin's own icon.
export interface RawSkinArt {
  displayIcon?: string | null;
  levels?: { displayIcon?: string | null }[] | null;
  chromas?: { fullRender?: string | null }[] | null;
}

export function skinArtCandidates(s: RawSkinArt | null | undefined): string[] {
  const out: string[] = [];
  for (const u of [s?.levels?.[0]?.displayIcon, s?.chromas?.[0]?.fullRender, s?.displayIcon]) {
    if (typeof u === 'string' && u && !out.includes(u)) out.push(u);
  }
  return out;
}

/** Riot's placeholder images by exact size + SHA-256. Keep in sync with PLACEHOLDER_ART in shared/skinArt.ts. */
const PLACEHOLDER_ART = [{ bytes: 14515, sha256: '6e236924d463ed12aba89c6b5c3dec87f35aeb57aac8b9068fe96377d113de8f' }];

async function verdict(url: string): Promise<'real' | 'placeholder' | 'unknown'> {
  try {
    const res = await fetch(url, { cf: { cacheEverything: true, cacheTtl: 7 * 86400 } } as RequestInit);
    if (!res.ok) return 'unknown';
    const buf = await res.arrayBuffer();
    if (!PLACEHOLDER_ART.some((p) => p.bytes === buf.byteLength)) return 'real';
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((b) => b.toString(16).padStart(2, '0')).join('');
    return PLACEHOLDER_ART.some((p) => p.bytes === buf.byteLength && p.sha256 === hash) ? 'placeholder' : 'real';
  } catch {
    return 'unknown';
  }
}

/** First real picture; if none can be checked, the first that isn't a known placeholder; never the X. */
export async function pickRealArt(candidates: string[]): Promise<string | undefined> {
  let firstUnknown: string | undefined;
  for (const u of candidates) {
    const v = await verdict(u);
    if (v === 'real') return u;
    if (v === 'unknown') firstUnknown ??= u;
  }
  return firstUnknown;
}
```

## 2. Where to use it

- **The Worker's own store refresh** (cron and Refresh): wherever a storefront level id is turned into `{ name, icon, … }`, replace the `displayIcon`-first expression with `icon: await pickRealArt(skinArtCandidates(skin))`. If the refresh must stay cheap, `icon: skinArtCandidates(skin)[0]` alone already fixes every store skin today (checked against all 1,396); the byte check is what keeps a future placeholder out.
- **The page**, if it looks skins up itself for tiles: use `skinArtCandidates(skin)` and, on `<img>` `error`, move to the next candidate.
- **Snapshots from SexyVal**: keep their `icon` as uploaded (already checked).

## 3. Check and deploy

1. `npx wrangler deploy`
2. On the phone: widget → **Refresh**, then open yoshik.xyz/val. Luxe Knife (or any of the four skins above, when they're in the store) shows the gun.
3. Optional: `node scripts/check-skin-art.mjs` in this repository confirms the rule against today's game data.
