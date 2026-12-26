/**
 * Starts the backend and frontend together with one command.
 *
 * Replaces the two-terminal dance. Output from both is prefixed and colourised
 * so it stays readable interleaved, and Ctrl-C tears down both cleanly rather
 * than orphaning a server holding port 8000.
 */

import process from 'node:process';

import {
  FRONTEND_DIR, ROOT,
  bail, c, isPortInUse, killTree, log, spawnProcess, venvExists, venvPython,
} from './lib/shell.mjs';
import * as ollama from './lib/ollama.mjs';

const BACKEND_PORT = Number(process.env.PORT ?? 8000);
const FRONTEND_PORT = Number(process.env.FRONTEND_PORT ?? 5173);

const children = [];
let shuttingDown = false;

/** Prefixes each line so two streams remain distinguishable. */
function pipe(child, label, color) {
  const tag = color(`[${label}]`);
  const forward = (stream, sink) => {
    let buffer = '';
    stream.on('data', (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line.trim()) sink(`${tag} ${line}`);
      }
    });
  };
  forward(child.stdout, (l) => console.log(l));
  forward(child.stderr, (l) => console.log(l));
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  log.plain();
  log.step('Shutting down…');
  // `killTree` on Windows: `npm.cmd` has usually already handed off to a real
  // node process running Vite, and killing only the `.cmd` PID would leave
  // that node process running and still holding the port.
  for (const child of children) killTree(child);
  setTimeout(() => process.exit(code), 400);
}

async function main() {
  log.plain();
  log.plain(c.bold('  RAG Document Q&A — development'));
  log.plain();

  if (!venvExists()) {
    bail('Python environment not found.', 'Run setup first: npm install');
  }

  for (const [port, name] of [
    [BACKEND_PORT, 'Backend'],
    [FRONTEND_PORT, 'Frontend'],
  ]) {
    if (await isPortInUse(port)) {
      bail(
        `${name} port ${port} is already in use.`,
        'Stop the process using it, or set PORT / FRONTEND_PORT to something free.',
      );
    }
  }

  // Advisory only — the app still runs online-only, and the header shows
  // provider status live.
  const state = await ollama.status('llama3.2');
  if (state.installed && !state.running) {
    log.step('Starting Ollama in the background…');
    ollama.startServer();
  }

  const backend = spawnProcess(venvPython(), ['run.py'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { PORT: String(BACKEND_PORT) },
  });
  children.push(backend);
  pipe(backend, 'api', c.blue);

  const frontend = spawnProcess(
    'npm',
    ['run', 'dev', '--', '--port', String(FRONTEND_PORT), '--strictPort'],
    {
      cwd: FRONTEND_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { VITE_API_TARGET: `http://127.0.0.1:${BACKEND_PORT}` },
    },
  );
  children.push(frontend);
  pipe(frontend, 'web', c.green);

  // If either dies, the pair is useless — take the other down too rather than
  // leaving a half-running app.
  for (const [child, name] of [[backend, 'Backend'], [frontend, 'Frontend']]) {
    child.on('exit', (code) => {
      if (shuttingDown) return;
      log.plain();
      log.fail(`${name} exited (code ${code}).`);
      shutdown(code ?? 1);
    });
  }

  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));

  setTimeout(() => {
    if (shuttingDown) return;
    log.plain();
    log.plain(`  ${c.bold('Open')}  ${c.blue(`http://localhost:${FRONTEND_PORT}`)}`);
    log.plain(`  ${c.dim(`API on http://localhost:${BACKEND_PORT} · Ctrl-C to stop`)}`);
    log.plain();
  }, 2500);
}

main().catch((error) => {
  bail(error?.message ?? String(error));
});
