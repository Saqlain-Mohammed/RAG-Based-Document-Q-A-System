/**
 * Project setup — runs automatically after `npm install` at the root.
 *
 * Does the safe, reversible things only: create a virtualenv, install Python
 * and frontend dependencies, and write a .env from the template. Installing
 * Ollama is a separate, explicitly-invoked step (`npm run setup:offline`)
 * because it installs system-level software and downloads gigabytes — not
 * something an `npm install` should ever do behind the user's back.
 *
 * Safe to re-run: every step detects work already done and skips it.
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import {
  FRONTEND_DIR, ROOT, VENV_DIR,
  bail, c, confirm, findSystemPython, heading, log,
  run, runOrBail, venvExists, venvPython,
} from './lib/shell.mjs';
import * as ollama from './lib/ollama.mjs';

const args = process.argv.slice(2);
const WANT_OFFLINE = args.includes('--offline');
const SKIP_PROMPTS = args.includes('--yes') || args.includes('-y');

// ── 1. Python ────────────────────────────────────────────────────────────────

function setupPython() {
  heading('1. Python environment');

  if (venvExists()) {
    log.ok('Virtualenv already exists');
  } else {
    const python = findSystemPython();
    if (!python) {
      bail(
        'No Python 3.10+ found on PATH.',
        'Install Python from https://www.python.org/downloads/ (tick "Add Python to PATH"), then re-run: npm run setup',
      );
    }
    log.step(`Creating virtualenv with ${python.version}…`);
    runOrBail(python.command, [...python.prefixArgs, '-m', 'venv', VENV_DIR], {
      message: 'Could not create the virtualenv.',
      hint: 'On Debian/Ubuntu you may need: sudo apt install python3-venv',
    });
    log.ok('Virtualenv created at .venv');
  }

  const py = venvPython();

  log.step('Installing Python dependencies…');
  // pip's own upgrade is quiet-failed on purpose: an old pip still installs
  // these packages fine, so a failure here should not stop setup.
  run(py, ['-m', 'pip', 'install', '--upgrade', 'pip', '--quiet'], { quiet: true });

  runOrBail(py, ['-m', 'pip', 'install', '-r', path.join(ROOT, 'requirements.txt'), '--quiet'], {
    message: 'Installing Python dependencies failed.',
    hint: 'Re-run with visible output: .venv/bin/pip install -r requirements.txt',
  });
  log.ok('Python dependencies installed');
}

// ── 2. Frontend ──────────────────────────────────────────────────────────────

function setupFrontend() {
  heading('2. Frontend');

  if (existsSync(path.join(FRONTEND_DIR, 'node_modules'))) {
    log.ok('Frontend dependencies already installed');
    return;
  }

  log.step('Installing frontend dependencies…');
  runOrBail('npm', ['install', '--no-fund', '--no-audit'], {
    cwd: FRONTEND_DIR,
    message: 'Installing frontend dependencies failed.',
    hint: 'Try manually: cd frontend && npm install',
  });
  log.ok('Frontend dependencies installed');
}

// ── 3. Configuration ─────────────────────────────────────────────────────────

function setupEnv() {
  heading('3. Configuration');

  const envPath = path.join(ROOT, '.env');
  const templatePath = path.join(ROOT, '.env.example');

  if (existsSync(envPath)) {
    log.ok('.env already exists — leaving it untouched');
    return;
  }

  copyFileSync(templatePath, envPath);
  log.ok('Created .env from .env.example');

  if (WANT_OFFLINE) {
    // Offline installs should not fail their first question just because no
    // cloud key was configured.
    const contents = readFileSync(envPath, 'utf8').replace(
      /^LLM_PROVIDER=.*$/m,
      'LLM_PROVIDER=ollama',
    );
    writeFileSync(envPath, contents);
    log.ok('Set LLM_PROVIDER=ollama for offline use');
  } else {
    log.info('Add your OPENROUTER_API_KEY to .env to use online mode');
    log.info('(or run `npm run setup:offline` to use a local model instead)');
  }

  mkdirSync(path.join(ROOT, 'data'), { recursive: true });
}

// ── 4. Ollama (offline mode) ─────────────────────────────────────────────────

function envModel() {
  const envPath = path.join(ROOT, '.env');
  if (!existsSync(envPath)) return 'llama3.2';
  const match = readFileSync(envPath, 'utf8').match(/^OLLAMA_MODEL=(.+)$/m);
  return match ? match[1].trim() : 'llama3.2';
}

async function setupOllama() {
  heading('4. Offline mode (Ollama)');

  const model = envModel();
  let state = await ollama.status(model);

  if (!state.installed) {
    log.warn('Ollama is not installed');
    log.info('Ollama runs the language model on this machine, so documents never leave it.');

    const proceed =
      SKIP_PROMPTS || (await confirm('Install Ollama now?', true));
    if (!proceed) {
      log.info(`Skipped. Install later from ${ollama.OLLAMA_DOWNLOAD_PAGE}, then run: npm run setup:offline`);
      return;
    }

    if (!ollama.install()) {
      log.warn('Ollama could not be installed automatically.');
      log.info(`Install it from ${ollama.OLLAMA_DOWNLOAD_PAGE}, then re-run: npm run setup:offline`);
      return;
    }
    log.ok('Ollama installed');
    state = await ollama.status(model);
  } else {
    log.ok('Ollama is installed');
  }

  if (!state.running) {
    log.step('Starting the Ollama service…');
    ollama.startServer();
    // The server needs a moment before it accepts connections.
    for (let i = 0; i < 20 && !(await ollama.isServerRunning()); i += 1) {
      await new Promise((r) => setTimeout(r, 500));
    }
    state = await ollama.status(model);
  }

  if (!state.running) {
    log.warn('Ollama is installed but not reachable.');
    log.info('Start it manually with: ollama serve');
    return;
  }
  log.ok('Ollama service is running');

  if (state.hasModel) {
    log.ok(`Model ${model} is already downloaded`);
    return;
  }

  const download = SKIP_PROMPTS || (await confirm(`Download the ${model} model now (a few GB)?`, true));
  if (!download) {
    log.info(`Skipped. Download later with: ollama pull ${model}`);
    return;
  }

  if (ollama.pullModel(model)) log.ok(`Model ${model} ready`);
  else log.warn(`Could not download ${model}. Try manually: ollama pull ${model}`);
}

// ── Summary ──────────────────────────────────────────────────────────────────

async function summary() {
  const model = envModel();
  const state = await ollama.status(model);
  const envText = existsSync(path.join(ROOT, '.env'))
    ? readFileSync(path.join(ROOT, '.env'), 'utf8')
    : '';
  const hasKey =
    /^OPENROUTER_API_KEY=(?!<)(.+)$/m.test(envText) &&
    !/^OPENROUTER_API_KEY=<.*>$/m.test(envText);

  heading('Setup complete');
  log.plain();
  log.plain(`  Start the app:   ${c.bold('npm run dev')}`);
  log.plain(`  Then open:       ${c.blue('http://localhost:5173')}`);
  log.plain();

  log.plain(`  ${c.bold('Providers')}`);
  log.plain(
    hasKey
      ? `  ${c.green('✓')} Online  — OpenRouter key configured`
      : `  ${c.dim('·')} Online  — add OPENROUTER_API_KEY to .env to enable`,
  );
  log.plain(
    state.hasModel
      ? `  ${c.green('✓')} Offline — Ollama with ${model}`
      : `  ${c.dim('·')} Offline — run ${c.bold('npm run setup:offline')} to enable`,
  );

  if (!hasKey && !state.hasModel) {
    log.plain();
    log.warn('No provider is configured yet — uploads will work, but questions cannot be answered.');
  }
  log.plain();
  log.plain(`  ${c.dim('Check anytime with: npm run doctor')}`);
  log.plain();
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  log.plain();
  log.plain(c.bold('  RAG Document Q&A — setup'));
  log.info(WANT_OFFLINE ? 'Offline mode (local model)' : 'Standard install');

  setupPython();
  setupFrontend();
  setupEnv();
  if (WANT_OFFLINE) {
    heading('Preparing local PDF search and OCR');
    runOrBail(venvPython(), ['-m', 'scripts.prepare_models'], {
      cwd: ROOT, message: 'Could not prepare local models.',
      hint: 'Check your connection and retry npm run setup:offline.',
    });
    await setupOllama();
  }

  await summary();
}

main().catch((error) => {
  log.plain();
  bail(error?.message ?? String(error), 'Re-run with: npm run setup');
});
