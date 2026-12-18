import { mkdirSync } from 'node:fs';
import { defineConfig } from '@vscode/test-cli';

// VS Code's file watcher can miss files written right after their directory is
// created, so the directory the tests write to has to exist before it starts.
mkdirSync(new URL('test/fixtures/tmp', import.meta.url), { recursive: true });

export default defineConfig({
    files: 'out/test/**/*.test.js',
    // CI runs both the oldest version in `engines` and the latest release.
    version: process.env.VSCODE_VERSION ?? 'stable',
    workspaceFolder: 'test/fixtures',
    launchArgs: ['--disable-extensions'],
    mocha: {
        ui: 'tdd',
        timeout: 20000,
    },
});
