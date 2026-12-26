/**
 * Environment diagnostic.
 *
 * Answers "why is this not working?" without the user having to read source or
 * server logs. Every failed check prints the exact command that fixes it.
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import {
  FRONTEND_DIR, ROOT,
  c, findSystemPython, heading, isPortInUse, log, run, venvExists, venvPython,
} from './lib/shell.mjs';
import * as ollama from './lib/ollama.mjs';

const checks = [];
const record = (ok, label, detail, fix) => {
  checks.push({ ok, label, detail, fix });
  const mark = ok ? c.green('✓') : c.yellow('·');
  console.log(`  ${mark} ${label}${detail ? c.dim(` — ${detail}`) : ''}`);
  if (!ok && fix) console.log(`      ${c.dim('fix:')} ${fix}`);
};

function readEnv() {
  const envPath = path.join(ROOT, '.env');
  if (!existsSync(envPath)) return {};
  const out = {};
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const match = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/);
    if (match) out[match[1]] = match[2].trim();
  }
  return out;
}

async function main() {
  log.plain();
  log.plain(c.bold('  RAG Document Q&A — diagnostics'));

  const env = readEnv();

  heading('Toolchain');
  record(true, 'Node.js', process.version);
  const python = findSystemPython();
  record(
    Boolean(python), 'System Python',
    python?.version ?? 'not found',
    'Install Python 3.10+ from https://www.python.org/downloads/',
  );

  heading('Project');
  record(venvExists(), 'Python virtualenv', venvExists() ? '.venv' : 'missing', 'npm run setup');

  if (venvExists()) {
    const probe = run(venvPython(), ['-c', 'import fastapi, fastembed, pdfplumber; print("ok")'], { quiet: true });
    record(
      probe.code === 0, 'Python dependencies',
      probe.code === 0 ? 'installed' : 'incomplete',
      'npm run setup',
    );
  }

  record(
    existsSync(path.join(FRONTEND_DIR, 'node_modules')), 'Frontend dependencies',
    undefined, 'cd frontend && npm install',
  );
  record(existsSync(path.join(ROOT, '.env')), 'Configuration (.env)', undefined, 'npm run setup');
  record(
    existsSync(path.join(ROOT, 'static', 'dist', 'index.html')), 'Frontend build',
    'only needed for `npm start`', 'npm run build',
  );

  heading('Providers');
  const key = env.OPENROUTER_API_KEY ?? '';
  const hasKey = key.length > 0 && !key.startsWith('<');
  record(
    hasKey, 'Online (OpenRouter)',
    hasKey ? `model ${env.OPENROUTER_MODEL ?? 'default'}` : 'no API key',
    'Add OPENROUTER_API_KEY to .env — free key at https://openrouter.ai',
  );

  const model = env.OLLAMA_MODEL ?? 'llama3.2';
  const state = await ollama.status(model);
  record(state.installed, 'Ollama installed', undefined, 'npm run setup:offline');
  if (state.installed) {
    record(state.running, 'Ollama running', state.running ? ollama.OLLAMA_URL : 'not reachable', 'ollama serve');
    record(state.hasModel, `Model ${model}`, state.models.join(', ') || 'none downloaded', `ollama pull ${model}`);
  }

  // Always a pass: an unset value falls back to `auto`, which is a valid mode.
  record(true, 'Provider mode', env.LLM_PROVIDER ?? 'auto (default)');

  heading('Ports');
  for (const [port, label] of [[8000, 'Backend (8000)'], [5173, 'Frontend (5173)']]) {
    const busy = await isPortInUse(port);
    record(!busy, label, busy ? 'in use' : 'free', busy ? `Stop whatever is on port ${port}` : undefined);
  }

  // ── Verdict ────────────────────────────────────────────────────────────────
  const canOnline = hasKey;
  const canOffline = state.installed && state.hasModel;

  heading('Summary');
  if (canOnline || canOffline) {
    const modes = [canOnline && 'online', canOffline && 'offline'].filter(Boolean).join(' and ');
    log.plain(`  ${c.green('✓')} Ready to answer questions (${modes}).`);
    log.plain(`    Start with ${c.bold('npm run dev')}`);
  } else {
    log.plain(`  ${c.yellow('!')} No provider configured — documents will upload, but questions cannot be answered.`);
    log.plain(`    Online:  add OPENROUTER_API_KEY to .env`);
    log.plain(`    Offline: ${c.bold('npm run setup:offline')}`);
  }
  log.plain();
}

main().catch((error) => {
  log.fail(error?.message ?? String(error));
  process.exit(1);
});
