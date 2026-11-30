import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { builtinModules } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(scriptDir, '..');
const testsDir = path.join(desktopRoot, 'src', 'main', '__tests__');

const testFiles = fs
  .readdirSync(testsDir)
  .filter((name) => name.endsWith('.test.ts'))
  .map((name) => path.join(testsDir, name));

const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-proxy-tests-'));
const nodeBuiltins = new Set([
  ...builtinModules,
  ...builtinModules.map((m) => `node:${m}`),
  'electron'
]);

try {
  const builtTests = [];
  for (const entry of testFiles) {
    const baseName = path.basename(entry, '.ts');
    await build({
      configFile: false,
      logLevel: 'silent',
      ssr: {
        noExternal: true
      },
      build: {
        outDir,
        emptyOutDir: false,
        ssr: entry,
        target: 'node22',
        rollupOptions: {
          external: (id) => nodeBuiltins.has(id),
          output: {
            format: 'es',
            entryFileNames: `${baseName}.mjs`
          }
        }
      }
    });
    builtTests.push(path.join(outDir, `${baseName}.mjs`));
  }

  execFileSync(process.execPath, ['--test', ...builtTests], {
    stdio: 'inherit',
    cwd: desktopRoot
  });
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
