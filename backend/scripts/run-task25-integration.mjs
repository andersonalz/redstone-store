import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import process from 'node:process';

const backendRoot = resolve(import.meta.dirname, '..');
const native =
  process.env.NATIVE_POSTGRES === 'true' ||
  process.env.NATIVE_POSTGRES_17 === 'true';
const suites = [
  'test/integration/payment.integration.spec.ts',
  'test/integration/cancel-recheckout.integration.spec.ts',
  'test/integration/reservation-expiry.integration.spec.ts',
  ...(native ? ['test/integration/payment-recovery.native.integration.spec.ts'] : []),
];

for (const suite of suites) {
  const code = await runSuite(suite);
  if (code !== 0) {
    console.error(`Task 25 integration suite failed: ${suite} (exit ${code}).`);
    process.exit(code);
  }
}

function runSuite(suite) {
  return new Promise((resolveExit, reject) => {
    const child = spawn(
      process.execPath,
      [resolve(backendRoot, 'scripts/run-integration-tests.mjs')],
      {
        cwd: backendRoot,
        env: { ...process.env, INTEGRATION_TEST_PATH: suite },
        stdio: 'inherit',
      },
    );
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (signal) {
        reject(new Error(`Task 25 integration suite ${suite} terminated by ${signal}.`));
        return;
      }
      resolveExit(code ?? 1);
    });
  });
}
