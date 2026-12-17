// SvNotify in a desktop browser (docs/android-port.md B14): the browser's own Notification API, which needs no
// permission prompt to be tested against (a denied browser just posts nothing).
import { WebPlugin } from '@capacitor/core';
import type { NotifyPermission, SvNotifyPlugin } from './svNotify';

const state = (): NotifyPermission => {
  if (typeof Notification === 'undefined') return 'denied';
  return Notification.permission === 'granted' ? 'granted' : Notification.permission === 'denied' ? 'denied' : 'prompt';
};

export class SvNotifyWeb extends WebPlugin implements SvNotifyPlugin {
  async state(): Promise<{ permission: NotifyPermission }> {
    return { permission: state() };
  }

  async request(): Promise<{ permission: NotifyPermission }> {
    if (state() === 'prompt') await Notification.requestPermission().catch(() => undefined);
    return { permission: state() };
  }

  async show(o: { title: string; body: string; nav?: string }): Promise<{ posted: boolean }> {
    if (state() !== 'granted') return { posted: false };
    const n = new Notification(o.title, { body: o.body });
    n.onclick = () => o.nav && this.notifyListeners('open', { nav: o.nav });
    return { posted: true };
  }

  async cancel(): Promise<void> {}

  async openSettings(): Promise<void> {}
}
