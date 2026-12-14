// The Android app's updater (docs/android-port.md B3 "Updater"; desktop: main/update.ts with electron-updater).
// Checks the latest GitHub release's latest-android.json shortly after start and every 6 hours while the app is
// open, downloads a newer APK in the background when "Download updates automatically" is on, and installs it only
// when the user taps Update now (Android asks to confirm; nothing installs on its own mid-use). The native half,
// SvUpdatePlugin.kt, checks the APK's hash, package, version and signing key before Android sees it.
import type { UpdateStatus } from '../../shared/types';
import { ANDROID_RELEASES_URL, apkUrlAllowed, localTestUrl, parseAndroidRelease, updateErrorMessage, updateVerdict, type AndroidRelease } from '../../shared/androidUpdate';
import type { Logger } from '../../core/platform';
import type { SvUpdateInfo, SvUpdatePlugin } from '../plugins/svUpdate';
import { nativeCode } from '../plugins/riotNative';

export const FIRST_CHECK_MS = 20_000;
export const CHECK_EVERY_MS = 6 * 60 * 60_000;

export interface AndroidUpdaterDeps {
  plugin: SvUpdatePlugin;
  /** Settings › Updates: download in the background (install still waits for a tap). */
  autoDownload: () => boolean;
  onStatus: (s: UpdateStatus) => void;
  /** Once per downloaded version: the notification and toast that say it's ready. */
  onReady: (version: string) => void;
  /** Calls back whenever the app comes to the foreground (a check may be due). */
  onResume?: (cb: () => void) => void;
  /** Debug builds only (`sv:dev:updateFeed`): a feed on the PC instead of GitHub, so a debug build can update. */
  testFeed?: string | null;
  log: Logger;
  now?: () => number;
}

export class AndroidUpdater {
  status: UpdateStatus;
  private info: SvUpdateInfo | null = null;
  private release: AndroidRelease | null = null;
  private downloaded: number | null = null;
  private announced = new Set<number>();
  private running: Promise<void> | null = null;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private readonly now: () => number;

  constructor(
    private readonly deps: AndroidUpdaterDeps,
    currentVersion: string,
  ) {
    this.now = deps.now ?? Date.now;
    this.status = { state: 'idle', currentVersion, portable: false, releasesUrl: ANDROID_RELEASES_URL };
  }

  /** Reads what is installed, then checks after `firstCheckMs` and whenever a check is due (6 h, or on resume). */
  async start(firstCheckMs = FIRST_CHECK_MS): Promise<void> {
    if (!(await this.loadInfo())) return;
    if (this.status.portable) return;
    await this.deps.plugin.addListener('progress', (e) => {
      if (this.status.state === 'downloading') this.set({ progressPercent: Math.max(0, Math.min(100, Math.round(e.percent))) });
    });
    await this.deps.plugin.addListener('install', (e) => {
      if (e.status === 'failed') this.set({ state: 'downloaded', error: updateErrorMessage('install') });
      else if (e.status === 'cancelled') this.set({ error: undefined });
    });
    this.timers.push(setTimeout(() => void this.checkIfDue(), firstCheckMs));
    // Coarse on purpose: the WebView sleeps in the background, so this mostly runs while the app is open.
    this.timers.push(setInterval(() => void this.checkIfDue(), 30 * 60_000));
    this.deps.onResume?.(() => void this.checkIfDue());
  }

  stop(): void {
    this.timers.forEach((t) => clearTimeout(t));
    this.timers = [];
  }

  private async loadInfo(): Promise<boolean> {
    try {
      this.info = await this.deps.plugin.info();
    } catch (e) {
      this.deps.log.warn('updater: no native updater', e);
      this.set({ state: 'error', error: updateErrorMessage(undefined, "This build can't check for updates.") });
      return false;
    }
    // A debug build is a different app (.debug): it shows the releases link instead (Settings' "portable" branch).
    this.set({ currentVersion: this.info.versionName.replace(/-debug$/, ''), portable: this.info.debug && !this.testFeed() });
    return true;
  }

  private testFeed(): string | null {
    const f = this.deps.testFeed;
    return f && localTestUrl(f) ? f : null;
  }

  private async checkIfDue(): Promise<void> {
    const last = this.status.lastCheckedAt;
    if (last == null || this.now() - last >= CHECK_EVERY_MS) await this.checkNow();
  }

  /** "Check now", and the timer. One check (or download) at a time. */
  checkNow(): Promise<UpdateStatus> {
    return this.exclusive(async () => {
      if (!this.info && !(await this.loadInfo())) return;
      if (this.status.portable) return;
      this.set({ state: 'checking', error: undefined });
      let res;
      try {
        const feed = this.testFeed();
        res = await this.deps.plugin.manifest(feed ? { feedUrl: feed } : {});
      } catch (e) {
        this.deps.log.warn('updater: check failed', e);
        return this.set({ state: 'error', error: updateErrorMessage(nativeCode(e)), lastCheckedAt: this.now() });
      }
      // The latest release has no Android build (a desktop-only fix): nothing to install.
      if (res.status === 404 || !res.body) return this.set({ state: 'up-to-date', availableVersion: undefined, lastCheckedAt: this.now() });
      let json: unknown = null;
      try {
        json = JSON.parse(res.body);
      } catch {
        /* checked below */
      }
      const r = parseAndroidRelease(json, this.testFeed() ? (u) => apkUrlAllowed(u) || localTestUrl(u) : apkUrlAllowed);
      if (!r) {
        this.deps.log.warn('updater: unreadable latest-android.json');
        return this.set({ state: 'error', error: "GitHub's update info couldn't be read. SexyVal tries again later.", lastCheckedAt: this.now() });
      }
      const verdict = updateVerdict(this.info!, r);
      if (verdict === 'current') return this.set({ state: 'up-to-date', availableVersion: undefined, lastCheckedAt: this.now() });
      if (verdict === 'needs-newer-android') {
        return this.set({ state: 'up-to-date', availableVersion: undefined, error: `SexyVal ${r.version} needs a newer Android version.`, lastCheckedAt: this.now() });
      }
      this.release = r;
      this.deps.log.info(`updater: ${r.version} (${r.versionCode}) is out`);
      if (this.downloaded === r.versionCode) return this.set({ state: 'downloaded', availableVersion: r.version, lastCheckedAt: this.now() });
      this.set({ state: 'available', availableVersion: r.version, lastCheckedAt: this.now() });
      if (this.deps.autoDownload()) await this.download(r);
    }).then(() => this.status);
  }

  /** "Update now": downloads first if needed, then hands the APK to Android. */
  installNow(): Promise<UpdateStatus> {
    return this.exclusive(async () => {
      const r = this.release;
      if (!r || this.status.portable) return;
      if (this.downloaded !== r.versionCode && !(await this.download(r))) return;
      try {
        await this.deps.plugin.install({ versionCode: r.versionCode });
        this.set({ error: undefined });
      } catch (e) {
        const code = nativeCode(e);
        this.deps.log.warn(`updater: install ${code ?? 'failed'}`, e);
        if (code === 'missing') this.downloaded = null;
        this.set(code === 'missing' ? { state: 'available', error: undefined } : { error: updateErrorMessage(code) });
      }
    }).then(() => this.status);
  }

  private async download(r: AndroidRelease): Promise<boolean> {
    this.set({ state: 'downloading', progressPercent: 0, error: undefined });
    try {
      await this.deps.plugin.download({ url: r.url, sha256: r.sha256, size: r.size, versionCode: r.versionCode });
    } catch (e) {
      const code = nativeCode(e);
      this.deps.log.warn(`updater: download ${code ?? 'failed'}`, e);
      this.set({ state: 'error', progressPercent: undefined, error: updateErrorMessage(code) });
      return false;
    }
    this.downloaded = r.versionCode;
    this.set({ state: 'downloaded', progressPercent: undefined });
    if (!this.announced.has(r.versionCode)) {
      this.announced.add(r.versionCode);
      this.deps.onReady(r.version);
    }
    return true;
  }

  private async exclusive(fn: () => Promise<void>): Promise<void> {
    while (this.running) await this.running.catch(() => undefined);
    this.running = fn().finally(() => (this.running = null));
    return this.running;
  }

  private set(patch: Partial<UpdateStatus>): void {
    this.status = { ...this.status, ...patch };
    for (const k of Object.keys(patch) as (keyof UpdateStatus)[]) if (patch[k] === undefined) delete this.status[k];
    this.deps.onStatus(this.status);
  }
}
