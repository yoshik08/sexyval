// Moved to core/services/vault.ts (docs/android-port.md B2); re-exported so desktop callers and tests keep this path.
import '../platform/desktop';
export * from '../../core/services/vault';
export { defaultVaultDir } from '../riot/localPaths';
