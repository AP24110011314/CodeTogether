import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LanguageSelect } from './LanguageSelect.jsx';
import { useRoomStore } from '../../store/roomStore.js';
import { ThemeToggle } from '../common/ThemeToggle.jsx';
import { getSocket } from '../../lib/socket.js';
import {
  ArrowLeft,
  Play,
  Square,
  Share2,
  Users,
  BookmarkPlus,
  FileInput,
  Keyboard,
  Target,
  Brain,
  Volume2,
  Settings,
  Map as MapIcon,
  ChevronDown,
  History,
  Check,
} from 'lucide-react';

const FONT_SIZES = [12, 14, 16, 18];
const EDITOR_THEMES = [
  { id: 'vs-dark', label: 'Dark' },
  { id: 'vs', label: 'Light' },
  { id: 'hc-black', label: 'High Contrast' },
  { id: 'auto', label: 'Match App' },
];

export function Toolbar({
  onShareClick,
  onMembersClick,
  onSettingsClick,
  onSnapshotsClick,
  onSaveSnippetClick,
  onInsertSnippetClick,
  onRunClick,
  onStopClick,
  onShortcutsClick,
  onChallengesClick,
  onToggleAi,
  onToggleVoice,
  isVoiceActive,
}) {
  const navigate = useNavigate();
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const moreMenuRef = useRef(null);

  const {
    room,
    role,
    language,
    members,
    activeRun,
    preferences,
    setTheme,
    setFontSize,
    setMinimap,
    setLanguage,
  } = useRoomStore();

  const isViewer = role === 'viewer';
  const isOwner = role === 'owner';
  const isRunning = Boolean(activeRun && (activeRun.status === 'running' || activeRun.status === 'queued'));

  useEffect(() => {
    if (!isMoreOpen) return undefined;

    const handleClickOutside = (e) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target)) {
        setIsMoreOpen(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setIsMoreOpen(false);
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMoreOpen]);

  const handleLanguageChange = (newLang) => {
    setLanguage(newLang);
    const socket = getSocket();
    if (socket && socket.connected && room?.id) {
      socket.emit('room:language', { roomId: room.id, language: newLang });
    }
  };

  const closeAndRun = (fn) => () => {
    setIsMoreOpen(false);
    if (typeof fn === 'function') fn();
  };

  return (
    <header className="glass" style={styles.container}>
      {/* Left Group: Essential Room Info & Language */}
      <div style={styles.leftGroup}>
        <div className="mac-traffic-lights desktop-only" style={{ marginRight: '4px' }}>
          <span
            className="mac-dot mac-dot-close"
            onClick={() => navigate('/')}
            style={{ cursor: 'pointer' }}
            title="Return to Dashboard"
          />
          <span
            className="mac-dot mac-dot-min"
            onClick={() => setMinimap(!preferences.minimap)}
            style={{ cursor: 'pointer' }}
            title="Toggle Minimap"
          />
          <span
            className="mac-dot mac-dot-max"
            onClick={!isViewer && !isRunning ? onRunClick : undefined}
            style={{ cursor: !isViewer && !isRunning ? 'pointer' : 'default' }}
            title="Run Code"
          />
        </div>

        <button
          type="button"
          onClick={() => navigate('/')}
          className="btn-ghost"
          style={styles.backBtn}
          title="Back to Dashboard"
          aria-label="Back to Dashboard"
        >
          <ArrowLeft size={16} />
        </button>

        <span className="toolbar-room-name" style={styles.roomName} title={room?.name}>
          {room?.name || 'Workspace'}
        </span>

        <span
          className="badge-glass toolbar-role-badge"
          style={{
            backgroundColor:
              role === 'owner'
                ? 'rgba(124, 147, 255, 0.15)'
                : role === 'editor'
                ? 'rgba(45, 212, 191, 0.15)'
                : 'rgba(100, 116, 139, 0.15)',
            color:
              role === 'owner'
                ? 'var(--primary)'
                : role === 'editor'
                ? 'var(--secondary)'
                : 'var(--text-muted)',
            borderColor:
              role === 'owner'
                ? 'rgba(124, 147, 255, 0.3)'
                : role === 'editor'
                ? 'rgba(45, 212, 191, 0.3)'
                : 'rgba(100, 116, 139, 0.3)',
            textTransform: 'uppercase',
            fontSize: '0.6875rem',
            fontWeight: '600',
            flexShrink: 0,
          }}
        >
          {role || 'editor'}
        </span>

        <div style={styles.controlItem}>
          <LanguageSelect
            value={language}
            onChange={handleLanguageChange}
            disabled={isViewer}
          />
        </div>
      </div>

      {/* Right Group: Primary Actions + Unified Dropdown for Secondary Tools */}
      <div style={styles.rightGroup}>
        <button
          type="button"
          onClick={isRunning ? onStopClick : onRunClick}
          disabled={isViewer && !isRunning}
          className="btn btn-primary"
          style={{
            ...styles.runBtn,
            background: isRunning
              ? 'linear-gradient(135deg, #EF4444 0%, #DC2626 100%)'
              : 'linear-gradient(135deg, #22C55E 0%, #14B8A6 100%)',
          }}
          title={
            isViewer
              ? 'Viewers have read-only permissions'
              : isRunning
              ? 'Stop running execution'
              : 'Execute code (Cmd/Ctrl + Enter)'
          }
        >
          {isRunning ? (
            <>
              <Square size={12} fill="currentColor" />
              <span>Stop</span>
            </>
          ) : (
            <>
              <Play size={13} fill="currentColor" />
              <span>Run</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onToggleAi}
          className="btn btn-secondary desktop-only"
          style={styles.actionBtn}
          title="Open AI Code Mentor"
        >
          <Brain size={14} style={{ color: 'var(--secondary)' }} />
          <span>AI Tutor</span>
        </button>

        <button
          type="button"
          onClick={onShareClick}
          className="btn btn-secondary"
          style={styles.actionBtn}
          title="Share room link"
        >
          <Share2 size={14} />
          <span className="desktop-only">Share</span>
        </button>

        <button
          type="button"
          onClick={onMembersClick}
          className="btn btn-secondary desktop-only"
          style={styles.actionBtn}
          title="Manage room participants"
        >
          <Users size={14} />
          <span>{members?.length || room?.members?.length || 1}</span>
        </button>

        {/* Unified Tools & Settings Dropdown (Desktop + Mobile) */}
        <div ref={moreMenuRef} style={{ position: 'relative' }}>
          <button
            type="button"
            onClick={() => setIsMoreOpen((v) => !v)}
            className={isMoreOpen ? 'btn btn-primary' : 'btn btn-secondary'}
            style={styles.moreBtn}
            title="More workspace tools & editor preferences"
            aria-label="More workspace tools and editor preferences"
            aria-expanded={isMoreOpen}
          >
            <span className="desktop-only">More</span>
            <ChevronDown
              size={14}
              style={{
                transform: isMoreOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                transition: 'transform 0.15s ease',
              }}
            />
          </button>

          {isMoreOpen && (
            <div className="glass-strong" style={styles.overflowMenu} role="menu">
              {/* Editor Appearance Section */}
              <div style={styles.menuSectionLabel}>Editor Theme</div>
              <div style={styles.pillGrid}>
                {EDITOR_THEMES.map((t) => {
                  const active = preferences.theme === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTheme(t.id)}
                      className={active ? 'btn btn-primary' : 'btn btn-secondary'}
                      style={styles.choicePill}
                    >
                      {active && <Check size={12} />}
                      <span>{t.label}</span>
                    </button>
                  );
                })}
              </div>

              <div style={styles.menuSectionLabel}>Font Size & Minimap</div>
              <div style={styles.inlinePrefsRow}>
                <div style={styles.fontGroup}>
                  {FONT_SIZES.map((sz) => {
                    const active = preferences.fontSize === sz;
                    return (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => setFontSize(sz)}
                        className={active ? 'btn btn-primary' : 'btn btn-secondary'}
                        style={styles.sizePill}
                      >
                        {sz}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => setMinimap(!preferences.minimap)}
                  className={preferences.minimap ? 'btn btn-primary' : 'btn btn-secondary'}
                  style={styles.minimapPill}
                  aria-pressed={preferences.minimap}
                >
                  <MapIcon size={13} />
                  <span>Map</span>
                </button>
              </div>

              <div style={styles.overflowDivider} />

              {/* Workspace Tools */}
              <button type="button" onClick={closeAndRun(onSaveSnippetClick)} className="btn btn-ghost" style={styles.overflowItem}>
                <BookmarkPlus size={15} />
                <span>Save Snippet</span>
                <kbd style={styles.menuKbd}>⌘S</kbd>
              </button>

              {!isViewer && (
                <button type="button" onClick={closeAndRun(onInsertSnippetClick)} className="btn btn-ghost" style={styles.overflowItem}>
                  <FileInput size={15} />
                  <span>Insert Snippet</span>
                </button>
              )}

              <button type="button" onClick={closeAndRun(onSnapshotsClick)} className="btn btn-ghost" style={styles.overflowItem}>
                <History size={15} />
                <span>Version Checkpoints</span>
              </button>

              <button type="button" onClick={closeAndRun(onChallengesClick)} className="btn btn-ghost" style={styles.overflowItem}>
                <Target size={15} style={{ color: 'var(--primary)' }} />
                <span>Practice Labs</span>
              </button>

              <button type="button" onClick={closeAndRun(onToggleVoice)} className="btn btn-ghost" style={styles.overflowItem}>
                <Volume2 size={15} />
                <span>{isVoiceActive ? 'Hide Audio Preview' : 'Audio Lounge Preview'}</span>
              </button>

              <button type="button" onClick={closeAndRun(onMembersClick)} className="btn btn-ghost mobile-only-inline" style={styles.overflowItem}>
                <Users size={15} />
                <span>Members ({members?.length || room?.members?.length || 1})</span>
              </button>

              {isOwner && (
                <button type="button" onClick={closeAndRun(onSettingsClick)} className="btn btn-ghost" style={styles.overflowItem}>
                  <Settings size={15} />
                  <span>Room Settings</span>
                </button>
              )}

              <button type="button" onClick={closeAndRun(onShortcutsClick)} className="btn btn-ghost" style={styles.overflowItem}>
                <Keyboard size={15} />
                <span>Keyboard Shortcuts</span>
                <kbd style={styles.menuKbd}>?</kbd>
              </button>
            </div>
          )}
        </div>

        <ThemeToggle style={{ height: '34px' }} />
      </div>
    </header>
  );
}

const styles = {
  container: {
    height: '56px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '0 14px',
    borderRadius: '0',
    borderTop: 'none',
    borderLeft: 'none',
    borderRight: 'none',
    borderBottom: '1px solid var(--glass-border)',
    gap: '12px',
    flexShrink: 0,
    zIndex: 20,
  },
  leftGroup: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    minWidth: 0,
    flex: 1,
  },
  backBtn: {
    padding: '6px',
    borderRadius: 'var(--radius-sm)',
    color: 'var(--text-secondary)',
    display: 'flex',
    alignItems: 'center',
    flexShrink: 0,
  },
  roomName: {
    fontSize: '0.9375rem',
    fontWeight: '700',
    color: 'var(--text-primary)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    maxWidth: '260px',
  },
  controlItem: {
    display: 'flex',
    alignItems: 'center',
    flexShrink: 0,
  },
  rightGroup: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexShrink: 0,
  },
  actionBtn: {
    padding: '6px 11px',
    fontSize: '0.8125rem',
    height: '34px',
    gap: '6px',
    whiteSpace: 'nowrap',
  },
  moreBtn: {
    padding: '6px 11px',
    fontSize: '0.8125rem',
    height: '34px',
    gap: '5px',
    whiteSpace: 'nowrap',
  },
  runBtn: {
    padding: '6px 14px',
    fontSize: '0.8125rem',
    height: '34px',
    gap: '6px',
    color: '#FFFFFF',
    fontWeight: '600',
    whiteSpace: 'nowrap',
  },
  overflowMenu: {
    position: 'absolute',
    top: '44px',
    right: 0,
    width: '276px',
    maxHeight: 'calc(100dvh - 80px)',
    overflowY: 'auto',
    padding: '10px',
    borderRadius: 'var(--radius-lg)',
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    zIndex: 1100,
    boxShadow: 'var(--glass-shadow-lg)',
  },
  menuSectionLabel: {
    fontSize: '0.6875rem',
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
    color: 'var(--text-muted)',
    padding: '4px 6px 2px',
  },
  pillGrid: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: '6px',
    padding: '2px 4px 6px',
  },
  choicePill: {
    padding: '6px 8px',
    fontSize: '0.75rem',
    minHeight: '32px',
    gap: '4px',
    justifyContent: 'center',
  },
  inlinePrefsRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '6px',
    padding: '2px 4px 6px',
  },
  fontGroup: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
  },
  sizePill: {
    padding: '4px 8px',
    fontSize: '0.75rem',
    minHeight: '30px',
    minWidth: '34px',
  },
  minimapPill: {
    padding: '4px 9px',
    fontSize: '0.75rem',
    minHeight: '30px',
    gap: '4px',
  },
  overflowItem: {
    justifyContent: 'flex-start',
    padding: '8px 10px',
    fontSize: '0.8125rem',
    width: '100%',
    minHeight: '38px',
    gap: '8px',
  },
  menuKbd: {
    marginLeft: 'auto',
    fontSize: '0.6875rem',
    color: 'var(--text-muted)',
    fontFamily: 'var(--font-mono)',
  },
  overflowDivider: {
    height: '1px',
    backgroundColor: 'var(--glass-border-subtle)',
    margin: '4px 0',
  },
};
