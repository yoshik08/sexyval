// SvSystem in a desktop browser (B14): a new tab, a download, the browser's file input.
import { WebPlugin } from '@capacitor/core';
import type { SvSystemPlugin } from './svSystem';

export class SvSystemWeb extends WebPlugin implements SvSystemPlugin {
  async mediaCache() { return { Images: 0, Videos: 0 }; }

  /** No haptics in a desktop browser; the harness can read the last one. */
  async haptic(o: { kind: string }): Promise<void> {
    (globalThis as { __svHaptic?: string }).__svHaptic = o.kind;
  }

  async setBack(): Promise<void> {}

  async launchInfo(): Promise<{ restored: boolean }> {
    return { restored: new URLSearchParams(location.search).has('restored') };
  }

  async liveWatch(): Promise<{ running: boolean }> {
    return { running: false };
  }

  async open(o: { url: string }): Promise<void> {
    window.open(o.url, '_blank', 'noopener');
  }

  async saveFile(o: { name: string; mime: string; base64: string }): Promise<{ saved: boolean; name?: string }> {
    const bin = atob(o.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: o.mime }));
    a.download = o.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    return { saved: true, name: o.name };
  }

  /** No share sheet in a browser: the picture downloads, and the harness can read it from window.__svShared. */
  async share(o: { name: string; base64: string; text?: string }): Promise<void> {
    (globalThis as { __svShared?: unknown }).__svShared = { name: o.name, text: o.text, bytes: Math.round((o.base64.length * 3) / 4), base64: o.base64 };
    await this.saveFile({ name: o.name, mime: 'image/png', base64: o.base64 });
  }

  pickFile(o: { image?: boolean; maxBytes: number }): Promise<{ picked: boolean; name?: string; base64?: string }> {
    return new Promise((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file';
      if (o.image) input.accept = 'image/*';
      input.onchange = async () => {
        const f = input.files?.[0];
        if (!f) return resolve({ picked: false });
        if (f.size > o.maxBytes) return reject(Object.assign(new Error('File too large'), { code: 'too_large' }));
        const b = new Uint8Array(await f.arrayBuffer());
        let bin = '';
        for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
        resolve({ picked: true, name: f.name, base64: btoa(bin) });
      };
      input.click();
    });
  }
}
