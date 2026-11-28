import { env } from '../../config/env.js';
import { runLocal } from './runner.js';
import { runJudge0 } from './judge0.js';
import { getAvailableLanguages, isLanguageAvailable } from './languages.js';

export async function execute({
  language,
  code,
  stdin = '',
  signal,
  interactive = false,
  cpuTimeoutMs,
  idleTimeoutMs,
  wallTimeoutMs,
  cols,
  rows,
  onMode,
  onOutput,
  registerSession,
} = {}) {
  if (env.EXECUTOR === 'judge0') {
    if (typeof onMode === 'function') onMode('batch');
    const result = await runJudge0({ language, code, stdin });
    if (typeof onOutput === 'function') {
      if (result.stdout) onOutput('stdout', result.stdout);
      if (result.stderr) onOutput('stderr', result.stderr);
    }
    return { ...result, interactiveMode: 'batch' };
  }
  return runLocal({
    language,
    code,
    stdin,
    signal,
    interactive,
    cpuTimeoutMs,
    idleTimeoutMs,
    wallTimeoutMs,
    cols,
    rows,
    onMode,
    onOutput,
    registerSession,
  });
}

export { getAvailableLanguages, isLanguageAvailable };
