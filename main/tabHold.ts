import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { VALORANT_EXE_NAME } from '../shared/boost';
import { log } from './log';

/** Windows virtual-key code for Tab: Valorant's default "hold to show scoreboard" key. */
const VK_TAB = 0x09;
/** How often the helper reads the key, in ms: quick enough that the panel follows the scoreboard. */
const EVERY_MS = 25;

/**
 * "Is Tab held while Valorant is in front?" from `stretch.exe keywatch`. The helper only reads the key's
 * state; it installs no keyboard hook and the game still receives Tab. Runs only while a match is on
 * (start/stop), so nothing reads keys in the menus or while SexyVal is idle.
 */
export class TabHold {
  private child: ChildProcess | null = null;
  private held = false;
  private failed = false;

  constructor(
    private readonly exe: string,
    private readonly onChange: (held: boolean) => void,
  ) {}

  get isHeld(): boolean {
    return this.held;
  }

  start(): void {
    if (this.child || this.failed || process.platform !== 'win32') return;
    if (!fs.existsSync(this.exe)) {
      this.failed = true;
      log.warn('tab overlay: helper missing, hold-Tab panel unavailable');
      return;
    }
    let child: ChildProcess;
    try {
      child = spawn(this.exe, ['keywatch', String(VK_TAB), VALORANT_EXE_NAME.replace(/\.exe$/i, ''), String(process.pid), String(EVERY_MS)], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    } catch (e) {
      this.failed = true;
      log.warn('tab overlay: helper failed to start', (e as Error).message);
      return;
    }
    this.child = child;
    let buf = '';
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (d: string) => {
      // An old pipe can still drain after stop() or after the next match has started.
      if (this.child !== child) return;
      buf += d;
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line === '1' || line === '0') this.set(line === '1');
      }
    });
    const ended = () => {
      if (this.child !== child) return;
      this.child = null;
      this.set(false);
    };
    child.on('error', ended);
    child.on('exit', ended);
  }

  stop(): void {
    const c = this.child;
    this.child = null;
    c?.kill();
    this.set(false);
  }

  /** Mock mode and screenshots: stand in for the key. */
  simulate(held: boolean): void {
    this.set(held);
  }

  private set(now: boolean): void {
    if (now === this.held) return;
    this.held = now;
    this.onChange(now);
  }
}
