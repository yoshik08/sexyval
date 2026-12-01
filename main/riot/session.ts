// Moved to core/riot/session.ts (docs/android-port.md B2); re-exported so desktop callers and tests keep this path.
import '../platform/desktop';
export * from '../../core/riot/session';
export { defaultLockfilePath, defaultShooterLogPath } from './localPaths';
