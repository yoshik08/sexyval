import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default tseslint.config(
  // .claude/.agents hold installed design skills (third-party scripts), not project code.
  // android/ holds Kotlin/Gradle plus the web build Capacitor copies in: no project JS/TS lives there.
  { ignores: ['dist-electron/**', 'dist-renderer/**', 'dist-mobile/**', 'android/**', 'release/**', 'node_modules/**', 'screenshots/**', '.claude/**', '.agents/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['renderer/**/*.{ts,tsx}', 'mobile/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: { ...reactHooks.configs.recommended.rules },
  },
  // Portable code runs on desktop and in the Android WebView (docs/android-port.md B2): no Node, Electron or undici.
  {
    files: ['core/**/*.ts', 'shared/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['electron', 'electron/*', 'undici', 'node:*', 'fs', 'path', 'crypto', 'zlib', 'os', 'child_process'], message: 'core/ and shared/ must stay platform-neutral: go through core/platform.ts.' },
            { group: ['**/main/**', '**/renderer/**', '**/mobile/**'], message: 'core/ and shared/ never depend on a shell: main/ (Electron), mobile/ (Android) or renderer/ (UI).' },
          ],
        },
      ],
      'no-restricted-globals': ['error', { name: 'Buffer', message: 'Not in the Android WebView: use Uint8Array / btoa.' }, { name: 'process', message: 'Not in the Android WebView: take config through core/platform.ts.' }],
    },
  },
  { files: ['**/*.{js,mjs,cjs}'], languageOptions: { globals: { ...globals.node } } },
);
