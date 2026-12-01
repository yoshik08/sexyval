// The SvSocket Capacitor plugin (android/.../SvSocketPlugin.kt): a TLS socket to Riot's chat service.
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface SvSocketPlugin {
  open(o: { host: string; port: number }): Promise<{ id: number }>;
  write(o: { id: number; text: string }): Promise<void>;
  close(o: { id: number }): Promise<void>;
  addListener(event: 'data', cb: (e: { id: number; text: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'closed', cb: (e: { id: number }) => void): Promise<PluginListenerHandle>;
}

export const SvSocket = registerPlugin<SvSocketPlugin>('SvSocket');
