import fs from 'fs/promises';
import { existsSync, statSync, chmodSync } from 'fs';
import path from 'path';
import os from 'os';
import { spawn, execSync } from 'child_process';
import { createRequire } from 'module';
import { LANGUAGES, validateCode } from './languages.js';
import { env } from '../../config/env.js';
import logger from '../../utils/logger.js';

const require = createRequire(import.meta.url);

const MAX_OUTPUT_BYTES = 64 * 1024; // 64 KB cap from doc 07 §3
const MAX_INPUT_BYTES = 64 * 1024; // 64 KB total live input cap per run
const MAX_MEMORY_KB = (env.RUN_MEMORY_MB || 256) * 1024;
const COMPILE_TIMEOUT_MS = 10000;
const DEFAULT_CPU_LIMIT_MS = env.RUN_TIMEOUT_MS || 5000;
const DEFAULT_IDLE_TIMEOUT_MS = Number(process.env.RUN_IDLE_TIMEOUT_MS) || 60000;
const DEFAULT_WALL_TIMEOUT_MS = Number(process.env.RUN_WALL_TIMEOUT_MS) || 5 * 60 * 1000;

let cachedNodePty = undefined; // undefined = untested, null = unavailable

function ensurePtySpawnHelperExecutable() {
  if (process.platform !== 'darwin') return;
  try {
    const pkgPath = require.resolve('node-pty/package.json');
    const dir = path.dirname(pkgPath);
    const helper = path.join(dir, 'prebuilds', `darwin-${process.arch}`, 'spawn-helper');
    if (existsSync(helper)) {
      const mode = statSync(helper).mode;
      if ((mode & 0o111) === 0) {
        chmodSync(helper, 0o755);
      }
    }
  } catch {
    // Ignore permission helper failure; fallback handles runtime errors
  }
}

function getNodePty() {
  if (cachedNodePty !== undefined) return cachedNodePty;
  try {
    ensurePtySpawnHelperExecutable();
    cachedNodePty = require('node-pty');
  } catch (err) {
    logger.warn({ err: err.message }, 'node-pty unavailable; falling back to piped stdin mode');
    cachedNodePty = null;
  }
  return cachedNodePty;
}

function killProcessGroup(pid, ptyProc = null) {
  if (ptyProc) {
    try {
      ptyProc.kill('SIGKILL');
    } catch {
      // Ignore if already exited
    }
  }
  if (!pid) return;
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Process already terminated
    }
  }
}

function parseCpuSeconds(psTimeOutput) {
  // Formats on macOS/Linux: MM:SS.cc or HH:MM:SS or D-HH:MM:SS
  const trimmed = String(psTimeOutput || '').trim().split('\n')[0]?.trim();
  if (!trimmed) return 0;
  const parts = trimmed.split(':').map((p) => parseFloat(p));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function needsWholeStreamEof(code) {
  return /readFileSync\s*\(\s*0|sys\.stdin\.read\s*\(|process\.stdin\.on\s*\(\s*['"]end['"]|Scanner\s*\(\s*System\.in\s*\)[\s\S]*\.hasNext/.test(code || '');
}

function needsInitialEofOrPipe(code) {
  return /readFileSync\s*\(\s*0|sys\.stdin\.read\s*\(/.test(code || '');
}

export async function runLocal({
  language,
  code,
  stdin = '',
  signal,
  interactive = false,
  cpuTimeoutMs = DEFAULT_CPU_LIMIT_MS,
  idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
  wallTimeoutMs = DEFAULT_WALL_TIMEOUT_MS,
  cols = 80,
  rows = 24,
  onMode,
  onOutput,
  registerSession,
}) {
  const langKey = language?.toLowerCase().trim();
  const config = LANGUAGES[langKey];

  if (!config) {
    return {
      status: 'rejected',
      stdout: '',
      stderr: `Unsupported language: ${language}`,
      exitCode: null,
      durationMs: 0,
      truncated: false,
      interactiveMode: interactive ? 'pipe' : 'batch',
    };
  }

  const validation = validateCode(code);
  if (!validation.valid) {
    return {
      status: 'rejected',
      stdout: '',
      stderr: validation.error,
      exitCode: null,
      durationMs: 0,
      truncated: false,
      interactiveMode: interactive ? 'pipe' : 'batch',
    };
  }

  if (signal?.aborted) {
    return {
      status: signal.reason === 'stopped' ? 'stopped' : 'error',
      stdout: '',
      stderr: 'Execution cancelled before start',
      exitCode: null,
      durationMs: 0,
      truncated: false,
      interactiveMode: interactive ? 'pipe' : 'batch',
    };
  }

  // 1. Create unique temp directory with strict mode 0700
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ct-run-'));
  await fs.chmod(tempDir, 0o700);

  // Minimal stripped environment (no app secrets)
  const strippedEnv = {
    PATH: process.env.PATH || '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin',
    HOME: tempDir,
    LANG: 'en_US.UTF-8',
    LC_ALL: 'en_US.UTF-8',
    TERM: 'xterm-256color',
    PYTHONUNBUFFERED: '1',
  };

  const startTime = Date.now();
  const cpuLimitSec = Math.max(1, Math.ceil(cpuTimeoutMs / 1000));

  try {
    // 2. Write source code file
    const sourceFilePath = path.join(tempDir, config.file);
    await fs.writeFile(sourceFilePath, code, 'utf8');

    // 3. Optional compilation step (C, C++, Java, etc.)
    if (config.compile) {
      const compileResult = await new Promise((resolve) => {
        const compileProc = spawn(config.compile[0], config.compile.slice(1), {
          cwd: tempDir,
          env: strippedEnv,
          shell: false,
        });

        let compileStderr = '';
        let compileDone = false;

        const compileTimer = setTimeout(() => {
          if (!compileDone) {
            compileDone = true;
            try {
              compileProc.kill('SIGKILL');
            } catch {}
            resolve({
              success: false,
              stderr: 'Compilation timed out (limit: 10s)',
              exitCode: 1,
            });
          }
        }, COMPILE_TIMEOUT_MS);

        compileProc.stderr.on('data', (chunk) => {
          if (compileStderr.length < MAX_OUTPUT_BYTES) {
            compileStderr += chunk.toString();
          }
        });

        compileProc.on('error', (err) => {
          if (!compileDone) {
            compileDone = true;
            clearTimeout(compileTimer);
            resolve({
              success: false,
              stderr: `Compilation error: ${err.message}`,
              exitCode: 1,
            });
          }
        });

        compileProc.on('close', (exitCode) => {
          if (!compileDone) {
            compileDone = true;
            clearTimeout(compileTimer);
            resolve({
              success: exitCode === 0,
              stderr: compileStderr,
              exitCode,
            });
          }
        });
      });

      if (!compileResult.success) {
        const errMsg = compileResult.stderr || 'Compilation failed';
        if (onOutput) onOutput('stderr', errMsg.replace(/\n/g, '\r\n'));
        return {
          status: 'error',
          stdout: '',
          stderr: errMsg,
          exitCode: compileResult.exitCode,
          durationMs: Date.now() - startTime,
          truncated: false,
          interactiveMode: interactive ? 'pty' : 'batch',
        };
      }
    }

    // 4. Create wrapper script with ulimit guards
    const wrapperPath = path.join(tempDir, 'run_wrapper.sh');
    const wrapperContent = `#!/bin/sh\nulimit -t ${cpuLimitSec} -f 65536 -n 64 2>/dev/null\nexec "$@"\n`;
    await fs.writeFile(wrapperPath, wrapperContent, { mode: 0o755 });

    const runArgs = ['sh', wrapperPath, ...config.run];

    // If non-interactive batch mode was explicitly requested (unit tests / headless), keep crisp stdout/stderr separation
    if (!interactive) {
      return await runBatchPipe({
        runArgs,
        tempDir,
        strippedEnv,
        stdin,
        timeoutMs: cpuTimeoutMs,
        signal,
        startTime,
      });
    }

    // 5. Try node-pty first for real terminal line buffering & prompt flushing; fall back to piped spawn
    const pty = getNodePty();
    let ptyInstance = null;
    if (pty) {
      try {
        ptyInstance = pty.spawn(runArgs[0], runArgs.slice(1), {
          name: 'xterm-256color',
          cols: Math.min(Math.max(Number(cols) || 80, 20), 300),
          rows: Math.min(Math.max(Number(rows) || 24, 5), 100),
          cwd: tempDir,
          env: strippedEnv,
        });
      } catch (ptyErr) {
        logger.warn({ err: ptyErr.message }, 'node-pty spawn failed, falling back to piped interactive mode');
        ptyInstance = null;
      }
    }

    if (ptyInstance) {
      if (typeof onMode === 'function') onMode('pty');
      return await monitorInteractivePty({
        ptyProcess: ptyInstance,
        code,
        stdin,
        signal,
        cpuLimitSec,
        idleTimeoutMs,
        wallTimeoutMs,
        onOutput,
        registerSession,
        startTime,
      });
    }

    if (typeof onMode === 'function') onMode('pipe');
    return await monitorInteractivePipe({
      runArgs,
      tempDir,
      strippedEnv,
      code,
      stdin,
      signal,
      cpuLimitSec,
      idleTimeoutMs,
      wallTimeoutMs,
      onOutput,
      registerSession,
      startTime,
    });
  } catch (err) {
    logger.error({ err }, 'Unexpected error in sandbox runner');
    return {
      status: 'error',
      stdout: '',
      stderr: `Runner failure: ${err.message}`,
      exitCode: null,
      durationMs: Date.now() - startTime,
      truncated: false,
      interactiveMode: interactive ? 'pipe' : 'batch',
    };
  } finally {
    try {
      if (existsSync(tempDir)) {
        await fs.rm(tempDir, { recursive: true, force: true });
      }
    } catch (cleanupErr) {
      logger.warn({ err: cleanupErr, tempDir }, 'Failed to remove temp runner dir');
    }
  }
}

async function runBatchPipe({ runArgs, tempDir, strippedEnv, stdin, timeoutMs, signal, startTime }) {
  return await new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let executionDone = false;
    let timedOut = false;
    let memoryExceeded = false;
    let outputTruncated = false;
    let stopReason = null;

    const child = spawn(runArgs[0], runArgs.slice(1), {
      cwd: tempDir,
      env: strippedEnv,
      detached: true,
      shell: false,
    });

    const timeoutTimer = setTimeout(() => {
      if (!executionDone) {
        timedOut = true;
        killProcessGroup(child.pid);
      }
    }, timeoutMs);

    const onAbort = () => {
      if (!executionDone) {
        stopReason = signal?.reason === 'stopped' ? 'stopped' : 'cancelled';
        killProcessGroup(child.pid);
      }
    };
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }

    const memoryInterval = setInterval(() => {
      if (!child.pid || executionDone) return;
      try {
        const out = execSync(`ps -o rss= -g ${child.pid}`, {
          stdio: ['pipe', 'pipe', 'ignore'],
        }).toString();
        const totalRssKb = out
          .trim()
          .split('\n')
          .map((line) => parseInt(line.trim(), 10) || 0)
          .reduce((sum, val) => sum + val, 0);
        if (totalRssKb > MAX_MEMORY_KB) {
          memoryExceeded = true;
          killProcessGroup(child.pid);
          clearInterval(memoryInterval);
        }
      } catch {}
    }, 100);

    if (typeof stdin === 'string' && stdin.length > 0) {
      try {
        child.stdin.write(stdin);
      } catch {}
    }
    try {
      child.stdin.end();
    } catch {}

    child.stdout.on('data', (chunk) => {
      const text = chunk.toString();
      if (stdout.length + text.length > MAX_OUTPUT_BYTES) {
        stdout += text.slice(0, MAX_OUTPUT_BYTES - stdout.length);
        outputTruncated = true;
        killProcessGroup(child.pid);
      } else {
        stdout += text;
      }
    });

    child.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      if (stderr.length + text.length > MAX_OUTPUT_BYTES) {
        stderr += text.slice(0, MAX_OUTPUT_BYTES - stderr.length);
        outputTruncated = true;
        killProcessGroup(child.pid);
      } else {
        stderr += text;
      }
    });

    child.on('error', (err) => {
      if (!executionDone) {
        executionDone = true;
        clearTimeout(timeoutTimer);
        clearInterval(memoryInterval);
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve({
          status: 'error',
          stdout,
          stderr: `Execution error: ${err.message}`,
          exitCode: null,
          durationMs: Date.now() - startTime,
          truncated: outputTruncated,
          interactiveMode: 'batch',
        });
      }
    });

    child.on('close', (exitCode, sig) => {
      if (!executionDone) {
        executionDone = true;
        clearTimeout(timeoutTimer);
        clearInterval(memoryInterval);
        if (signal) signal.removeEventListener('abort', onAbort);

        let status = 'success';
        if (stopReason === 'stopped') {
          status = 'stopped';
          stderr = stderr ? `${stderr}\nExecution stopped by user.` : 'Execution stopped by user.';
        } else if (stopReason === 'cancelled') {
          status = 'error';
          stderr = stderr ? `${stderr}\nExecution stopped by user.` : 'Execution stopped by user.';
        } else if (timedOut || sig === 'SIGXCPU' || exitCode === 152) {
          status = 'timeout';
        } else if (memoryExceeded) {
          status = 'memory';
        } else if (exitCode !== 0) {
          status = 'error';
        }

        resolve({
          status,
          stdout,
          stderr,
          exitCode: timedOut || memoryExceeded || stopReason ? null : exitCode,
          durationMs: Date.now() - startTime,
          truncated: outputTruncated,
          interactiveMode: 'batch',
        });
      }
    });
  });
}

function createPrefillFeeder({ stdin, code, mode, writeFn, onEofFn }) {
  if (typeof stdin !== 'string' || stdin.length === 0) {
    return {
      notifyOutput: () => {},
      notifyLiveInput: () => {},
      clear: () => {},
    };
  }

  let normalized = stdin.replace(/\r\n/g, '\n');
  if (normalized.endsWith('\n')) normalized = normalized.slice(0, -1);
  const lines = normalized.split('\n');
  let started = false;
  let cancelledByLiveInput = false;
  const timers = [];

  const scheduleFeed = () => {
    if (started || cancelledByLiveInput) return;
    started = true;
    lines.forEach((line, idx) => {
      const t = setTimeout(() => {
        if (cancelledByLiveInput) return;
        writeFn(mode === 'pty' ? `${line}\r` : `${line}\n`, { isPrefill: true });
      }, idx * 55);
      timers.push(t);
    });

    if (needsWholeStreamEof(code)) {
      const eofTimer = setTimeout(() => {
        if (!cancelledByLiveInput && typeof onEofFn === 'function') {
          onEofFn();
        }
      }, lines.length * 55 + 260);
      timers.push(eofTimer);
    }
  };

  // Fallback timer in case program reads stdin silently without printing a prompt
  const bootTimer = setTimeout(scheduleFeed, 260);
  timers.push(bootTimer);

  return {
    notifyOutput: () => {
      if (!started) {
        const settleTimer = setTimeout(scheduleFeed, 45);
        timers.push(settleTimer);
      }
    },
    notifyLiveInput: () => {
      cancelledByLiveInput = true;
      timers.forEach(clearTimeout);
    },
    clear: () => {
      timers.forEach(clearTimeout);
    },
  };
}

async function monitorInteractivePty({
  ptyProcess,
  code,
  stdin,
  signal,
  cpuLimitSec,
  idleTimeoutMs,
  wallTimeoutMs,
  onOutput,
  registerSession,
  startTime,
}) {
  return await new Promise((resolve) => {
    let transcript = '';
    let stderr = '';
    let totalInputBytes = 0;
    let executionDone = false;
    let cpuTimedOut = false;
    let wallTimedOut = false;
    let idleTimedOut = false;
    let memoryExceeded = false;
    let outputTruncated = false;
    let stopReason = null;

    let idleTimer = null;
    const resetIdleTimer = () => {
      if (idleTimer) clearTimeout(idleTimer);
      if (executionDone || idleTimeoutMs <= 0) return;
      idleTimer = setTimeout(() => {
        if (!executionDone) {
          idleTimedOut = true;
          const notice = `\r\n[Timed out waiting for input (${Math.round(idleTimeoutMs / 1000)}s idle)]\r\n`;
          transcript = appendCapped(transcript, notice);
          if (onOutput) onOutput('stderr', notice);
          killProcessGroup(ptyProcess.pid, ptyProcess);
        }
      }, idleTimeoutMs);
    };

    const appendCapped = (current, chunk) => {
      if (Buffer.byteLength(current, 'utf8') >= MAX_OUTPUT_BYTES) return current;
      const room = MAX_OUTPUT_BYTES - Buffer.byteLength(current, 'utf8');
      return current + Buffer.from(chunk, 'utf8').subarray(0, room).toString('utf8');
    };

    const wallTimer = setTimeout(() => {
      if (!executionDone) {
        wallTimedOut = true;
        killProcessGroup(ptyProcess.pid, ptyProcess);
      }
    }, wallTimeoutMs);

    const writeRaw = (data, { isPrefill = false } = {}) => {
      if (executionDone || typeof data !== 'string') return false;
      const bytes = Buffer.byteLength(data, 'utf8');
      if (totalInputBytes + bytes > MAX_INPUT_BYTES) {
        const capMsg = '\r\n[Input limit exceeded (64 KB max)]\r\n';
        if (onOutput) onOutput('stderr', capMsg);
        return false;
      }
      if (!isPrefill) {
        prefillFeeder.notifyLiveInput();
      }
      totalInputBytes += bytes;
      resetIdleTimer();
      // PTY expects carriage return (\r) for Enter rather than \n
      const ptyData = data.replace(/\r?\n/g, '\r');
      try {
        ptyProcess.write(ptyData);
        return true;
      } catch {
        return false;
      }
    };

    const prefillFeeder = createPrefillFeeder({
      stdin,
      code,
      mode: 'pty',
      writeFn: writeRaw,
      onEofFn: () => {
        try {
          ptyProcess.write('\x04');
        } catch {}
      },
    });

    if (typeof registerSession === 'function') {
      registerSession({
        mode: 'pty',
        writeInput: (data) => writeRaw(data, { isPrefill: false }),
        resize: (c, r) => {
          try {
            if (!executionDone) {
              ptyProcess.resize(
                Math.min(Math.max(Number(c) || 80, 20), 300),
                Math.min(Math.max(Number(r) || 24, 5), 100)
              );
            }
          } catch {}
        },
        stop: (reason = 'stopped') => {
          if (!executionDone) {
            stopReason = reason;
            killProcessGroup(ptyProcess.pid, ptyProcess);
          }
        },
      });
    }

    const onAbort = () => {
      if (!executionDone) {
        stopReason = signal?.reason === 'stopped' ? 'stopped' : 'cancelled';
        killProcessGroup(ptyProcess.pid, ptyProcess);
      }
    };
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }

    // Watchdog: memory RSS (>256MB) and backup CPU seconds check (for runtimes catching SIGXCPU)
    const resourceInterval = setInterval(() => {
      if (!ptyProcess.pid || executionDone) return;
      try {
        let out = '';
        try {
          out = execSync(`ps -o rss= -g ${ptyProcess.pid}`, {
            stdio: ['pipe', 'pipe', 'ignore'],
          }).toString();
        } catch {
          out = execSync(`ps -o rss= -p ${ptyProcess.pid}`, {
            stdio: ['pipe', 'pipe', 'ignore'],
          }).toString();
        }
        const totalRssKb = out
          .trim()
          .split('\n')
          .map((line) => parseInt(line.trim(), 10) || 0)
          .reduce((sum, val) => sum + val, 0);
        if (totalRssKb > MAX_MEMORY_KB) {
          memoryExceeded = true;
          killProcessGroup(ptyProcess.pid, ptyProcess);
          clearInterval(resourceInterval);
          return;
        }

        const timeOut = execSync(`ps -o time= -p ${ptyProcess.pid}`, {
          stdio: ['pipe', 'pipe', 'ignore'],
        }).toString();
        if (parseCpuSeconds(timeOut) >= cpuLimitSec + 1) {
          cpuTimedOut = true;
          killProcessGroup(ptyProcess.pid, ptyProcess);
          clearInterval(resourceInterval);
        }
      } catch {
        // Ignore if exited
      }
    }, 150);

    resetIdleTimer();

    // Handle silent programs that require immediate EOF when no stdin was given (e.g. fs.readFileSync(0))
    let immediateEofTimer = null;
    if ((!stdin || stdin.length === 0) && needsInitialEofOrPipe(code)) {
      immediateEofTimer = setTimeout(() => {
        if (!executionDone && totalInputBytes === 0) {
          try {
            ptyProcess.write('\x04');
          } catch {}
        }
      }, 250);
    }

    const dataDisposable = ptyProcess.onData((chunk) => {
      if (executionDone) return;
      resetIdleTimer();
      prefillFeeder.notifyOutput();

      const currentBytes = Buffer.byteLength(transcript, 'utf8');
      const chunkBytes = Buffer.byteLength(chunk, 'utf8');
      if (currentBytes + chunkBytes > MAX_OUTPUT_BYTES) {
        const room = Math.max(0, MAX_OUTPUT_BYTES - currentBytes);
        const partial = Buffer.from(chunk, 'utf8').subarray(0, room).toString('utf8');
        if (partial) {
          transcript += partial;
          if (onOutput) onOutput('stdout', partial);
        }
        outputTruncated = true;
        killProcessGroup(ptyProcess.pid, ptyProcess);
        return;
      }

      transcript += chunk;
      if (onOutput) onOutput('stdout', chunk);
    });

    const exitDisposable = ptyProcess.onExit(({ exitCode, signal: exitSig }) => {
      if (executionDone) return;
      executionDone = true;
      clearTimeout(wallTimer);
      clearTimeout(idleTimer);
      if (immediateEofTimer) clearTimeout(immediateEofTimer);
      clearInterval(resourceInterval);
      prefillFeeder.clear();
      dataDisposable.dispose();
      exitDisposable.dispose();
      if (signal) signal.removeEventListener('abort', onAbort);

      let status = 'success';
      if (stopReason === 'stopped') {
        status = 'stopped';
        stderr = 'Execution stopped by user.';
      } else if (stopReason === 'cancelled') {
        status = 'error';
        stderr = 'Execution stopped by user.';
      } else if (idleTimedOut) {
        status = 'input_timeout';
        stderr = `Execution timed out waiting for input (${Math.round(idleTimeoutMs / 1000)}s idle limit).`;
      } else if (cpuTimedOut || wallTimedOut || exitSig === 24 || exitCode === 152) {
        status = 'timeout';
        stderr = wallTimedOut
          ? 'Execution exceeded maximum wall time limit.'
          : `CPU time limit (${cpuLimitSec}s) exceeded.`;
      } else if (memoryExceeded) {
        status = 'memory';
        stderr = `Memory limit (${env.RUN_MEMORY_MB || 256} MB) exceeded.`;
      } else if (outputTruncated) {
        status = 'error';
        stderr = 'Output truncated: exceeded 64 KB limit.';
      } else if (exitCode !== 0) {
        status = 'error';
      }

      resolve({
        status,
        stdout: transcript,
        stderr,
        exitCode:
          cpuTimedOut || wallTimedOut || idleTimedOut || memoryExceeded || stopReason
            ? null
            : exitCode,
        durationMs: Date.now() - startTime,
        truncated: outputTruncated,
        interactiveMode: 'pty',
      });
    });
  });
}

async function monitorInteractivePipe({
  runArgs,
  tempDir,
  strippedEnv,
  code,
  stdin,
  signal,
  cpuLimitSec,
  idleTimeoutMs,
  wallTimeoutMs,
  onOutput,
  registerSession,
  startTime,
}) {
  return await new Promise((resolve) => {
    let transcript = '';
    let stderr = '';
    let totalInputBytes = 0;
    let executionDone = false;
    let cpuTimedOut = false;
    let wallTimedOut = false;
    let idleTimedOut = false;
    let memoryExceeded = false;
    let outputTruncated = false;
    let stopReason = null;

    const child = spawn(runArgs[0], runArgs.slice(1), {
      cwd: tempDir,
      env: strippedEnv,
      detached: true,
      shell: false,
    });

    let idleTimer = null;
    const resetIdleTimer = () => {
      if (idleTimer) clearTimeout(idleTimer);
      if (executionDone || idleTimeoutMs <= 0) return;
      idleTimer = setTimeout(() => {
        if (!executionDone) {
          idleTimedOut = true;
          killProcessGroup(child.pid);
        }
      }, idleTimeoutMs);
    };

    const wallTimer = setTimeout(() => {
      if (!executionDone) {
        wallTimedOut = true;
        killProcessGroup(child.pid);
      }
    }, wallTimeoutMs);

    const writePipe = (data, { isPrefill = false } = {}) => {
      if (executionDone || typeof data !== 'string') return false;
      const bytes = Buffer.byteLength(data, 'utf8');
      if (totalInputBytes + bytes > MAX_INPUT_BYTES) {
        if (onOutput) onOutput('stderr', '\r\n[Input limit exceeded (64 KB max)]\r\n');
        return false;
      }
      if (!isPrefill) {
        prefillFeeder.notifyLiveInput();
      }
      totalInputBytes += bytes;
      resetIdleTimer();
      const normalized = data.replace(/\r\n?/g, '\n');
      try {
        child.stdin.write(normalized);
        const echoChunk = normalized.replace(/\n/g, '\r\n');
        transcript += echoChunk;
        if (onOutput) onOutput('stdout', echoChunk);
        return true;
      } catch {
        return false;
      }
    };

    const prefillFeeder = createPrefillFeeder({
      stdin,
      code,
      mode: 'pipe',
      writeFn: writePipe,
      onEofFn: () => {
        try {
          child.stdin.end();
        } catch {}
      },
    });

    if (typeof registerSession === 'function') {
      registerSession({
        mode: 'pipe',
        writeInput: (data) => {
          if (data === '\x04') {
            try {
              child.stdin.end();
            } catch {}
            return true;
          }
          return writePipe(data, { isPrefill: false });
        },
        resize: () => {},
        stop: (reason = 'stopped') => {
          if (!executionDone) {
            stopReason = reason;
            killProcessGroup(child.pid);
          }
        },
      });
    }

    const onAbort = () => {
      if (!executionDone) {
        stopReason = signal?.reason === 'stopped' ? 'stopped' : 'cancelled';
        killProcessGroup(child.pid);
      }
    };
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }

    const resourceInterval = setInterval(() => {
      if (!child.pid || executionDone) return;
      try {
        const out = execSync(`ps -o rss= -g ${child.pid}`, {
          stdio: ['pipe', 'pipe', 'ignore'],
        }).toString();
        const totalRssKb = out
          .trim()
          .split('\n')
          .map((line) => parseInt(line.trim(), 10) || 0)
          .reduce((sum, val) => sum + val, 0);
        if (totalRssKb > MAX_MEMORY_KB) {
          memoryExceeded = true;
          killProcessGroup(child.pid);
          clearInterval(resourceInterval);
        }
      } catch {}
    }, 150);

    resetIdleTimer();

    if ((!stdin || stdin.length === 0) && needsInitialEofOrPipe(code)) {
      try {
        child.stdin.end();
      } catch {}
    }

    const handleStream = (streamName, chunk) => {
      if (executionDone) return;
      resetIdleTimer();
      prefillFeeder.notifyOutput();
      const text = chunk.toString();
      const totalUsed = Buffer.byteLength(transcript, 'utf8') + Buffer.byteLength(stderr, 'utf8');
      const chunkBytes = Buffer.byteLength(text, 'utf8');
      if (totalUsed + chunkBytes > MAX_OUTPUT_BYTES) {
        outputTruncated = true;
        killProcessGroup(child.pid);
        return;
      }
      if (streamName === 'stdout') {
        transcript += text;
      } else {
        stderr += text;
      }
      if (onOutput) onOutput(streamName, text.replace(/\r?\n/g, '\r\n'));
    };

    child.stdout.on('data', (c) => handleStream('stdout', c));
    child.stderr.on('data', (c) => handleStream('stderr', c));

    child.on('error', (err) => {
      if (!executionDone) {
        executionDone = true;
        clearTimeout(wallTimer);
        clearTimeout(idleTimer);
        clearInterval(resourceInterval);
        prefillFeeder.clear();
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve({
          status: 'error',
          stdout: transcript,
          stderr: `Execution error: ${err.message}`,
          exitCode: null,
          durationMs: Date.now() - startTime,
          truncated: outputTruncated,
          interactiveMode: 'pipe',
        });
      }
    });

    child.on('close', (exitCode, sig) => {
      if (!executionDone) {
        executionDone = true;
        clearTimeout(wallTimer);
        clearTimeout(idleTimer);
        clearInterval(resourceInterval);
        prefillFeeder.clear();
        if (signal) signal.removeEventListener('abort', onAbort);

        let status = 'success';
        if (stopReason === 'stopped') {
          status = 'stopped';
          stderr = stderr ? `${stderr}\nExecution stopped by user.` : 'Execution stopped by user.';
        } else if (stopReason === 'cancelled') {
          status = 'error';
          stderr = stderr ? `${stderr}\nExecution stopped by user.` : 'Execution stopped by user.';
        } else if (idleTimedOut) {
          status = 'input_timeout';
          stderr = `Execution timed out waiting for input (${Math.round(idleTimeoutMs / 1000)}s idle limit).`;
        } else if (cpuTimedOut || wallTimedOut || sig === 'SIGXCPU' || exitCode === 152) {
          status = 'timeout';
          stderr = `CPU time limit (${cpuLimitSec}s) exceeded.`;
        } else if (memoryExceeded) {
          status = 'memory';
        } else if (outputTruncated) {
          status = 'error';
        } else if (exitCode !== 0) {
          status = 'error';
        }

        resolve({
          status,
          stdout: transcript,
          stderr,
          exitCode:
            cpuTimedOut || wallTimedOut || idleTimedOut || memoryExceeded || stopReason
              ? null
              : exitCode,
          durationMs: Date.now() - startTime,
          truncated: outputTruncated,
          interactiveMode: 'pipe',
        });
      }
    });
  });
}
