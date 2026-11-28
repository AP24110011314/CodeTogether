import { useEffect, useMemo, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { useRoomStore } from '../../store/roomStore.js';
import { useAuthStore } from '../../store/authStore.js';
import { useThemeStore } from '../../store/themeStore.js';
import { getSocket } from '../../lib/socket.js';
import {
  Terminal,
  FileInput,
  History,
  Copy,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  User,
  AlertTriangle,
  Square,
  Loader2,
  Send,
  Lightbulb,
  Info,
} from 'lucide-react';

const INPUT_READ_PATTERN =
  /readline|prompt\s*\(|input\s*\(|scanf\s*\(|cin\s*>>|Scanner\s*\(|fmt\.Scan|gets\s*\(/;

export function OutputPanel({
  isBottomOpen,
  setIsBottomOpen,
  bottomTab,
  setBottomTab,
  isMobileFullHeight = false,
  onStopClick,
  getEditorCode,
}) {
  const {
    role,
    runs,
    activeRun,
    latestRunResult,
    liveOutputChunks,
    liveTranscript,
    terminalClearSeq,
    runError,
    stdin,
    setStdin,
  } = useRoomStore();

  const currentUser = useAuthStore((state) => state.user);
  const appTheme = useThemeStore((state) => state.theme);

  const [selectedRun, setSelectedRun] = useState(null);
  const [copied, setCopied] = useState(false);
  const [quickInput, setQuickInput] = useState('');

  const termContainerRef = useRef(null);
  const termRef = useRef(null);
  const fitAddonRef = useRef(null);
  const writtenCountRef = useRef(0);
  const pipeLineBufferRef = useRef('');

  const displayRun = selectedRun || (!activeRun ? (latestRunResult || (runs.length > 0 ? runs[0] : null)) : null);

  const isRunnerOrOwner = Boolean(
    activeRun &&
      activeRun.status === 'running' &&
      role !== 'viewer' &&
      (activeRun.by?.id === currentUser?.id || role === 'owner')
  );
  const interactiveMode = activeRun?.mode || displayRun?.interactiveMode || 'pty';

  const activeRunRef = useRef(activeRun);
  const canTypeRef = useRef(isRunnerOrOwner);
  const modeRef = useRef(interactiveMode);

  useEffect(() => {
    activeRunRef.current = activeRun;
    canTypeRef.current = isRunnerOrOwner;
    modeRef.current = interactiveMode;
    if (termRef.current) {
      termRef.current.options.disableStdin = !isRunnerOrOwner;
      if (isRunnerOrOwner && isBottomOpen && bottomTab === 'output' && window.innerWidth >= 900) {
        termRef.current.focus();
      }
    }
  }, [activeRun, isRunnerOrOwner, interactiveMode, isBottomOpen, bottomTab]);

  // Clear history selection whenever a new run starts
  useEffect(() => {
    if (terminalClearSeq > 0 || activeRun) {
      setSelectedRun(null);
      setQuickInput('');
    }
  }, [terminalClearSeq, activeRun]);

  // Initialize and tear down xterm.js instance when Output tab is visible
  useEffect(() => {
    if (!isBottomOpen || bottomTab !== 'output' || !termContainerRef.current) {
      return undefined;
    }

    const isDark = appTheme === 'dark';
    const term = new XTerm({
      convertEol: true,
      cursorBlink: true,
      cursorStyle: 'bar',
      scrollback: 3000,
      fontSize: window.innerWidth < 900 ? 12 : 13,
      fontFamily: 'JetBrains Mono, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      disableStdin: !canTypeRef.current,
      theme: isDark
        ? {
            background: '#050608',
            foreground: '#F1F5F9',
            cursor: '#7C93FF',
            selectionBackground: 'rgba(124, 147, 255, 0.35)',
          }
        : {
            background: '#FFFFFF',
            foreground: '#0F172A',
            cursor: '#4F6BF6',
            selectionBackground: 'rgba(79, 107, 246, 0.22)',
          },
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(termContainerRef.current);

    try {
      fitAddon.fit();
    } catch {
      // ignore initial fit if hidden
    }

    termRef.current = term;
    fitAddonRef.current = fitAddon;
    writtenCountRef.current = 0;
    pipeLineBufferRef.current = '';

    // Replay current run chunks or selected historical transcript
    const chunks = useRoomStore.getState().liveOutputChunks || [];
    if (chunks.length > 0) {
      for (const c of chunks) {
        if (c.stream === 'stderr') {
          term.write(`\x1b[31m${c.data}\x1b[0m`);
        } else {
          term.write(c.data);
        }
      }
      writtenCountRef.current = chunks.length;
    }

    const onDataDisp = term.onData((data) => {
      if (!canTypeRef.current || !activeRunRef.current?.runId) return;
      const socket = getSocket();
      if (!socket || !socket.connected) return;
      const runId = activeRunRef.current.runId;

      if (modeRef.current === 'pipe') {
        // Piped fallback doesn't echo back from tty, so buffer line locally until Enter
        if (data === '\r' || data === '\n') {
          const line = pipeLineBufferRef.current;
          pipeLineBufferRef.current = '';
          socket.emit('run:input', { runId, data: `${line}\n` });
        } else if (data === '\x7f' || data === '\b') {
          if (pipeLineBufferRef.current.length > 0) {
            pipeLineBufferRef.current = pipeLineBufferRef.current.slice(0, -1);
            term.write('\b \b');
          }
        } else if (data === '\x04') {
          socket.emit('run:input', { runId, data: '\x04' });
        } else {
          pipeLineBufferRef.current += data;
          term.write(data);
        }
        return;
      }

      // Real PTY mode: forward keystroke/line directly and let node-pty echo cleanly
      socket.emit('run:input', { runId, data });
    });

    let resizeTimer = null;
    const handleResize = () => {
      if (!fitAddonRef.current || !termRef.current) return;
      try {
        fitAddonRef.current.fit();
        const socket = getSocket();
        if (
          canTypeRef.current &&
          activeRunRef.current?.runId &&
          socket &&
          socket.connected
        ) {
          socket.emit('run:resize', {
            runId: activeRunRef.current.runId,
            cols: termRef.current.cols,
            rows: termRef.current.rows,
          });
        }
      } catch {
        // ignore resize errors during teardown
      }
    };

    const observer = new ResizeObserver(() => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(handleResize, 60);
    });
    observer.observe(termContainerRef.current);
    window.addEventListener('resize', handleResize);

    return () => {
      clearTimeout(resizeTimer);
      window.removeEventListener('resize', handleResize);
      observer.disconnect();
      onDataDisp.dispose();
      term.dispose();
      termRef.current = null;
      fitAddonRef.current = null;
      writtenCountRef.current = 0;
    };
  }, [isBottomOpen, bottomTab, isMobileFullHeight]);

  // Update xterm colors when Light/Dark theme toggles without recreating terminal
  useEffect(() => {
    if (!termRef.current) return;
    const isDark = appTheme === 'dark';
    termRef.current.options.theme = isDark
      ? {
          background: '#050608',
          foreground: '#F1F5F9',
          cursor: '#7C93FF',
          selectionBackground: 'rgba(124, 147, 255, 0.35)',
        }
      : {
          background: '#FFFFFF',
          foreground: '#0F172A',
          cursor: '#4F6BF6',
          selectionBackground: 'rgba(79, 107, 246, 0.22)',
        };
  }, [appTheme]);

  // Clear terminal when a new run begins
  useEffect(() => {
    if (!termRef.current) return;
    termRef.current.reset();
    writtenCountRef.current = 0;
    pipeLineBufferRef.current = '';
  }, [terminalClearSeq]);

  // Append newly arrived live chunks
  useEffect(() => {
    if (!termRef.current || selectedRun) return;
    const chunks = liveOutputChunks || [];
    for (let i = writtenCountRef.current; i < chunks.length; i++) {
      const c = chunks[i];
      if (c.stream === 'stderr') {
        termRef.current.write(`\x1b[31m${c.data}\x1b[0m`);
      } else {
        termRef.current.write(c.data);
      }
    }
    writtenCountRef.current = chunks.length;
  }, [liveOutputChunks, selectedRun]);

  // When a historical or completed run is viewed with no active stream (e.g. page reload / History click)
  useEffect(() => {
    if (!termRef.current || activeRun) return;
    const targetRun = selectedRun || (liveOutputChunks.length === 0 ? displayRun : null);
    if (!targetRun) return;

    termRef.current.reset();
    writtenCountRef.current = 0;
    if (targetRun.stdout) {
      termRef.current.write(targetRun.stdout.replace(/\r?\n/g, '\r\n'));
    }
    if (targetRun.stderr) {
      if (targetRun.stdout) termRef.current.write('\r\n');
      termRef.current.write(`\x1b[31m${targetRun.stderr.replace(/\r?\n/g, '\r\n')}\x1b[0m`);
    }
  }, [selectedRun, displayRun?.id, activeRun, liveOutputChunks.length]);

  const handleSendQuickInput = (e) => {
    e.preventDefault();
    if (!isRunnerOrOwner || !activeRun?.runId) return;
    const socket = getSocket();
    if (!socket || !socket.connected) return;

    socket.emit('run:input', {
      runId: activeRun.runId,
      data: `${quickInput}\n`,
    });
    setQuickInput('');
  };

  const handleSendEof = () => {
    if (!isRunnerOrOwner || !activeRun?.runId) return;
    const socket = getSocket();
    if (!socket || !socket.connected) return;
    socket.emit('run:input', { runId: activeRun.runId, data: '\x04' });
  };

  const handleCopyOutput = () => {
    const text =
      (selectedRun
        ? `${selectedRun.stdout || ''}${selectedRun.stderr ? '\n' + selectedRun.stderr : ''}`
        : liveTranscript || `${displayRun?.stdout || ''}${displayRun?.stderr ? '\n' + displayRun.stderr : ''}`);
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const showSmartInputHint = useMemo(() => {
    if (activeRun || !displayRun || displayRun.status === 'rejected') return false;
    const code = typeof getEditorCode === 'function' ? getEditorCode() : displayRun.code || '';
    const hadPrefill = Boolean((displayRun.stdin || '').trim());
    const looksInteractive = INPUT_READ_PATTERN.test(code);
    const finishedFast = (displayRun.durationMs ?? 9999) < 1500;
    return looksInteractive && !hadPrefill && finishedFast && displayRun.status !== 'input_timeout';
  }, [activeRun, displayRun, getEditorCode]);

  const getStatusBadge = (status, exitCode) => {
    switch (status) {
      case 'success':
        return {
          bg: 'rgba(34, 197, 94, 0.15)',
          border: 'rgba(34, 197, 94, 0.35)',
          text: 'var(--success)',
          label: `✓ Success (Exit ${exitCode ?? 0})`,
        };
      case 'timeout':
        return {
          bg: 'rgba(245, 158, 11, 0.15)',
          border: 'rgba(245, 158, 11, 0.35)',
          text: 'var(--accent)',
          label: '⏱ Timeout (Limit Exceeded)',
        };
      case 'input_timeout':
        return {
          bg: 'rgba(245, 158, 11, 0.15)',
          border: 'rgba(245, 158, 11, 0.35)',
          text: 'var(--accent)',
          label: '⌛ Input timeout (60s idle)',
        };
      case 'stopped':
        return {
          bg: 'rgba(100, 116, 139, 0.18)',
          border: 'rgba(100, 116, 139, 0.35)',
          text: 'var(--text-secondary)',
          label: '■ Stopped',
        };
      case 'memory':
        return {
          bg: 'rgba(239, 68, 68, 0.15)',
          border: 'rgba(239, 68, 68, 0.35)',
          text: 'var(--danger)',
          label: '🛑 Memory Limit (256MB)',
        };
      case 'error':
        return {
          bg: 'rgba(239, 68, 68, 0.15)',
          border: 'rgba(239, 68, 68, 0.35)',
          text: 'var(--danger)',
          label: `✕ Error (Exit ${exitCode ?? 1})`,
        };
      case 'rejected':
        return {
          bg: 'rgba(245, 158, 11, 0.15)',
          border: 'rgba(245, 158, 11, 0.35)',
          text: 'var(--accent)',
          label: '⚠ Run Rejected',
        };
      case 'queued':
        return {
          bg: 'rgba(79, 107, 246, 0.15)',
          border: 'rgba(79, 107, 246, 0.35)',
          text: 'var(--primary)',
          label: '⏳ Queued',
        };
      case 'running':
        return {
          bg: 'rgba(20, 184, 166, 0.15)',
          border: 'rgba(20, 184, 166, 0.35)',
          text: 'var(--secondary)',
          label: '⚡ Running... waiting for input',
        };
      default:
        return {
          bg: 'var(--glass-bg-subtle)',
          border: 'var(--glass-border-subtle)',
          text: 'var(--text-muted)',
          label: status || 'Unknown',
        };
    }
  };

  const activeBadge = activeRun
    ? getStatusBadge(activeRun.status, null)
    : displayRun
    ? getStatusBadge(displayRun.status, displayRun.exitCode)
    : null;

  return (
    <div
      className="glass"
      style={{
        ...styles.bottomPanel,
        height: isMobileFullHeight ? '100%' : isBottomOpen ? '295px' : '42px',
        flex: isMobileFullHeight ? 1 : 'none',
      }}
    >
      {/* Header bar */}
      <div style={styles.bottomHeader}>
        <div style={styles.headerLeft}>
          <button
            type="button"
            onClick={() => {
              setBottomTab('output');
              setIsBottomOpen(true);
            }}
            style={{
              ...styles.panelTab,
              ...(isBottomOpen && bottomTab === 'output' ? styles.activePanelTab : {}),
            }}
          >
            <Terminal size={14} />
            <span>Output</span>
            {activeRun && <span style={styles.activeDot} />}
          </button>

          <button
            type="button"
            onClick={() => {
              setBottomTab('stdin');
              setIsBottomOpen(true);
            }}
            style={{
              ...styles.panelTab,
              ...(isBottomOpen && bottomTab === 'stdin' ? styles.activePanelTab : {}),
            }}
          >
            <FileInput size={14} />
            <span>Stdin {stdin?.trim() ? '•' : ''}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setBottomTab('history');
              setIsBottomOpen(true);
            }}
            style={{
              ...styles.panelTab,
              ...(isBottomOpen && bottomTab === 'history' ? styles.activePanelTab : {}),
            }}
          >
            <History size={14} />
            <span>History ({runs.length})</span>
          </button>
        </div>

        <div style={styles.headerRight}>
          {activeRun && (role === 'owner' || activeRun.by?.id === currentUser?.id) && onStopClick && (
            <button
              type="button"
              onClick={onStopClick}
              className="btn btn-danger"
              style={{ padding: '4px 10px', fontSize: '0.75rem', height: '28px', gap: '4px' }}
              title="Stop active process"
            >
              <Square size={11} fill="currentColor" />
              <span>Stop</span>
            </button>
          )}

          {isBottomOpen && bottomTab === 'output' && (displayRun || liveTranscript) && (
            <button
              type="button"
              onClick={handleCopyOutput}
              className="btn btn-secondary"
              style={{ padding: '4px 8px', fontSize: '0.75rem', height: '28px' }}
              title="Copy terminal transcript"
            >
              {copied ? <Check size={12} style={{ color: 'var(--success)' }} /> : <Copy size={12} />}
              <span className="desktop-only">{copied ? 'Copied' : 'Copy'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsBottomOpen(!isBottomOpen)}
            className="btn btn-ghost"
            style={{ padding: '4px 8px', height: '28px', color: 'var(--text-muted)' }}
            title={isBottomOpen ? 'Collapse panel' : 'Expand panel'}
            aria-label={isBottomOpen ? 'Collapse output panel' : 'Expand output panel'}
          >
            {isBottomOpen ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
          </button>
        </div>
      </div>

      {isBottomOpen && (
        <div style={styles.bottomContent}>
          {/* TAB 1: INTERACTIVE TERMINAL OUTPUT */}
          {bottomTab === 'output' && (
            <div style={styles.outputContainer}>
              {/* Live status + runner info bar */}
              {(activeBadge || runError) && (
                <div style={styles.resultMeta}>
                  <div style={styles.metaLeft}>
                    {activeBadge && (
                      <span
                        className="badge-glass"
                        style={{
                          backgroundColor: activeBadge.bg,
                          borderColor: activeBadge.border,
                          color: activeBadge.text,
                          fontWeight: '600',
                        }}
                      >
                        {activeRun && (
                          <Loader2
                            size={11}
                            className="spinner"
                            style={{ animation: 'spin 1s linear infinite' }}
                          />
                        )}
                        <span>{activeBadge.label}</span>
                      </span>
                    )}
                    {!activeRun && displayRun?.durationMs !== undefined && (
                      <span style={styles.metaItem}>
                        <Clock size={12} />
                        <span>{displayRun.durationMs}ms</span>
                      </span>
                    )}
                    {(activeRun?.language || displayRun?.language) && (
                      <span className="badge-glass" style={{ textTransform: 'capitalize' }}>
                        {activeRun?.language || displayRun?.language}
                      </span>
                    )}
                    {(activeRun?.by || displayRun?.by || displayRun?.user) && (
                      <span style={styles.metaItem}>
                        <User size={12} />
                        <span>
                          {(activeRun?.by || displayRun?.by || displayRun?.user)?.name || 'User'}
                        </span>
                      </span>
                    )}
                    {activeRun && !isRunnerOrOwner && (
                      <span className="badge-glass" style={{ fontSize: '0.6875rem' }}>
                        Read-only (viewer)
                      </span>
                    )}
                  </div>

                  {displayRun?.truncated && !activeRun && (
                    <div className="badge-glass badge-accent">
                      ⚠ Output capped at 64 KB
                    </div>
                  )}
                </div>
              )}

              {interactiveMode === 'pipe' && (activeRun || displayRun) && (
                <div style={styles.degradedNotice}>
                  <Info size={13} style={{ flexShrink: 0 }} />
                  <span>
                    Interactive mode degraded (piped I/O): C/C++ prompts without newlines may buffer until flush.
                  </span>
                </div>
              )}

              {runError && (
                <div style={styles.errorAlert}>
                  <AlertTriangle size={15} style={{ color: 'var(--danger)', flexShrink: 0 }} />
                  <span>{runError}</span>
                </div>
              )}

              {showSmartInputHint && (
                <div style={styles.smartHint}>
                  <Lightbulb size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                  <span>
                    This code appears to read input. Type directly in the terminal while it runs, or pre-fill lines in the <strong>Stdin</strong> tab.
                  </span>
                </div>
              )}

              {/* Live XTerm.js Interactive Terminal Canvas */}
              <div
                style={{
                  ...styles.terminalBox,
                  backgroundColor: appTheme === 'dark' ? '#050608' : '#FFFFFF',
                }}
                onClick={() => {
                  if (isRunnerOrOwner && termRef.current) {
                    termRef.current.focus();
                  }
                }}
              >
                <div ref={termContainerRef} style={styles.xtermMount} />
                {!activeRun && !displayRun && liveOutputChunks.length === 0 && (
                  <div style={styles.emptyOverlay}>
                    <span>
                      Ready. Click <strong>Run</strong> (<kbd style={styles.kbd}>⌘/Ctrl+Enter</kbd>) to start an interactive terminal session.
                    </span>
                  </div>
                )}
              </div>

              {/* Explicit Input Line (touch/mobile friendly + fast line submission while running) */}
              {isRunnerOrOwner && (
                <form onSubmit={handleSendQuickInput} style={styles.quickInputForm}>
                  <input
                    type="text"
                    value={quickInput}
                    onChange={(e) => setQuickInput(e.target.value)}
                    placeholder="Type input & press Enter (or type directly above)..."
                    className="input-glass"
                    style={styles.quickInputField}
                    aria-label="Send line to running program"
                  />
                  <button
                    type="submit"
                    className="btn btn-primary"
                    style={styles.quickSendBtn}
                    title="Send input line (Enter)"
                  >
                    <Send size={14} />
                    <span>Send</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSendEof}
                    className="btn btn-secondary"
                    style={styles.eofBtn}
                    title="Send EOF (Ctrl+D)"
                  >
                    ^D
                  </button>
                </form>
              )}
            </div>
          )}

          {/* TAB 2: OPTIONAL PRE-FILL STDIN */}
          {bottomTab === 'stdin' && (
            <div style={styles.stdinContainer}>
              <div style={styles.stdinHint}>
                Optional. If your program reads input, you can type it live in the Output terminal, or pre-fill it here (one value per line).
              </div>
              <textarea
                value={stdin}
                onChange={(e) => setStdin(e.target.value)}
                placeholder="e.g.&#10;10&#10;20"
                className="input-glass"
                style={styles.stdinTextarea}
              />
            </div>
          )}

          {/* TAB 3: RUN HISTORY */}
          {bottomTab === 'history' && (
            <div style={styles.historyContainer}>
              {runs.length === 0 ? (
                <div style={styles.emptyHistory}>No execution runs recorded in this room yet.</div>
              ) : (
                <div style={styles.historyList}>
                  {runs.map((r, i) => {
                    const isSelected = displayRun?.id === r.id || displayRun?._id === r._id;
                    const badge = getStatusBadge(r.status, r.exitCode);

                    return (
                      <div
                        key={r.id || r._id || i}
                        onClick={() => {
                          setSelectedRun(r);
                          setBottomTab('output');
                        }}
                        className={isSelected ? 'glass' : 'glass-subtle'}
                        style={{
                          ...styles.historyItem,
                          borderColor: isSelected ? 'var(--primary)' : 'var(--glass-border-subtle)',
                        }}
                      >
                        <div style={styles.historyItemTop}>
                          <span
                            className="badge-glass"
                            style={{
                              backgroundColor: badge.bg,
                              borderColor: badge.border,
                              color: badge.text,
                            }}
                          >
                            {badge.label}
                          </span>
                          <span style={styles.historyTime}>
                            {new Date(r.createdAt).toLocaleTimeString()}
                          </span>
                        </div>
                        <div style={styles.historyItemMeta}>
                          <span>⏱ {r.durationMs || 0}ms</span>
                          <span>🔤 {r.language}</span>
                          <span>👤 {r.by?.name || r.user?.name || 'User'}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const styles = {
  bottomPanel: {
    display: 'flex',
    flexDirection: 'column',
    borderRadius: 'var(--radius-md)',
    border: '1px solid var(--glass-border)',
    boxShadow: 'var(--glass-shadow)',
    transition: 'height var(--transition-normal)',
    overflow: 'hidden',
    zIndex: 15,
  },
  bottomHeader: {
    height: '42px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '0 14px',
    backgroundColor: 'var(--glass-bg-subtle)',
    borderBottom: '1px solid var(--glass-border)',
    flexShrink: 0,
  },
  headerLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
  },
  panelTab: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    padding: '5px 10px',
    background: 'transparent',
    border: '1px solid transparent',
    color: 'var(--text-secondary)',
    fontSize: '0.75rem',
    fontWeight: '500',
    cursor: 'pointer',
    borderRadius: 'var(--radius-sm)',
    position: 'relative',
    transition: 'all var(--transition-fast)',
  },
  activePanelTab: {
    background: 'var(--glass-bg-strong)',
    border: '1px solid var(--glass-border)',
    color: 'var(--primary)',
    fontWeight: '600',
    boxShadow: '0 2px 6px rgba(0, 0, 0, 0.08)',
  },
  activeDot: {
    width: '6px',
    height: '6px',
    borderRadius: '50%',
    backgroundColor: 'var(--secondary)',
    animation: 'pulse 1.5s infinite',
  },
  headerRight: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
  },
  bottomContent: {
    flex: 1,
    overflow: 'hidden',
    display: 'flex',
    flexDirection: 'column',
  },
  outputContainer: {
    flex: 1,
    padding: '10px 12px',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    overflow: 'hidden',
  },
  resultMeta: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: '8px',
    flexShrink: 0,
  },
  metaLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexWrap: 'wrap',
  },
  metaItem: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    fontSize: '0.75rem',
    color: 'var(--text-secondary)',
  },
  degradedNotice: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    padding: '5px 10px',
    borderRadius: 'var(--radius-sm)',
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
    border: '1px solid rgba(245, 158, 11, 0.25)',
    color: 'var(--accent)',
    fontSize: '0.71875rem',
    flexShrink: 0,
  },
  smartHint: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    padding: '6px 10px',
    borderRadius: 'var(--radius-sm)',
    backgroundColor: 'rgba(var(--primary-rgb), 0.10)',
    border: '1px solid rgba(var(--primary-rgb), 0.25)',
    color: 'var(--text-primary)',
    fontSize: '0.75rem',
    flexShrink: 0,
  },
  errorAlert: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    backgroundColor: 'rgba(239, 68, 68, 0.1)',
    border: '1px solid rgba(239, 68, 68, 0.25)',
    color: 'var(--danger)',
    padding: '6px 10px',
    borderRadius: 'var(--radius-sm)',
    fontSize: '0.75rem',
    flexShrink: 0,
  },
  terminalBox: {
    flex: 1,
    minHeight: '110px',
    borderRadius: 'var(--radius-sm)',
    border: '1px solid var(--editor-border)',
    padding: '6px 8px',
    position: 'relative',
    overflow: 'hidden',
    display: 'flex',
  },
  xtermMount: {
    width: '100%',
    height: '100%',
  },
  emptyOverlay: {
    position: 'absolute',
    inset: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '16px',
    textAlign: 'center',
    pointerEvents: 'none',
    fontSize: '0.8125rem',
    color: 'var(--text-muted)',
  },
  quickInputForm: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    flexShrink: 0,
  },
  quickInputField: {
    flex: 1,
    padding: '8px 12px',
    fontSize: '0.8125rem',
    fontFamily: 'var(--font-mono)',
    minHeight: '38px',
  },
  quickSendBtn: {
    padding: '8px 14px',
    fontSize: '0.8125rem',
    minHeight: '38px',
    minWidth: '44px',
    gap: '5px',
    flexShrink: 0,
  },
  eofBtn: {
    padding: '8px 10px',
    fontSize: '0.75rem',
    fontFamily: 'var(--font-mono)',
    minHeight: '38px',
    minWidth: '44px',
    flexShrink: 0,
  },
  kbd: {
    padding: '2px 6px',
    borderRadius: '4px',
    backgroundColor: 'var(--glass-bg-subtle)',
    border: '1px solid var(--glass-border)',
    fontSize: '0.75rem',
    fontFamily: 'var(--font-mono)',
    color: 'var(--text-primary)',
  },
  stdinContainer: {
    flex: 1,
    padding: '12px 16px',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  stdinHint: {
    fontSize: '0.75rem',
    color: 'var(--text-secondary)',
  },
  stdinTextarea: {
    flex: 1,
    fontFamily: 'var(--font-mono)',
    fontSize: '0.8125rem',
    resize: 'none',
    minHeight: '110px',
  },
  historyContainer: {
    flex: 1,
    padding: '12px 16px',
    overflowY: 'auto',
  },
  emptyHistory: {
    textAlign: 'center',
    padding: '24px 0',
    color: 'var(--text-muted)',
    fontSize: '0.8125rem',
  },
  historyList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  historyItem: {
    padding: '10px 14px',
    borderRadius: 'var(--radius-md)',
    cursor: 'pointer',
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    transition: 'all var(--transition-fast)',
  },
  historyItemTop: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  historyTime: {
    fontSize: '0.6875rem',
    color: 'var(--text-muted)',
  },
  historyItemMeta: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    fontSize: '0.75rem',
    color: 'var(--text-secondary)',
  },
};
