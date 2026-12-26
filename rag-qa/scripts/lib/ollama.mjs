/**
 * Ollama detection, installation and model management.
 *
 * Installing Ollama means running a system-level installer, so it is never done
 * silently as part of `npm install`. The user is always asked first, and on
 * Windows the download is handed to their browser rather than executed by us —
 * a script that downloads and runs an .exe unprompted is indistinguishable from
 * malware, regardless of intent.
 */

import { IS_LINUX, IS_MAC, IS_WINDOWS, c, commandExists, log, run, spawnProcess } from './shell.mjs';

export const OLLAMA_URL = 'http://localhost:11434';
export const OLLAMA_DOWNLOAD_PAGE = 'https://ollama.com/download';

/** Reachable means the server is running, not merely installed. */
export async function isServerRunning() {
  try {
    const response = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(2500) });
    return response.ok;
  } catch {
    return false;
  }
}

export function isInstalled() {
  return commandExists('ollama');
}

/** Models present locally, e.g. ["llama3.2:latest"]. Empty if unreachable. */
export async function listModels() {
  try {
    const response = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(2500) });
    if (!response.ok) return [];
    const data = await response.json();
    return (data.models ?? []).map((m) => m.name);
  } catch {
    return [];
  }
}

/**
 * Ollama reports "llama3.2:latest" for a plain `ollama pull llama3.2`, so a
 * bare-name request has to match the tagged form too.
 */
export function hasModel(installed, wanted) {
  if (wanted.includes(':')) return installed.includes(wanted);
  return ['', ':latest', ':3b', ':1b'].some(tag => installed.includes(wanted + tag));
}

/** Starts `ollama serve` detached so it outlives this script. */
export function startServer() {
  const child = spawnProcess('ollama', ['serve'], { stdio: 'ignore', detached: !IS_WINDOWS });
  child.unref();
  return child;
}

export function pullModel(model) {
  log.step(`Downloading model ${c.bold(model)} — this is a few GB and only happens once…`);
  const result = run('ollama', ['pull', model]);
  return result.code === 0;
}

/**
 * Install Ollama using the platform's own mechanism.
 * Returns true only when the binary is on PATH afterwards.
 */
export function install() {
  if (IS_MAC) {
    if (commandExists('brew')) {
      log.step('Installing Ollama via Homebrew…');
      if (run('brew', ['install', 'ollama']).code === 0) return isInstalled();
      log.warn('Homebrew install failed.');
    }
    log.info(`Download the macOS app from ${OLLAMA_DOWNLOAD_PAGE}`);
    return false;
  }

  if (IS_LINUX) {
    log.step('Installing Ollama via the official install script…');
    log.info('Runs: curl -fsSL https://ollama.com/install.sh | sh');
    // This is Ollama's documented install path and may prompt for sudo.
    const result = run('sh', ['-c', 'curl -fsSL https://ollama.com/install.sh | sh']);
    if (result.code === 0) return isInstalled();
    log.warn('Install script failed.');
    log.info(`Install manually from ${OLLAMA_DOWNLOAD_PAGE}`);
    return false;
  }

  if (IS_WINDOWS) {
    // winget is the only unattended path that does not involve us downloading
    // and executing an installer binary ourselves.
    if (commandExists('winget')) {
      log.step('Installing Ollama via winget…');
      const result = run('winget', [
        'install', '--id', 'Ollama.Ollama',
        '--accept-source-agreements', '--accept-package-agreements',
      ]);
      if (result.code === 0) {
        log.info('Installed. A new terminal may be needed for PATH to update.');
        return isInstalled();
      }
      log.warn('winget install did not complete.');
    }
    log.info(`Download the Windows installer from ${OLLAMA_DOWNLOAD_PAGE}`);
    return false;
  }

  log.info(`Unsupported platform. Install manually from ${OLLAMA_DOWNLOAD_PAGE}`);
  return false;
}

/** Human-readable status for the doctor and setup summaries. */
export async function status(model) {
  const installed = isInstalled();
  const running = installed ? await isServerRunning() : false;
  const models = running ? await listModels() : [];
  return {
    installed,
    running,
    models,
    hasModel: hasModel(models, model),
  };
}
