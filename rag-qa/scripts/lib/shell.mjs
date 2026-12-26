/**
 * Shared helpers for the setup and run scripts.
 *
 * These scripts are the first thing a new user runs, so the priority is that
 * every failure explains what to do next rather than dumping a stack trace.
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const FRONTEND_DIR = path.join(ROOT, 'frontend');
export const VENV_DIR = path.join(ROOT, '.venv');

export const IS_WINDOWS = process.platform === 'win32';
export const IS_MAC = process.platform === 'darwin';
export const IS_LINUX = process.platform === 'linux';

// ── Output ───────────────────────────────────────────────────────────────────
// Colour is disabled when piped or when NO_COLOR is set, so logs stay readable
// in CI and in files.
const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, text) => (useColor ? `[${code}m${text}[0m` : text);

export const c = {
  bold: (t) => paint('1', t),
  dim: (t) => paint('2', t),
  red: (t) => paint('31', t),
  green: (t) => paint('32', t),
  yellow: (t) => paint('33', t),
  blue: (t) => paint('36', t),
};

export function heading(text) {
  console.log(`\n${c.bold(text)}`);
}

export const log = {
  step: (m) => console.log(`  ${c.blue('›')} ${m}`),
  ok: (m) => console.log(`  ${c.green('✓')} ${m}`),
  warn: (m) => console.log(`  ${c.yellow('!')} ${m}`),
  fail: (m) => console.log(`  ${c.red('✗')} ${m}`),
  info: (m) => console.log(`    ${c.dim(m)}`),
  plain: (m = '') => console.log(m),
};

/** Ends the process with a message the user can act on. */
export function bail(message, hint) {
  log.fail(message);
  if (hint) log.info(hint);
  process.exit(1);
}

// ── Process execution ────────────────────────────────────────────────────────

/**
 * On Windows, `npm`/`npx` are `.cmd` files, not PE executables — `spawn` can
 * only run them through a shell (invoking the `.cmd` name directly without
 * `shell: true` fails with EINVAL; that is a CreateProcess limitation, not a
 * choice). Node's DEP0190 warning fires specifically when `shell: true` is
 * paired with a separate, unescaped `args` array, so the fix is not to drop
 * the shell — it's to fold command + args into one pre-quoted string and pass
 * no separate args array, which is the pattern Node's own docs recommend.
 */
const SHELL_SHIMS = new Set(['npm', 'npx', 'yarn', 'pnpm']);

function needsShell(command) {
  return IS_WINDOWS && SHELL_SHIMS.has(path.basename(command).toLowerCase());
}

/** Quote an argument for cmd.exe only if it actually needs it. */
function quoteForShell(arg) {
  const text = String(arg);
  return /[\s"&|<>^]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Resolves what to actually hand to `spawn`/`spawnSync`: either the command
 * and args unchanged (the common case), or — when a shell is required — a
 * single merged command string with an empty args array.
 */
function prepare(command, args, useShell) {
  if (!useShell) return { command, args, shell: false };
  const merged = [command, ...args].map(quoteForShell).join(' ');
  return { command: merged, args: [], shell: true };
}

/**
 * Run a command to completion, streaming its output.
 * Returns the exit code rather than throwing, so callers decide what is fatal.
 */
export function run(command, args, options = {}) {
  const call = prepare(command, args, options.shell ?? needsShell(command));
  const result = spawnSync(call.command, call.args, {
    stdio: options.quiet ? 'pipe' : 'inherit',
    cwd: options.cwd ?? ROOT,
    env: { ...process.env, ...options.env },
    shell: call.shell,
    encoding: 'utf8',
    windowsHide: true,
  });
  return {
    code: result.status ?? 1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

/** Run and abort with a readable message if it fails. */
export function runOrBail(command, args, { message, hint, ...options } = {}) {
  const result = run(command, args, options);
  if (result.code !== 0) {
    bail(message ?? `\`${command} ${args.join(' ')}\` failed.`, hint);
  }
  return result;
}

/** Start a long-running process and keep a handle on it. */
export function spawnProcess(command, args, options = {}) {
  const call = prepare(command, args, options.shell ?? needsShell(command));
  return spawn(call.command, call.args, {
    stdio: options.stdio ?? 'inherit',
    cwd: options.cwd ?? ROOT,
    env: { ...process.env, ...options.env },
    shell: call.shell,
    windowsHide: true,
  });
}

/** True when a command exists on PATH. */
export function commandExists(command) {
  const finder = IS_WINDOWS ? 'where' : 'which';
  return run(finder, [command], { quiet: true }).code === 0;
}

/**
 * Kill a spawned process and everything under it.
 *
 * `child.kill()` alone only signals the immediate PID. On Windows that PID is
 * frequently `npm.cmd`, which has already handed off to a `node` process
 * running the real dev server — killing just the parent leaves that node
 * process running and holding its port, exactly the orphaned-server failure
 * this exists to prevent. `taskkill /t` kills the whole tree; POSIX processes
 * get a plain SIGTERM, which is enough since Unix shells forward signals to
 * their children by default.
 */
export function killTree(child) {
  if (!child || child.killed || child.exitCode !== null) return;
  if (IS_WINDOWS) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], {
      stdio: 'ignore',
      windowsHide: true,
    });
  } else {
    child.kill('SIGTERM');
  }
}

// ── Python discovery ─────────────────────────────────────────────────────────

/** Path to the interpreter inside the project virtualenv (may not exist yet). */
export function venvPython() {
  return IS_WINDOWS
    ? path.join(VENV_DIR, 'Scripts', 'python.exe')
    : path.join(VENV_DIR, 'bin', 'python');
}

export function venvExists() {
  return existsSync(venvPython());
}

/**
 * Find a usable system Python (3.10+) to build the virtualenv with.
 *
 * `python3` is checked before `python` because on many systems bare `python`
 * is still Python 2 or a Microsoft Store stub that fails confusingly.
 */
export function findSystemPython() {
  const candidates = IS_WINDOWS ? ['python', 'python3', 'py'] : ['python3', 'python'];

  for (const candidate of candidates) {
    const args = candidate === 'py' ? ['-3', '--version'] : ['--version'];
    const probe = run(candidate, args, { quiet: true });
    if (probe.code !== 0) continue;

    const version = `${probe.stdout} ${probe.stderr}`.trim();
    const match = version.match(/Python (\d+)\.(\d+)/);
    if (!match) continue;

    const [, major, minor] = match.map(Number);
    if (major === 3 && minor >= 10) {
      return { command: candidate, prefixArgs: candidate === 'py' ? ['-3'] : [], version };
    }
  }
  return null;
}

// ── Networking ───────────────────────────────────────────────────────────────

async function canConnect(port, host) {
  const { createConnection } = await import('node:net');
  return new Promise((resolve) => {
    const socket = createConnection({ port, host });
    const settle = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(700);
    socket.on('connect', () => settle(true));
    socket.on('timeout', () => settle(false));
    socket.on('error', () => settle(false));
  });
}

/**
 * True when something is already listening on `port` — used to avoid port
 * collisions. Checks both loopback families explicitly: Vite (and much of
 * Node) binds `::1` by default, and probing only `127.0.0.1` reported a live
 * server as free, which would have let two processes collide on the same port.
 */
export async function isPortInUse(port) {
  const [v4, v6] = await Promise.all([canConnect(port, '127.0.0.1'), canConnect(port, '::1')]);
  return v4 || v6;
}

/** Poll until a URL responds or the timeout elapses. */
export async function waitForHttp(url, { timeoutMs = 60_000, intervalMs = 500 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (response.status < 500) return true;
    } catch {
      // Not up yet.
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return false;
}

// ── Prompting ────────────────────────────────────────────────────────────────

/**
 * Yes/no prompt. Returns `fallback` when stdin is not a TTY, so CI and piped
 * installs never hang waiting for input that will not arrive.
 */
export async function confirm(question, fallback = false) {
  if (!process.stdin.isTTY) return fallback;

  const readline = await import('node:readline/promises');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const suffix = fallback ? '[Y/n]' : '[y/N]';
    const answer = (await rl.question(`  ${c.bold('?')} ${question} ${c.dim(suffix)} `)).trim().toLowerCase();
    if (!answer) return fallback;
    return answer === 'y' || answer === 'yes';
  } finally {
    rl.close();
  }
}
