// Runs the Android Gradle wrapper with the given tasks (gradlew.bat on Windows, ./gradlew elsewhere), from any cwd.
// Usage: node scripts/gradle.mjs assembleDebug
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const androidDir = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'android');
const win = process.platform === 'win32';
// Absolute path: cmd.exe may be set not to look in the current folder (NoDefaultCurrentDirectoryInExePath).
const wrapper = path.join(androidDir, win ? 'gradlew.bat' : 'gradlew');
const r = spawnSync(win ? `"${wrapper}"` : wrapper, process.argv.slice(2), { cwd: androidDir, stdio: 'inherit', shell: win });
process.exit(r.status ?? 1);
