import { describe, expect, it, vi } from 'vitest';
import { backProgress, canGoBack, handleBack, onBack, onBackChange } from '../renderer/src/shell/back';

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('Back layers', () => {
  it('reports when Back is wanted, so the root can use Android’s own back-to-home', async () => {
    const seen = vi.fn();
    const off = onBackChange(seen);
    await tick();
    expect(seen).toHaveBeenLastCalledWith(false);
    let atRoot = true;
    const tab = onBack(() => !atRoot, { wants: () => !atRoot });
    await tick();
    expect(canGoBack()).toBe(false);
    const progress = vi.fn();
    const sheet = onBack(() => true, { progress });
    await tick();
    expect(seen).toHaveBeenLastCalledWith(true);
    backProgress(0.5);
    expect(progress).toHaveBeenCalledWith(0.5);
    expect(handleBack()).toBe(true);
    sheet();
    await tick();
    expect(seen).toHaveBeenLastCalledWith(false);
    atRoot = false;
    expect(canGoBack()).toBe(true);
    tab();
    off();
  });
});
