import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Always use the existing dedicated-database runner and its safety checks.
const child = spawn(process.execPath, [fileURLToPath(new URL('./run-integration-tests.mjs', import.meta.url))], {
  cwd: fileURLToPath(new URL('../', import.meta.url)),
  stdio: 'inherit',
  env: { ...process.env, INTEGRATION_TEST_PATH: 'test/integration/zarinpal.integration.spec.ts' },
});
child.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
child.on('exit', (code) => { process.exitCode = code ?? 1; });
