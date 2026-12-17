// "Share store": the store drawn as one picture (a canvas, not a screenshot of the page), then Android's share
// sheet. Same language as the app: black ground, each skin on its tier's light, Archivo for names and numbers.
// Pictures come from the app's own media route (same origin), so the canvas stays exportable.
import { api } from '../lib/api';

export interface ShareSkin {
  name: string;
  sub?: string;
  price: number;
  was?: number;
  discount?: number;
  color?: string;
  /** Picture URLs (already through img()), tried in order. */
  art: string[];
  owned?: boolean;
}

export interface ShareCard {
  title: string;
  account: string;
  date: string;
  items: ShareSkin[];
  cols: 2 | 3;
  /** Bottom line, e.g. "7,900 VP for all 4 · resets in 10h 29m". */
  foot: string;
}

const W = 1080;
const PAD = 64;
const GAP = 24;

function rgba(hex: string | undefined, a: number): string {
  const h = (hex ?? '#a1a1a6').replace('#', '');
  const n = parseInt(h.length === 3 ? h.replace(/./g, '$&$&') : h.slice(0, 6), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function load(urls: string[]): Promise<HTMLImageElement | null> {
  return urls.reduce<Promise<HTMLImageElement | null>>(
    (prev, url) =>
      prev.then(
        (got) =>
          got ??
          new Promise((res) => {
            const im = new Image();
            im.decoding = 'async';
            im.onload = () => res(im.naturalWidth > 0 ? im : null);
            im.onerror = () => res(null);
            im.src = url;
          }),
      ),
    Promise.resolve(null),
  );
}

type Ctx = CanvasRenderingContext2D;

function font(ctx: Ctx, weight: number, px: number, family: 'display' | 'text', stretch: CanvasFontStretch = 'semi-expanded') {
  ctx.font = `${weight} ${px}px ${family === 'display' ? '"Archivo Variable"' : '"Geist Variable"'}, system-ui, sans-serif`;
  ctx.fontStretch = family === 'display' ? stretch : 'normal';
}

/** Text cut to a width with an ellipsis. */
function fit(ctx: Ctx, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > max) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}

/** Up to two lines, the second cut with an ellipsis. */
function lines2(ctx: Ctx, text: string, max: number): string[] {
  if (ctx.measureText(text).width <= max) return [text];
  const words = text.split(' ');
  let first = '';
  for (let i = 0; i < words.length; i++) {
    const next = first ? `${first} ${words[i]}` : words[i];
    if (ctx.measureText(next).width > max) return first ? [first, fit(ctx, words.slice(i).join(' '), max)] : [fit(ctx, text, max)];
    first = next;
  }
  return [first];
}

function glyph(ctx: Ctx, x: number, y: number, s: number) {
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.roundRect(x, y, s, s, s * 0.32);
  ctx.fill();
  // The wordmark's mark (components/Wordmark.tsx), drawn at the tile's scale.
  const k = (s * 0.64) / 24;
  const ox = x + s * 0.18;
  const oy = y + s * 0.18;
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 3.2 * k;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (const [a, b, c, d] of [
    [18, 18, 6, 6],
    [17.5, 7.5, 11.5, 7.5],
    [12.5, 16.5, 6.5, 16.5],
  ]) {
    ctx.moveTo(ox + a * k, oy + b * k);
    ctx.lineTo(ox + c * k, oy + d * k);
  }
  ctx.stroke();
}

/** Draws the card and returns it as a PNG. */
export async function drawStoreCard(card: ShareCard): Promise<Blob> {
  await Promise.all([document.fonts.load('700 80px "Archivo Variable"'), document.fonts.load('500 30px "Geist Variable"')]).catch(() => undefined);
  const cols = card.cols;
  const cw = (W - PAD * 2 - GAP * (cols - 1)) / cols;
  const ch = cw * (cols === 2 ? 1.12 : 1.36);
  const rows = Math.ceil(card.items.length / cols);
  const top = PAD + 56 + 40 + 96 + 56 + 44;
  const H = Math.round(top + rows * ch + (rows - 1) * GAP + 56 + 52 + PAD);

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d') as Ctx;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);

  // Header: wordmark and date, then the title and the account.
  glyph(ctx, PAD, PAD, 52);
  font(ctx, 700, 38, 'display');
  ctx.fillStyle = '#f5f5f7';
  ctx.textBaseline = 'middle';
  ctx.fillText('SexyVal', PAD + 72, PAD + 27);
  font(ctx, 500, 30, 'text');
  ctx.fillStyle = '#a1a1a6';
  ctx.textAlign = 'right';
  ctx.fillText(card.date, W - PAD, PAD + 27);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  font(ctx, 760, 92, 'display', 'expanded');
  ctx.fillStyle = '#f5f5f7';
  ctx.fillText(fit(ctx, card.title, W - PAD * 2), PAD, PAD + 56 + 40 + 80);
  font(ctx, 500, 36, 'text');
  ctx.fillStyle = '#a1a1a6';
  ctx.fillText(fit(ctx, card.account, W - PAD * 2), PAD, PAD + 56 + 40 + 96 + 44);

  const pics = await Promise.all(card.items.map((i) => load(i.art)));
  card.items.forEach((it, n) => {
    const x = PAD + (n % cols) * (cw + GAP);
    const y = top + Math.floor(n / cols) * (ch + GAP);
    const r = cols === 2 ? 44 : 34;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, cw, ch, r);
    ctx.clip();
    ctx.fillStyle = '#0b0b0d';
    ctx.fillRect(x, y, cw, ch);
    const g = ctx.createRadialGradient(x + cw / 2, y + ch * 0.36, 0, x + cw / 2, y + ch * 0.36, cw * 0.78);
    g.addColorStop(0, rgba(it.color, 0.46));
    g.addColorStop(0.5, rgba(it.color, 0.13));
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, cw, ch);
    const im = pics[n];
    if (im) {
      const bw = cw * 0.86;
      const bh = ch * (cols === 2 ? 0.5 : 0.4);
      const s = Math.min(bw / im.naturalWidth, bh / im.naturalHeight);
      const w = im.naturalWidth * s;
      const h = im.naturalHeight * s;
      ctx.shadowColor = 'rgba(0,0,0,0.6)';
      ctx.shadowBlur = 28;
      ctx.shadowOffsetY = 18;
      ctx.drawImage(im, x + (cw - w) / 2, y + ch * (cols === 2 ? 0.09 : 0.11) + (bh - h) / 2, w, h);
      ctx.shadowColor = 'transparent';
    }
    // Name, then the weapon and price.
    const ix = x + (cols === 2 ? 30 : 22);
    const iw = cw - (cols === 2 ? 60 : 44);
    const priceSize = cols === 2 ? 34 : 28;
    font(ctx, 600, cols === 2 ? 34 : 27, 'text');
    ctx.fillStyle = '#f5f5f7';
    const nameLines = cols === 2 ? [fit(ctx, it.name, iw)] : lines2(ctx, it.name, iw);
    const baseY = y + ch - (cols === 2 ? 30 : 24);
    const nameY = baseY - (cols === 2 ? 44 : 38) - (nameLines.length - 1) * 32;
    nameLines.forEach((l, k) => ctx.fillText(l, ix, nameY + k * 32));
    font(ctx, 660, priceSize, 'display');
    const price = it.price ? it.price.toLocaleString('en-US') : 'Free';
    const pw = ctx.measureText(price).width;
    font(ctx, 600, 20, 'text');
    const uw = it.price ? ctx.measureText(' VP').width : 0;
    const px = cols === 2 ? ix + iw - pw - uw : ix;
    font(ctx, 660, priceSize, 'display');
    ctx.fillStyle = '#f5f5f7';
    ctx.fillText(price, px, baseY);
    if (it.price) {
      font(ctx, 600, 20, 'text');
      ctx.fillStyle = '#76767b';
      ctx.fillText(' VP', px + pw, baseY);
    }
    if (cols === 2 && it.sub) {
      font(ctx, 500, 27, 'text');
      ctx.fillStyle = '#a1a1a6';
      ctx.fillText(fit(ctx, it.sub, iw - pw - uw - 24), ix, baseY);
    }
    if (cols === 3 && it.was && it.was !== it.price) {
      font(ctx, 500, 22, 'text');
      ctx.fillStyle = '#76767b';
      const t = it.was.toLocaleString('en-US');
      const tx = ix + pw + uw + 54;
      ctx.fillText(t, tx, baseY);
      const tw = ctx.measureText(t).width;
      ctx.fillRect(tx, baseY - 8, tw, 2);
    }
    // Badges: discount (top left), owned (top right).
    if (it.discount) {
      font(ctx, 700, cols === 2 ? 26 : 22, 'text');
      const t = `-${it.discount}%`;
      const bw = ctx.measureText(t).width + 26;
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.roundRect(x + 18, y + 18, bw, 40, 20);
      ctx.fill();
      ctx.fillStyle = '#000';
      ctx.fillText(t, x + 31, y + 47);
    }
    if (it.owned) {
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(x + cw - 40, y + 40, 20, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(x + cw - 49, y + 40);
      ctx.lineTo(x + cw - 43, y + 46);
      ctx.lineTo(x + cw - 31, y + 34);
      ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = 'rgba(255,255,255,0.09)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x + 1, y + 1, cw - 2, ch - 2, r);
    ctx.stroke();
  });

  font(ctx, 500, 32, 'text');
  ctx.fillStyle = '#a1a1a6';
  ctx.fillText(fit(ctx, card.foot, W - PAD * 2), PAD, H - PAD - 52);
  font(ctx, 500, 26, 'text');
  ctx.fillStyle = '#76767b';
  ctx.fillText('SexyVal · free Valorant companion', PAD, H - PAD);

  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('The picture could not be made'))), 'image/png'));
}

async function toBase64(b: Blob): Promise<string> {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Draws the card and opens Android's share sheet with it. */
export async function shareStoreCard(card: ShareCard, fileName: string): Promise<void> {
  const blob = await drawStoreCard(card);
  await api.rpc('share:image', { name: fileName, base64: await toBase64(blob), text: `${card.title} · ${card.account} · ${card.date}` });
}

/** A rank or a match as a picture (Principle 2: shareable moments): a hero line, an accent, a grid of facts. */
export interface StatCard {
  /** "Rank" or "Match", top right beside the date. */
  kind: string;
  account: string;
  date: string;
  /** Big line: "Diamond 2", "Pearl 13–8". */
  title: string;
  /** Under it: "57 RR · peak Ascendant 1", "Won · Competitive · Jett". */
  sub: string;
  /** Rank icon or agent picture (same-origin media URL). */
  icon?: string;
  accent?: string;
  facts: { k: string; v: string; tone?: 'win' | 'loss' }[];
  foot?: string;
}

/** Draws a stat card (1080 wide, height to fit) and returns it as a PNG. */
export async function drawStatCard(card: StatCard): Promise<Blob> {
  await Promise.all([document.fonts.load('700 80px "Archivo Variable"'), document.fonts.load('500 30px "Geist Variable"')]).catch(() => undefined);
  const cols = 3;
  const rows = Math.max(1, Math.ceil(card.facts.length / cols));
  const factH = 150;
  const top = PAD + 56 + 60;
  const heroH = 260;
  const H = Math.round(top + heroH + 40 + rows * factH + (rows - 1) * GAP + 56 + 52 + PAD);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d') as Ctx;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(PAD + 120, top + 120, 0, PAD + 120, top + 120, 700);
  glow.addColorStop(0, rgba(card.accent, 0.34));
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  glyph(ctx, PAD, PAD, 52);
  font(ctx, 700, 38, 'display');
  ctx.fillStyle = '#f5f5f7';
  ctx.textBaseline = 'middle';
  ctx.fillText('SexyVal', PAD + 72, PAD + 27);
  font(ctx, 500, 30, 'text');
  ctx.fillStyle = '#a1a1a6';
  ctx.textAlign = 'right';
  ctx.fillText(`${card.kind} · ${card.date}`, W - PAD, PAD + 27);
  ctx.textAlign = 'left';

  const icon = card.icon ? await load([card.icon]) : null;
  const iconS = 200;
  let tx = PAD;
  if (icon) {
    const k = Math.min(iconS / icon.naturalWidth, iconS / icon.naturalHeight);
    ctx.drawImage(icon, PAD + (iconS - icon.naturalWidth * k) / 2, top + (heroH - icon.naturalHeight * k) / 2, icon.naturalWidth * k, icon.naturalHeight * k);
    tx = PAD + iconS + 40;
  }
  font(ctx, 700, 84, 'display');
  ctx.fillStyle = '#f5f5f7';
  ctx.fillText(fit(ctx, card.title, W - PAD - tx), tx, top + heroH / 2 - 44);
  font(ctx, 500, 34, 'text');
  ctx.fillStyle = '#a1a1a6';
  ctx.fillText(fit(ctx, card.sub, W - PAD - tx), tx, top + heroH / 2 + 30);
  font(ctx, 500, 30, 'text');
  ctx.fillStyle = '#76767b';
  ctx.fillText(fit(ctx, card.account, W - PAD - tx), tx, top + heroH / 2 + 84);

  const fw = (W - PAD * 2 - GAP * (cols - 1)) / cols;
  const fy = top + heroH + 40;
  card.facts.forEach((f, i) => {
    const x = PAD + (i % cols) * (fw + GAP);
    const y = fy + Math.floor(i / cols) * (factH + GAP);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.beginPath();
    ctx.roundRect(x, y, fw, factH, 28);
    ctx.fill();
    font(ctx, 500, 28, 'text');
    ctx.fillStyle = '#a1a1a6';
    ctx.fillText(fit(ctx, f.k, fw - 48), x + 24, y + 42);
    font(ctx, 700, 54, 'display');
    ctx.fillStyle = f.tone === 'win' ? '#32d74b' : f.tone === 'loss' ? '#ff453a' : '#f5f5f7';
    ctx.fillText(fit(ctx, f.v, fw - 48), x + 24, y + 100);
  });

  if (card.foot) {
    font(ctx, 500, 32, 'text');
    ctx.fillStyle = '#a1a1a6';
    ctx.fillText(fit(ctx, card.foot, W - PAD * 2), PAD, H - PAD - 52);
  }
  font(ctx, 500, 26, 'text');
  ctx.fillStyle = '#76767b';
  ctx.fillText('SexyVal · free Valorant companion', PAD, H - PAD);
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('The picture could not be made'))), 'image/png'));
}

/** Draws a stat card and opens Android's share sheet with it. */
export async function shareStatCard(card: StatCard, fileName: string): Promise<void> {
  const blob = await drawStatCard(card);
  await api.rpc('share:image', { name: fileName, base64: await toBase64(blob), text: `${card.title} · ${card.account}` });
}
