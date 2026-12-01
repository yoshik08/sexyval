// Where the Riot Client and Valorant keep the files the desktop reads (read-only): the Riot Client's lockfile
// (local API port and password) and ShooterGame.log (region and client version). A phone has neither.
import os from 'node:os';
import path from 'node:path';

export function defaultLockfilePath(): string {
  const local = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local');
  return path.join(local, 'Riot Games', 'Riot Client', 'Config', 'lockfile');
}

export function defaultShooterLogPath(): string {
  const local = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local');
  return path.join(local, 'VALORANT', 'Saved', 'Logs', 'ShooterGame.log');
}

/** Where Valorant saves downloaded replays (one <matchId>.vrf per match). */
export function demosDir(): string {
  return process.env.SEXYVAL_DEMOS_DIR || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'VALORANT', 'Saved', 'Demos');
}

/** %LOCALAPPDATA%\SexyVal\Vault: outside the install folder and the roaming data folder; no admin rights. */
export function defaultVaultDir(): string {
  if (process.env.SEXYVAL_VAULT_DIR) return process.env.SEXYVAL_VAULT_DIR;
  return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'SexyVal', 'Vault');
}
