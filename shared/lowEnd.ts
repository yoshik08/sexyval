// Lightweight mode on low-end phones (docs/android-design.md C7): html.lite turns off transitions, GSAP work and
// backdrop blur. Chrome reports deviceMemory rounded (0.25 … 8 GB) and may leave it out; no number means "not low end".
export function isLowEndDevice(o: { deviceMemory?: number; cores?: number }): boolean {
  if (typeof o.deviceMemory === 'number' && o.deviceMemory > 0 && o.deviceMemory <= 4) return true;
  return typeof o.cores === 'number' && o.cores > 0 && o.cores <= 4;
}
