/**
 * Production start: build the frontend once, then serve everything from
 * FastAPI on a single port.
 *
 * This is the mode to use offline — one process, no Vite, no second port, and
 * no network access required once the model is downloaded.
 */

import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import {
  FRONTEND_DIR, ROOT,
  bail, c, isPortInUse, killTree, log, run, spawnProcess, venvExists, venvPython,
} from './lib/shell.mjs';
import * as ollama from './lib/ollama.mjs';

const PORT = Number(process.env.PORT ?? 8000);
const SPA_INDEX = path.join(ROOT, 'static', 'dist', 'index.html');

async function main() {
  log.plain();
  log.plain(c.bold('  RAG Document Q&A'));
  log.plain();

  if (!venvExists()) bail('Python environment not found.', 'Run setup first: npm install');

  if (await isPortInUse(PORT)) {
    bail(`Port ${PORT} is already in use.`, 'Stop that process, or set PORT to something free.');
  }

  const rebuild = process.argv.includes('--rebuild') || !existsSync(SPA_INDEX);
  if (rebuild) {
    log.step('Building the frontend…');
    const built = run('npm', ['run', 'build'], { cwd: FRONTEND_DIR });
    if (built.code !== 0) bail('Frontend build failed.', 'Try manually: cd frontend && npm run build');
    log.ok('Frontend built');
  } else {
    log.ok('Using existing frontend build (--rebuild to force)');
  }

  const state = await ollama.status('llama3.2');
  if (state.installed && !state.running) {
    log.step('Starting Ollama in the background…');
    ollama.startServer();
  }

  log.plain();
  log.plain(`  ${c.bold('Open')}  ${c.blue(`http://localhost:${PORT}`)}`);
  log.plain(`  ${c.dim('Ctrl-C to stop')}`);
  log.plain();

  // RELOAD off: the watcher is a development convenience and restarts the
  // server mid-upload when files land in data/.
  const server = spawnProcess(venvPython(), ['run.py'], {
    cwd: ROOT,
    env: { PORT: String(PORT), RELOAD: '0' },
  });

  const stop = () => {
    killTree(server);
    setTimeout(() => process.exit(0), 300);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  server.on('exit', (code) => process.exit(code ?? 0));
}

main().catch((error) => bail(error?.message ?? String(error)));
