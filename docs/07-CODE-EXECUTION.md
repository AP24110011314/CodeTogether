# 07 — Code Execution Without Docker

## 1. Honest Threat Model
Docker/gVisor are out. On macOS there are no cgroups or Linux namespaces, so a child process **cannot** be fully isolated. The design therefore uses defense in depth for development/demo, plus a pluggable executor so production can use a stronger backend.

**Rule:** the main server process never evaluates user code. All code runs in short-lived child processes.

## 2. Executor Interface
```js
// services/sandbox/index.js
export async function execute({
  language, code, stdin, interactive, cols, rows,
  onMode, onOutput, registerSession, signal
}) -> {
  status, stdout, stderr, exitCode, durationMs, truncated, interactiveMode
}
```
Selected by `EXECUTOR` env var:
| Value | Backend | Use |
|-------|---------|-----|
| `local` (default) | Hardened interactive PTY / child-process runner (this doc) | macOS dev/demo & WebSocket VPS/Render hosts |
| `judge0` | Hosted Judge0 CE API (`JUDGE0_URL`, `JUDGE0_KEY`) | Batch cloud sandbox fallback |

Implement both behind the same interface; the rest of the app never knows which is active.

## 3. Local Runner Algorithm (`runner.js`)
1. Make temp dir: `fs.mkdtemp(os.tmpdir()/ct-run-)` with mode 0700.
2. Write source to a file named per `languages.js`.
3. If the language compiles (C, C++, Java, Go), run compile step first with its own 10 s timeout; compile errors → `status:'error'`, stderr = compiler output.
4. Spawn inside a real pseudo-terminal using **`node-pty`** (`interactive: true`) so C/C++/Java/Python stdout is line-buffered and prompts (e.g. `printf("Enter: ")`) flush immediately:
   - `cwd` = temp dir, `shell: false` (via tiny `run_wrapper.sh`), `env` = minimal `{ PATH, HOME: tempDir, LANG, LC_ALL, TERM: 'xterm-256color', PYTHONUNBUFFERED: '1' }` (never pass `process.env` secrets).
   - If `node-pty` fails to load or spawn on the host, automatically fall back to `child_process.spawn` with open piped `stdin` (`interactiveMode: 'pipe'`, `python3 -u`) and report the degraded mode to clients.
   - Stream `stdout`/`stderr` chunks in real time via `onOutput` (`run:output`). Forward live `run:input` (≤ 4 KB/msg, ≤ 64 KB/run) and `run:resize` from the runner or room owner.
   - If optional pre-filled `stdin` was provided in `run:start`, feed lines automatically once the program prints its first prompt (or after 260 ms), sending EOF (`\x04`) only for whole-stream readers.
5. Wrap command with limits through `run_wrapper.sh`: `ulimit -t <cpuSec> -f 65536 -n 64` (CPU limit kills busy infinite loops in ~5 s with `SIGXCPU` without penalizing time spent waiting for user input).
6. **Three-tier timeout model (interactive):**
   - **CPU time limit (~5 s):** `ulimit -t` + `ps` CPU-time check kills busy loops → `status: 'timeout'`.
   - **Idle-input timeout (60 s):** resets on every output chunk or `run:input`; if idle waiting for input for 60 s, kills process group → `status: 'input_timeout'`.
   - **Hard wall-clock cap (5 min):** kills any runaway session → `status: 'timeout'`.
7. Memory watchdog: every 150 ms check `ps -o rss=` on the process group; if RSS > 256 MB kill → `status: 'memory'`.
8. Output caps: accumulate transcript up to 64 KB; beyond that stop reading, kill the process, set `truncated: true`.
9. `finally`: remove temp dir with `fs.rm(dir,{recursive:true,force:true})`; clear timers; kill orphaned runs 3 s after runner disconnect if no other socket remains in the room.

## 4. Language Config (`languages.js`)
```js
javascript: { file:'main.js',   run:['node','main.js'] }
python:     { file:'main.py',   run:['python3','-u','main.py'] }
typescript: { file:'main.ts',   run:['<local tsx>','main.ts'] }
c:          { file:'main.c',    compile:['gcc','main.c','-o','main'], run:['./main'] }
cpp:        { file:'main.cpp',  compile:['g++','main.cpp','-o','main'], run:['./main'] }
java:       { file:'Main.java', compile:['javac','Main.java'], run:['java','Main'] }
go:         { file:'main.go',   run:['go','run','main.go'] }
sql:        { file:'main.sql',  run:['python3','-u','sqlRunner.py','main.sql'] }
```
Probe at startup with `which` / binary existence; expose only available ones. On hosts with `node-pty`, install build tools (`xcode-select --install` on macOS, `build-essential python3` on Linux/Render).

## 5. Queue and Rate Limits (`runQueue.js`)
- `p-queue` concurrency **2**, max pending **20** (else `run:rejected queue_full`).
- Per-user: 5 runs/minute (in-memory sliding window), **1 concurrent run per user and 1 active run per room**.
- Only runner or room owner may send `run:input`, `run:resize`, or `run:stop`; viewers can watch `run:output` read-only. Source always taken from server-side Y.Doc.
- Persist every transcript (`stdout`/`stderr`) and `interactiveMode` as `ExecutionRun` and broadcast `run:result`.

## 6. Hardening Upgrades (when deploying to Linux, still no Docker)
- Run executor as an unprivileged OS user with no access to app files.
- `firejail` or `bubblewrap (bwrap)` wrapper: `--net=none --private --rlimit-as=268435456 --read-only=/`
- cgroups via `systemd-run --user --scope -p MemoryMax=256M -p CPUQuota=50%`
- Or use `EXECUTOR=judge0` against a hosted instance.

## 7. Known Limitations (document in README)
On macOS the local runner cannot block network access or reading world-readable files. Use it only with trusted users in development; use the Linux hardening or Judge0 for public deployment.

## 8. Output Panel Contract
Show: status badge, stdout, stderr (red), exit code, duration, "output truncated" notice, who ran it, timestamp.
