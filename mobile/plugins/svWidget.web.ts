// SvWidget in a desktop browser (docs/android-port.md B14): there is no home screen, so it keeps the last values for
// the browser harness to read (window.__svWidget).
import { WebPlugin } from '@capacitor/core';
import type { SvWidgetPlugin } from './svWidget';

const box: Record<string, unknown> = ((globalThis as Record<string, unknown>).__svWidget ??= {}) as Record<string, unknown>;

export class SvWidgetWeb extends WebPlugin implements SvWidgetPlugin {
  async setStore(o: { json: string }): Promise<void> {
    box.store = JSON.parse(o.json);
  }

  async setSkins(o: { json: string }): Promise<void> {
    box.skins = (JSON.parse(o.json) as { skins: unknown[] }).skins.length;
  }

  async configure(o: { json: string }): Promise<void> {
    box.config = JSON.parse(o.json);
  }

  /** The harness can put captures in window.__svWidget.captures to try the store-history hand-over. */
  async takeCaptures(): Promise<{ json: string }> {
    const c = box.captures ?? [];
    box.captures = [];
    return { json: JSON.stringify(c) };
  }

  async clear(): Promise<void> {
    delete box.store;
    delete box.config;
    box.cleared = true;
  }
}
