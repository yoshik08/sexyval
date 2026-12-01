// Runs before any renderer module: the renderer reads window.sexyval when its modules load (renderer/src/lib/api.ts).
import { createMockBridge } from './mock/bridge';
import { MEDIA } from './platform/android';
import { setMediaBase } from '../renderer/src/lib/media';

window.sexyval = createMockBridge();
setMediaBase(MEDIA);
// Scopes the Android-only CSS (renderer/src/styles.css, "Android shell").
document.documentElement.classList.add('m-shell');
