import { checkEnvelope, ID_FILE, keepSnapshots, MATCH_FILE, MAX_PAYLOAD_BYTES, missingOnly, VAULT_FILES, VAULT_HEADER, VAULT_MAGIC, VAULT_SCHEMA, type VaultCheck, type VaultEnvelope, type VaultFile, type VaultPayload } from '../../shared/vault';
import type { VaultStatus } from '../../shared/features';
import { sha256Hex } from '../../shared/sha256';
import { files, fromUtf8, gunzip, gzip, log, randomHex, unref, utf8 } from '../io';

const sha256 = sha256Hex;
const CURRENT = 'sexyval.sxyval';
const DEBOUNCE_MS = 2 * 60_000;
const MIN_INTERVAL_MS = 10 * 60_000;
const REMIND_EVERY = 30 * 24 * 60 * 60_000;

export async function encodeVault(env: VaultEnvelope): Promise<Uint8Array> {
  const head = utf8(VAULT_HEADER);
  const body = await gzip(utf8(JSON.stringify(env)));
  const out = new Uint8Array(head.length + body.length);
  out.set(head);
  out.set(body, head.length);
  return out;
}

/** File bytes → validated payload. Also accepts the 1.6 JSON backup (schema 0, migrated). */
export async function decodeVault(buf: Uint8Array): Promise<VaultCheck> {
  try {
    if (fromUtf8(buf.subarray(0, VAULT_HEADER.length)) === VAULT_HEADER) {
      const json = fromUtf8(await gunzip(buf.subarray(VAULT_HEADER.length), MAX_PAYLOAD_BYTES + 1024 * 1024));
      return checkEnvelope(JSON.parse(json), sha256);
    }
    if (buf.length > MAX_PAYLOAD_BYTES) return { ok: false, error: 'File is too large' };
    const legacy = JSON.parse(fromUtf8(buf));
    if (legacy?.app !== 'SexyVal' || typeof legacy.files !== 'object') return { ok: false, error: 'Not a SexyVal vault or backup file' };
    const payloadText = JSON.stringify(legacy);
    return checkEnvelope({ magic: VAULT_MAGIC, schema: 0, createdAt: Number(legacy.exportedAt) || 0, appVersion: String(legacy.version ?? '?'), reason: 'export', sha256: sha256(payloadText), payloadText }, sha256);
  } catch (e) {
    return { ok: false, error: `Unreadable file: ${(e as Error).message}` };
  }
}

interface State {
  lastSnapshotAt?: number;
  lastError?: string;
  reminders: boolean;
  lastReminderAt: number;
  recoveredAt?: number;
  recoveredFiles?: number;
}

/**
 * The vault keeps a validated copy of SexyVal's own data so a broken file, a reinstall or a bad import
 * can't take it with it. It is a backup, not the live database: services keep their own files.
 */
export class VaultService {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<void> | null = null;
  private state: State = { reminders: true, lastReminderAt: 0 };

  constructor(
    private readonly dataDir: (...p: string[]) => string,
    private readonly appVersion: string,
    /** Outside the app's data folder (desktop: %LOCALAPPDATA%\SexyVal\Vault, main/riot/localPaths.ts). */
    readonly root: string,
  ) {}

  private p(...x: string[]) {
    return files.join(this.root, ...x);
  }

  async init(): Promise<void> {
    await files.mkdir(this.p('history'));
    await files.mkdir(this.p('matches'));
    try {
      this.state = { ...this.state, ...JSON.parse(await files.readText(this.p('vault-state.json'))) };
    } catch {
      // First run: the first reminder comes a few days in, not on day one.
      this.state.lastReminderAt = Date.now() - REMIND_EVERY + 3 * 24 * 60 * 60_000;
    }
    // Leftovers of an interrupted write: never valid, never read.
    for (const f of await files.list(this.root).catch(() => [])) if (f.endsWith('.tmp')) await files.remove(this.p(f));
  }

  private async saveState(): Promise<void> {
    await files.writeText(this.p('vault-state.json'), JSON.stringify(this.state)).catch(() => undefined);
  }

  private async readFile(file: string): Promise<VaultCheck> {
    try {
      return decodeVault(await files.readBytes(file));
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  private async historyFiles(): Promise<string[]> {
    return (await files.list(this.p('history')).catch(() => [] as string[])).filter((f) => f.endsWith('.sxyval')).sort().reverse();
  }

  /** The newest valid snapshot: the current file, else the newest valid history entry. */
  async best(): Promise<{ file: string; check: Extract<VaultCheck, { ok: true }> } | null> {
    for (const f of [this.p(CURRENT), ...(await this.historyFiles()).map((h) => this.p('history', h))]) {
      const c = await this.readFile(f);
      if (c.ok) return { file: f, check: c };
    }
    return null;
  }

  // ---------- collecting ----------

  private async collect(includeMatches: boolean): Promise<VaultPayload> {
    const payloadFiles: VaultPayload['files'] = {};
    for (const f of VAULT_FILES) {
      try {
        payloadFiles[f] = JSON.parse(await files.readText(this.dataDir(f)));
      } catch {
        // missing or mid-write: the previous snapshot still has it
      }
    }
    const mmrUpdates: Record<string, unknown> = {};
    for (const f of await files.list(this.dataDir('mmr-updates')).catch(() => [] as string[])) {
      if (!ID_FILE.test(f)) continue;
      try {
        mmrUpdates[f] = JSON.parse(await files.readText(this.dataDir('mmr-updates', f)));
      } catch {
        // skip a file being written
      }
    }
    const mastery: Record<string, unknown> = {};
    for (const f of await files.list(this.dataDir('mastery')).catch(() => [] as string[])) {
      if (!ID_FILE.test(f)) continue;
      try {
        mastery[f] = JSON.parse(await files.readText(this.dataDir('mastery', f)));
      } catch {
        // skip a file being written
      }
    }
    const matchNames = (await files.list(this.dataDir('matches')).catch(() => [] as string[])).filter((f) => MATCH_FILE.test(f));
    const payload: VaultPayload = { files: payloadFiles, mmrUpdates, mastery, matchCount: matchNames.length };
    if (includeMatches) {
      payload.matches = {};
      const mirror = new Set(await files.list(this.p('matches')).catch(() => [] as string[]));
      for (const f of new Set([...matchNames, ...[...mirror].filter((x) => MATCH_FILE.test(x))])) {
        const src = matchNames.includes(f) ? this.dataDir('matches', f) : this.p('matches', f);
        try {
          payload.matches[f] = JSON.parse(await files.readText(src));
        } catch {
          // skip
        }
      }
      payload.matchCount = Object.keys(payload.matches).length;
    }
    // Settings: never the HenrikDev key or machine-specific values.
    const s = payloadFiles['settings.json'] as Record<string, unknown> | undefined;
    if (s) for (const k of ['henrikKey', 'window', 'stretchDevice', 'overlayDisplay', 'valWebSync']) delete s[k];
    return payload;
  }

  private envelope(payload: VaultPayload, reason: VaultEnvelope['reason']): VaultEnvelope {
    const payloadText = JSON.stringify(payload);
    return { magic: VAULT_MAGIC, schema: VAULT_SCHEMA, createdAt: Date.now(), appVersion: this.appVersion, reason, sha256: sha256(payloadText), payloadText };
  }

  /** Match files never change once cached: copy the new ones only. */
  private async mirrorMatches(): Promise<number> {
    const have = new Set(await files.list(this.p('matches')).catch(() => [] as string[]));
    let n = 0;
    for (const f of await files.list(this.dataDir('matches')).catch(() => [] as string[])) {
      if (!MATCH_FILE.test(f) || have.has(f)) continue;
      await files.copy(this.dataDir('matches', f), this.p('matches', f)).catch(() => undefined);
      n++;
    }
    return n;
  }

  // ---------- snapshots ----------

  /**
   * Atomic: write a temp file, read it back and verify the checksum, move the old current into history,
   * then rename. A crash at any step leaves the previous valid snapshot in place.
   */
  snapshot(reason: VaultEnvelope['reason'] = 'auto'): Promise<void> {
    this.running ??= (async () => {
      try {
        const env = this.envelope(await this.collect(false), reason);
        const tmp = this.p(`${CURRENT}.${randomHex(4)}.tmp`);
        await files.writeBytes(tmp, await encodeVault(env));
        const verify = await this.readFile(tmp);
        if (!verify.ok) throw new Error(`verification failed: ${verify.error}`);
        const cur = await this.readFile(this.p(CURRENT));
        if (cur.ok) await files.copy(this.p(CURRENT), this.p('history', `sexyval-${new Date(cur.envelope.createdAt).toISOString().replace(/[:.]/g, '-')}.sxyval`));
        else await files.rename(this.p(CURRENT), this.p(`${CURRENT}.corrupt-${Date.now()}`)).catch(() => undefined);
        await files.rename(tmp, this.p(CURRENT));
        await this.prune();
        const mirrored = await this.mirrorMatches();
        this.state.lastSnapshotAt = env.createdAt;
        this.state.lastError = undefined;
        log.info(`vault: snapshot (${reason}), ${Math.round(env.payloadText.length / 1024)} KB, ${mirrored} new matches mirrored`);
      } catch (e) {
        this.state.lastError = (e as Error).message;
        log.warn('vault snapshot failed', e);
      } finally {
        await this.saveState();
      }
    })().finally(() => (this.running = null));
    return this.running;
  }

  private async prune(): Promise<void> {
    const hist = await this.historyFiles();
    const times = new Map<number, string>();
    for (const f of hist) {
      const m = /^sexyval-(\d{4})-(\d\d)-(\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z\.sxyval$/.exec(f);
      if (m) times.set(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], +m[7]), f);
    }
    const keep = keepSnapshots([...times.keys()]);
    for (const [t, f] of times) if (!keep.has(t)) await files.remove(this.p('history', f));
  }

  /** A covered file was written: snapshot after a quiet spell, at most every 10 minutes. */
  markDirty(): void {
    if (this.timer) return;
    const since = Date.now() - (this.state.lastSnapshotAt ?? 0);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.snapshot('auto');
    }, Math.max(DEBOUNCE_MS, MIN_INTERVAL_MS - since));
    unref(this.timer);
  }

  /** Called for every JSON write in the data folder (paths.ts). */
  covers(file: string): boolean {
    const base = files.basename(file);
    const dir = files.basename(files.dirname(file));
    return (VAULT_FILES as readonly string[]).includes(base) || dir === 'mmr-updates' || dir === 'mastery' || dir === 'matches';
  }

  // ---------- recovery ----------

  /**
   * Startup (before settings and services load): after a reinstall or a lost file, bring back what is
   * missing from the newest valid snapshot. Existing files are never touched: newer data wins.
   */
  async recoverMissing(): Promise<{ restored: string[]; from?: string }> {
    const best = await this.best();
    if (!best) return { restored: [] };
    if (best.file !== this.p(CURRENT)) {
      log.warn('vault: current snapshot invalid, using a history copy');
      await files.rename(this.p(CURRENT), this.p(`${CURRENT}.corrupt-${Date.now()}`)).catch(() => undefined);
      await files.copy(best.file, this.p(CURRENT));
    }
    const p = best.check.payload;
    const restored: string[] = [];
    const exists = async (f: string) => (await files.stat(f)) != null;
    for (const f of Object.keys(p.files) as VaultFile[]) {
      if (await exists(this.dataDir(f))) continue;
      await files.mkdir(files.dirname(this.dataDir(f)));
      await files.writeText(this.dataDir(f), JSON.stringify(p.files[f]));
      restored.push(f);
    }
    await files.mkdir(this.dataDir('mmr-updates'));
    const haveMmr = new Set(await files.list(this.dataDir('mmr-updates')).catch(() => [] as string[]));
    for (const f of missingOnly(Object.keys(p.mmrUpdates), haveMmr)) {
      await files.writeText(this.dataDir('mmr-updates', f), JSON.stringify(p.mmrUpdates[f]));
      restored.push(`mmr-updates/${f}`);
    }
    if (p.mastery) {
      await files.mkdir(this.dataDir('mastery'));
      const haveMastery = new Set(await files.list(this.dataDir('mastery')).catch(() => [] as string[]));
      for (const f of missingOnly(Object.keys(p.mastery), haveMastery)) {
        await files.writeText(this.dataDir('mastery', f), JSON.stringify(p.mastery[f]));
        restored.push(`mastery/${f}`);
      }
    }
    await files.mkdir(this.dataDir('matches'));
    const haveMatches = new Set(await files.list(this.dataDir('matches')).catch(() => [] as string[]));
    let m = 0;
    for (const f of missingOnly((await files.list(this.p('matches')).catch(() => [] as string[])).filter((x) => MATCH_FILE.test(x)), haveMatches)) {
      await files.copy(this.p('matches', f), this.dataDir('matches', f)).catch(() => undefined);
      m++;
    }
    if (m) restored.push(`${m} cached matches`);
    if (restored.length) {
      this.state.recoveredAt = Date.now();
      this.state.recoveredFiles = restored.length;
      await this.saveState();
      log.info(`vault: restored ${restored.length} missing item(s) from ${files.basename(best.file)}`);
    }
    return { restored, from: best.file };
  }

  /** Overwrite the current data with a snapshot or an imported file (after a safety snapshot). Caller relaunches. */
  async restore(check: Extract<VaultCheck, { ok: true }>): Promise<number> {
    await this.snapshot('before-restore');
    const p = check.payload;
    let n = 0;
    for (const f of Object.keys(p.files) as VaultFile[]) {
      let v = p.files[f];
      // The vault never carries secrets or machine values: keep this PC's (HenrikDev key, window, displays).
      if (f === 'settings.json' && v && typeof v === 'object') {
        const here = await files.readText(this.dataDir(f)).then((t) => JSON.parse(t), () => ({}));
        v = { ...(v as object), ...Object.fromEntries(['henrikKey', 'window', 'stretchDevice', 'overlayDisplay', 'valWebSync'].filter((k) => k in here).map((k) => [k, here[k]])) };
      }
      await files.writeText(this.dataDir(f), JSON.stringify(v));
      n++;
    }
    await files.mkdir(this.dataDir('mmr-updates'));
    for (const [f, v] of Object.entries(p.mmrUpdates)) {
      await files.writeText(this.dataDir('mmr-updates', f), JSON.stringify(v));
      n++;
    }
    if (p.mastery) {
      await files.mkdir(this.dataDir('mastery'));
      for (const [f, v] of Object.entries(p.mastery)) {
        await files.writeText(this.dataDir('mastery', f), JSON.stringify(v));
        n++;
      }
    }
    if (p.matches) {
      await files.mkdir(this.dataDir('matches'));
      const have = new Set(await files.list(this.dataDir('matches')).catch(() => [] as string[]));
      for (const [f, v] of Object.entries(p.matches)) if (!have.has(f)) await files.writeText(this.dataDir('matches', f), JSON.stringify(v));
    }
    return n;
  }

  async restoreVersion(name: string): Promise<number> {
    const file = name === CURRENT ? this.p(CURRENT) : this.p('history', files.basename(name));
    const c = await this.readFile(file);
    if (!c.ok) throw new Error(c.error);
    return this.restore(c);
  }

  async importFile(file: string): Promise<{ count: number; createdAt: number }> {
    const c = await this.readFile(file);
    if (!c.ok) throw new Error(c.error);
    return { count: await this.restore(c), createdAt: c.envelope.createdAt };
  }

  /** The same from bytes (a file picked on a phone has no path the app can read). */
  async importBytes(data: Uint8Array): Promise<{ count: number; createdAt: number }> {
    const c = await decodeVault(data);
    if (!c.ok) throw new Error(c.error);
    return { count: await this.restore(c), createdAt: c.envelope.createdAt };
  }

  /** A portable copy as bytes, checked before it is handed out (the shell saves it where the user picks). */
  async exportBytes(includeMatches: boolean): Promise<Uint8Array> {
    const buf = await encodeVault(this.envelope(await this.collect(includeMatches), 'export'));
    const v = await decodeVault(buf);
    if (!v.ok) throw new Error(`Export didn’t verify: ${v.error}`);
    return buf;
  }

  /** Portable copy (optionally with every cached match). Holds no logins: it restores data, not a session. */
  async exportTo(file: string, includeMatches: boolean): Promise<number> {
    const env = this.envelope(await this.collect(includeMatches), 'export');
    const buf = await encodeVault(env);
    await files.writeBytes(file, buf);
    const v = await this.readFile(file);
    if (!v.ok) throw new Error(`Export didn’t verify: ${v.error}`);
    return buf.length;
  }

  // ---------- status / reminder ----------

  async status(): Promise<VaultStatus> {
    const cur = await this.readFile(this.p(CURRENT));
    const st = await files.stat(this.p(CURRENT));
    const versions: VaultStatus['versions'] = [];
    if (cur.ok && st) versions.push({ name: CURRENT, createdAt: cur.envelope.createdAt, size: st.size, ok: true, reason: cur.envelope.reason, appVersion: cur.envelope.appVersion });
    for (const h of await this.historyFiles()) {
      const c = await this.readFile(this.p('history', h));
      const s = await files.stat(this.p('history', h));
      versions.push({ name: h, createdAt: c.ok ? c.envelope.createdAt : (s?.mtimeMs ?? 0), size: s?.size ?? 0, ok: c.ok, reason: c.ok ? c.envelope.reason : undefined, appVersion: c.ok ? c.envelope.appVersion : undefined, error: c.ok ? undefined : c.error });
    }
    const mirrored = (await files.list(this.p('matches')).catch(() => [] as string[])).length;
    const health: VaultStatus['health'] = cur.ok ? 'ok' : !st ? (versions.some((v) => v.ok) ? 'recovered' : 'none') : versions.some((v) => v.ok) ? 'recovered' : 'corrupt';
    return {
      location: this.root,
      health,
      error: cur.ok ? this.state.lastError : st ? cur.error : this.state.lastError,
      lastSnapshotAt: cur.ok ? cur.envelope.createdAt : this.state.lastSnapshotAt,
      size: st?.size,
      matchesMirrored: mirrored,
      matchCount: cur.ok ? cur.payload.matchCount : undefined,
      versions,
      reminders: this.state.reminders,
      recoveredAt: this.state.recoveredAt,
      recoveredFiles: this.state.recoveredFiles,
    };
  }

  /** Cheap, synchronous view for the health panel (no file reads). */
  quickHealth(): { lastSnapshotAt?: number; error?: string } {
    return { lastSnapshotAt: this.state.lastSnapshotAt, error: this.state.lastError };
  }

  reminderDue(): boolean {
    return this.state.reminders && !!this.state.lastSnapshotAt && Date.now() - this.state.lastReminderAt > REMIND_EVERY;
  }

  async reminderSeen(disable: boolean): Promise<void> {
    this.state.lastReminderAt = Date.now();
    if (disable) this.state.reminders = false;
    await this.saveState();
  }

  async setReminders(on: boolean): Promise<void> {
    this.state.reminders = on;
    await this.saveState();
  }
}
