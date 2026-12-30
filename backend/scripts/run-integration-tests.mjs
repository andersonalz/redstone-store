import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import EmbeddedPostgres from 'embedded-postgres';
import { PGlite } from '@electric-sql/pglite';

const require = createRequire(import.meta.url);
const { fromNodeSocket } = require('pg-gateway/node');

const backendRoot = resolve(import.meta.dirname, '..');
const externalUrl = process.env.TEST_DATABASE_URL?.trim();
let embedded;
let reportDirectory;
let pgliteGateway;
let pgliteDatabase;
let finalExitCode = 1;

try {
  let databaseUrl = externalUrl;
  if (!databaseUrl && process.env.INTEGRATION_DATABASE_MODE === 'pglite') {
    const port = await availablePort();
    pgliteDatabase = new PGlite();
    await pgliteDatabase.waitReady;
    pgliteGateway = createServer(async (socket) => {
      await fromNodeSocket(socket, {
        auth: { method: 'trust' },
        async onMessage(data, state) {
          if (!state.isAuthenticated) return;
          return pgliteDatabase.execProtocolRaw(data);
        },
      });
    });
    await new Promise((resolveListen, rejectListen) => {
      pgliteGateway.once('error', rejectListen);
      pgliteGateway.listen(port, '127.0.0.1', resolveListen);
    });
    databaseUrl =
      `postgresql://redstone_test:redstone_test_password@127.0.0.1:${port}/redstone_test`;
  }
  if (!databaseUrl) {
    if (typeof process.getuid === 'function' && process.getuid() === 0) {
      throw new Error(
        'Embedded PostgreSQL cannot run as root. Set TEST_DATABASE_URL to a dedicated test database, or run this command as a non-root user.',
      );
    }
    const port = await availablePort();
    const databaseDir = await mkdtemp(join(tmpdir(), 'redstone-integration-pg-'));
    embedded = new EmbeddedPostgres({
      databaseDir,
      port,
      user: 'redstone_test',
      password: 'redstone_test_password',
      persistent: false,
      // Windows locale defaults can create WIN1252 databases, which cannot
      // store the Persian checkout fixtures. Match production UTF-8 explicitly.
      initdbFlags: ['--encoding=UTF8', '--locale=C'],
      onLog: () => undefined,
      onError: (error) => {
        if (process.env.DEBUG_INTEGRATION_DB === 'true') {
          console.error(error);
        }
      },
    });
    await embedded.initialise();
    await embedded.start();
    await embedded.createDatabase('redstone_test');
    databaseUrl =
      `postgresql://redstone_test:redstone_test_password@127.0.0.1:${port}/redstone_test`;
  }

  const environment = {
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: databaseUrl,
    TEST_DATABASE_URL: databaseUrl,
    DATABASE_SSL: 'false',
    DATABASE_SSL_REJECT_UNAUTHORIZED: 'true',
    FRONTEND_URL: 'http://store.example.test',
    BACKEND_PUBLIC_URL: 'http://api.example.test',
    PAYMENT_CALLBACK_BASE_URL: 'http://api.example.test',
    COOKIE_DOMAIN: '',
    SESSION_SECRET: 'integration-session-secret-32-characters-minimum',
    SEP_ENABLED: 'true',
    SEP_TERMINAL_ID: '15445928',
    SEP_MERCHANT_ID: 'integration-merchant',
    SEP_USERNAME: 'integration-user',
    SEP_PASSWORD: 'integration-password',
    SEP_REQUEST_TIMEOUT_MS: '1000',
    ENABLE_SWAGGER: 'false',
    RESERVATION_EXPIRY_ENABLED: 'false',
    PAYMENT_RECONCILIATION_ENABLED: 'false',
    PAYMENT_RECONCILIATION_AUTOKICK_ENABLED: 'false',
    OUTBOX_DISPATCH_ENABLED: 'false',
  };

  reportDirectory = await mkdtemp(join(tmpdir(), 'redstone-integration-report-'));
  const reportFile = join(reportDirectory, 'jest.json');
  const jestArgs = [
    resolve(backendRoot, 'node_modules/jest/bin/jest.js'),
    '--config',
    resolve(backendRoot, 'jest.config.integration.ts'),
    '--runInBand',
    '--json',
    `--outputFile=${reportFile}`,
  ];
  if (process.env.INTEGRATION_TEST_PATH?.trim()) {
    jestArgs.push('--runTestsByPath', resolve(backendRoot, process.env.INTEGRATION_TEST_PATH.trim()));
  }
  if (process.env.INTEGRATION_TEST_NAME?.trim()) {
    jestArgs.push('--testNamePattern', process.env.INTEGRATION_TEST_NAME.trim());
  }
  const childExitCode = await run(
    process.execPath,
    jestArgs,
    environment,
  );
  const report = await readJestReport(reportFile);
  const failed =
    childExitCode !== 0 ||
    report.numFailedTests > 0 ||
    report.numFailedTestSuites > 0 ||
    report.success !== true;
  finalExitCode = failed ? 1 : 0;
  if (!failed) {
    process.stdout.write('\n0 failed\nAll P0 scenarios passed\n');
  }
} catch (error) {
  console.error(
    error instanceof Error ? error.message : 'Integration test runner failed.',
  );
  finalExitCode = 1;
} finally {
  if (embedded) {
    await embedded.stop();
  }
  if (pgliteGateway) {
    await new Promise((resolveClose) => pgliteGateway.close(resolveClose));
  }
  if (pgliteDatabase) {
    await pgliteDatabase.close();
  }
  if (reportDirectory) {
    await rm(reportDirectory, { recursive: true, force: true });
  }
}

// This process is itself launched as a child by run-task25-integration.mjs.
// On Windows we observed process.exitCode being lost while native handles were
// shutting down, which allowed a failed Jest suite to look successful to the
// parent. All asynchronous cleanup is complete here, so exit explicitly.
process.exit(finalExitCode);

async function readJestReport(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    throw new Error('Integration test report is missing or invalid; refusing a false-green result.');
  }
}

function availablePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('Could not allocate a PostgreSQL test port.'));
        return;
      }
      const { port } = address;
      server.close((error) =>
        error ? reject(error) : resolvePort(port),
      );
    });
  });
}

function run(command, args, environment) {
  return new Promise((resolveExit, reject) => {
    const child = spawn(command, args, {
      cwd: backendRoot,
      env: environment,
      stdio: 'inherit',
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (signal) {
        reject(new Error(`Integration tests terminated by ${signal}.`));
        return;
      }
      resolveExit(code ?? 1);
    });
  });
}
