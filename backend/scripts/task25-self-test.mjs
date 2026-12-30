import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';

const root = resolve(import.meta.dirname, '..');
const native = process.argv.includes('--native');
if (!existsSync(resolve(root, 'node_modules'))) {
  console.error('node_modules is missing. Run pnpm install first.');
  process.exit(2);
}
if (native && !process.env.TEST_DATABASE_URL?.includes('test')) {
  console.error('Native mode requires TEST_DATABASE_URL whose database name contains "test".');
  process.exit(2);
}
const environment = {
  ...process.env,
  ...(native
    ? { NATIVE_POSTGRES: 'true', NATIVE_POSTGRES_17: 'true' }
    : {}),
};
const packageManager = resolvePnpmCommand();
const scripts = [
  'typecheck',
  'lint',
  'build',
  'test:task25',
  'test:task25:integration',
];
for (const script of scripts) {
  const code = await run(
    packageManager.command,
    [...packageManager.prefixArgs, 'run', script],
  );
  if (code !== 0) process.exit(code);
}
console.log(
  native
    ? 'Task 25 native self-test passed. Official SEP sandbox remains a separate release gate.'
    : 'Task 25 local self-test passed. Official SEP sandbox remains a separate release gate.',
);

function run(command, args) {
  return new Promise((resolveExit, reject) => {
    const child = spawn(command, args, {
      cwd: root,
      env: environment,
      stdio: 'inherit',
      // Never combine an argument array with shell:true. Apart from Node's
      // DEP0190 warning, Windows paths such as `C:\\Program Files\\...`
      // are then reparsed by cmd.exe and can be truncated to `C:\\Program`.
      shell: false,
    });
    child.once('error', reject);
    child.once('exit', (code, signal) =>
      signal
        ? reject(new Error(`${command} terminated by ${signal}`))
        : resolveExit(code ?? 1),
    );
  });
}

function resolvePnpmCommand() {
  const execPath = process.env.npm_execpath;
  if (execPath && /pnpm/i.test(execPath)) {
    // `pnpm run` exposes its JavaScript entry point through npm_execpath.
    // Launching that file with node avoids cmd.exe entirely and preserves
    // paths containing spaces on Windows.
    return { command: process.execPath, prefixArgs: [execPath] };
  }

  if (process.platform === 'win32') {
    // .cmd files require cmd.exe on Windows. Invoke cmd.exe explicitly rather
    // than enabling spawn's shell option with a separate args array.
    return {
      command: process.env.ComSpec || 'cmd.exe',
      prefixArgs: ['/d', '/s', '/c', 'pnpm.cmd'],
    };
  }

  return { command: 'pnpm', prefixArgs: [] };
}
