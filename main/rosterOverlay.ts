import { BrowserWindow, screen } from 'electron';
import type { AppState, PlayerRow, Settings } from '../shared/types';
import { fitCanvas, overlayRow, PANEL_BOX, SCOREBOARD, showLoadingPanel, LOADING_FALLBACK_MS, LOADING_MAX_MS, type OverlayRow, type RosterPanel } from '../shared/rosterOverlay';
import { FADE_MS } from './overlay';
import { log } from './log';

/**
 * Ranks overlay: your team's ranks in agent select, the enemy team's ranks and peaks on the loading
 * screen, and both teams while you hold Tab in a match.
 *
 * Like the map pill (overlay.ts) it is an ordinary window: transparent, click-through, never focused,
 * no injection, hooks, memory reading or screen capture. It covers the display so each panel can sit
 * in a spot Valorant leaves empty; the rest of the window is transparent. Windows can draw it over
 * Valorant in Windowed or Windowed Fullscreen only.
 */

interface RosterContent {
  panel: RosterPanel;
  groups: { title: string; top?: number; rows: OverlayRow[] }[];
}

export const ROSTER_PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:100%;height:100%;background:transparent;overflow:hidden;user-select:none;cursor:default}
body{font-family:"Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;-webkit-font-smoothing:antialiased;color:#fff}
#stage{position:absolute;left:0;top:0;width:1920px;height:1080px;transform-origin:0 0}
.panel{position:absolute;box-sizing:border-box;opacity:0;transform:translateY(-4px);
  transition:opacity ${FADE_MS}ms cubic-bezier(.23,1,.32,1),transform ${FADE_MS}ms cubic-bezier(.23,1,.32,1)}
.panel.on{opacity:1;transform:none}
.grp{position:absolute;left:0;right:0;background:rgba(0,0,0,.86);border-radius:8px;box-shadow:inset 0 0 0 1px rgba(255,255,255,.12);padding:0 10px}
.flow .grp{position:relative;margin-bottom:8px}
.hd{height:26px;display:flex;align-items:center;font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:rgba(255,255,255,.5)}
.row{display:flex;align-items:center;gap:7px;height:var(--rh);box-sizing:border-box;border-top:1px solid rgba(255,255,255,.07);white-space:nowrap}
.row.me .nm{color:#f5d76e}
.pt{flex:none;width:14px;height:14px;border-radius:3px;font-size:9px;font-weight:700;line-height:14px;text-align:center;color:#000;background:transparent}
.pt.A{background:#4aa3ff}.pt.B{background:#f5a623}.pt.C{background:#b48cff}.pt.D{background:#3ddc97}
.ag{flex:none;width:22px;height:22px;border-radius:4px;object-fit:cover}
.nm{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;font-size:13px;font-weight:600}
.rk,.pk{flex:none;display:flex;align-items:center;gap:5px}
.rk img{width:24px;height:24px}.pk img{width:18px;height:18px;opacity:.85}
.rk span{font-size:12.5px;font-weight:600}
.rk small{font-size:11px;color:rgba(255,255,255,.55);font-weight:500}
.pk span{font-size:11px;color:rgba(255,255,255,.6)}
.pk b{font-size:9.5px;font-weight:600;letter-spacing:.06em;color:rgba(255,255,255,.35);text-transform:uppercase}
.mut{font-size:11.5px;color:rgba(255,255,255,.45)}
</style></head><body><div id="stage"></div>
<script>
const esc=(s)=>String(s==null?'':s).replace(/[&<>"]/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
// Peaks are shortened ("Asc 1") so names keep their room; the rank itself stays in full.
// Riot's tier names come in capitals ("ASCENDANT 1"); show them in title case.
const tc=(n)=>String(n||'').toLowerCase().replace(/(^|\\s)\\S/g,(c)=>c.toUpperCase());
const short=(n)=>tc(n).replace(/^Ascendant/,'Asc').replace(/^Immortal/,'Imm').replace(/^Diamond/,'Dia').replace(/^Platinum/,'Plat').replace(/^Radiant/,'Rad');
const img=(src,cls)=>src?'<img class="'+(cls||'')+'" src="'+esc(src)+'" alt="" onerror="this.remove()">':'';
function row(r){
  const rank=r.loading&&!r.rank?'<span class="mut">Loading</span>':r.rank?img(r.rank.icon)+'<span>'+esc(tc(r.rank.name))+'</span>'+(r.rr!=null?'<small>'+r.rr+' RR</small>':''):'<span class="mut">'+(r.unrated?'Unrated':'No rank')+'</span>';
  const peak=r.peak?'<b>Peak</b>'+img(r.peak.icon)+'<span>'+esc(short(r.peak.name))+'</span>':r.loading?'':'<b>Peak</b><span class="mut">None</span>';
  return '<div class="row'+(r.me?' me':'')+'"><span class="pt '+(r.party||'')+'">'+esc(r.party||'')+'</span>'+img(r.agentIcon,'ag')+'<span class="nm">'+esc(r.name)+'</span><span class="rk">'+rank+'</span><span class="pk">'+peak+'</span></div>';
}
let last='';
window.render=(c,box,frame,on)=>{
  const st=document.getElementById('stage');
  st.style.transform='translate('+frame.x+'px,'+frame.y+'px) scale('+frame.scale+')';
  if(c){
    const key=JSON.stringify([c,box]);
    if(key!==last){
      last=key;
      const flow=c.groups.every((g)=>g.top==null);
      const rh=c.panel==='scoreboard'?34:36;
      st.innerHTML='<div id="p" class="panel'+(flow?' flow':'')+'" style="left:'+box.left+'px;top:'+box.top+'px;width:'+box.width+'px;--rh:'+rh+'px">'+
        c.groups.map((g)=>'<div class="grp" style="'+(g.top!=null?'top:'+(g.top-box.top-26)+'px':'')+'"><div class="hd">'+esc(g.title)+'</div>'+g.rows.map(row).join('')+'</div>').join('')+'</div>';
    }
  }
  const p=document.getElementById('p');
  if(p) requestAnimationFrame(()=>requestAnimationFrame(()=>p.classList.toggle('on',!!on)));
};
</script></body></html>`;

export class RosterOverlay {
  private win: BrowserWindow | null = null;
  private ready: Promise<void> | null = null;
  private visible = false;
  // Loading the window is asynchronous. Only the newest request can show it.
  private revision = 0;
  private shownKey: string | null = null;
  private hideTimer: NodeJS.Timeout | null = null;
  private recheck: NodeJS.Timeout | null = null;
  private last: AppState | null | undefined = null;
  /** When the current match was first seen in game, for the loading-screen panel's timer. */
  private match: { id: string; at: number; finished: boolean } | null = null;
  private tabHeld = false;

  constructor(
    private readonly settings: () => Settings,
    /** Start or stop reading the Tab key: only while a match is on and the setting is on. */
    private readonly watchTab: (on: boolean) => void,
  ) {}

  /** Called on every state emit. */
  update(state: AppState | null | undefined): void {
    this.last = state;
    if (this.recheck) clearTimeout(this.recheck);
    this.recheck = null;
    const s = this.settings();
    const phase = state?.conn.status === 'connected' ? state.phase : null;
    const core = phase === 'ingame' ? state?.coregame : undefined;
    // A transient request failure should hide the window without restarting the loading timer.
    if (state?.phase !== 'ingame') this.match = null;
    if (core?.matchId && this.match?.id !== core.matchId) this.match = { id: core.matchId, at: Date.now(), finished: false };
    if (this.match && (core?.loading === false || (core?.roundsPlayed ?? 0) > 0)) this.match.finished = true;
    const watch = !!core?.matchId && !core.ffa && s.overlayTab;
    if (!watch) this.tabHeld = false;
    this.watchTab(watch);

    const content = this.content(state, phase, s);
    if (!content) return this.hide();
    void this.show(content);
  }

  /** From TabHold. */
  setTab(held: boolean): void {
    if (held === this.tabHeld) return;
    this.tabHeld = held;
    this.update(this.last);
  }

  relayout(): void {
    if (!this.win || this.win.isDestroyed()) return;
    this.win.setBounds(this.display().bounds);
    this.shownKey = null;
    if (this.visible) this.update(this.last);
  }

  hide(): void {
    this.revision++;
    if (!this.visible || !this.win || this.win.isDestroyed()) return;
    this.visible = false;
    this.shownKey = null;
    void this.win.webContents.executeJavaScript(`render(null, null, ${JSON.stringify(this.frame())}, false)`).catch(() => undefined);
    if (this.hideTimer) clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => {
      if (!this.visible && this.win && !this.win.isDestroyed()) this.win.hide();
    }, FADE_MS + 10);
  }

  destroy(): void {
    this.revision++;
    this.last = null;
    this.visible = false;
    if (this.hideTimer) clearTimeout(this.hideTimer);
    if (this.recheck) clearTimeout(this.recheck);
    if (this.win && !this.win.isDestroyed()) this.win.destroy();
    this.win = null;
    this.ready = null;
  }

  get webContents() {
    return this.win && !this.win.isDestroyed() && this.visible ? this.win.webContents : null;
  }

  private content(state: AppState | null | undefined, phase: AppState['phase'] | null, s: Settings): RosterContent | null {
    const rows = (list: PlayerRow[] | undefined) => (list ?? []).map(overlayRow);
    if (phase === 'pregame' && s.overlayRanks) {
      const allies = rows(state?.pregame?.allies);
      return allies.length ? { panel: 'agent-select', groups: [{ title: 'Your team', rows: allies }] } : null;
    }
    const core = phase === 'ingame' ? state?.coregame : undefined;
    if (!core?.matchId || core.ffa) return null;
    if (this.tabHeld && s.overlayTab) {
      return {
        panel: 'scoreboard',
        groups: [
          { title: 'Your team', top: SCOREBOARD.allyTop, rows: rows(core.myTeam) },
          { title: 'Enemy team', top: SCOREBOARD.enemyTop, rows: rows(core.enemyTeam) },
        ],
      };
    }
    if (s.overlayRanks && this.match && !this.match.finished) {
      const since = Date.now() - this.match.at;
      const show = showLoadingPanel({ sinceMatchMs: since, loading: core.loading, roundsPlayed: core.roundsPlayed });
      // The panel's timer can run out between state emits: look again when it would.
      if (show) {
        const limit = core.loading ? LOADING_MAX_MS : LOADING_FALLBACK_MS;
        this.recheck = setTimeout(() => this.update(this.last), limit - since + 1);
      }
      if (show && core.enemyTeam.length) return { panel: 'loading', groups: [{ title: 'Enemy team', rows: rows(core.enemyTeam) }] };
    }
    return null;
  }

  private async show(c: RosterContent): Promise<void> {
    const revision = ++this.revision;
    const win = this.ensure();
    await this.ready;
    if (revision !== this.revision || win.isDestroyed()) return;
    if (this.hideTimer) clearTimeout(this.hideTimer);
    const frame = this.frame();
    const key = JSON.stringify([c, frame]);
    if (this.visible && this.shownKey === key) return;
    const appearing = !this.visible;
    this.visible = true;
    this.shownKey = key;
    if (appearing) {
      win.setBounds(this.display().bounds);
      win.showInactive();
      win.setAlwaysOnTop(true, 'screen-saver');
      win.moveTop();
    }
    await win.webContents
      .executeJavaScript(`render(${JSON.stringify(c)}, ${JSON.stringify(PANEL_BOX[c.panel])}, ${JSON.stringify(frame)}, true)`)
      .catch((e) => log.warn('roster overlay render failed', e));
  }

  private display(): Electron.Display {
    const id = this.settings().overlayDisplay;
    return screen.getAllDisplays().find((d) => d.id === id) ?? screen.getPrimaryDisplay();
  }

  private frame() {
    return fitCanvas(this.display().bounds);
  }

  private ensure(): BrowserWindow {
    if (this.win && !this.win.isDestroyed()) return this.win;
    const b = this.display().bounds;
    const win = new BrowserWindow({
      ...b,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      title: 'Ranks',
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false, backgroundThrottling: false },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setIgnoreMouseEvents(true, { forward: true });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.on('closed', () => {
      this.win = null;
      this.ready = null;
      this.visible = false;
    });
    this.ready = win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(ROSTER_PAGE)}`).catch((e) => {
      log.warn('roster overlay load failed', e);
      if (!win.isDestroyed()) win.destroy();
    });
    this.win = win;
    return win;
  }
}
