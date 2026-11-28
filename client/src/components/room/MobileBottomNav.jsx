import { Code, Terminal, MessageSquare, Brain, Users, Play, Loader2 } from 'lucide-react';

export function MobileBottomNav({
  activeView,
  setActiveView,
  unreadCount = 0,
  onlineCount = 1,
  onRunClick,
  onStopClick,
  isRunning,
  isViewer,
}) {
  return (
    <nav className="glass-strong mobile-bottom-bar" style={styles.navBar} aria-label="Workspace mobile navigation">
      <button
        type="button"
        onClick={() => setActiveView('code')}
        style={{
          ...styles.navBtn,
          color: activeView === 'code' ? 'var(--primary)' : 'var(--text-secondary)',
        }}
        aria-label="Code editor"
      >
        <Code size={18} />
        <span style={styles.navLabel}>Code</span>
      </button>

      <button
        type="button"
        onClick={() => setActiveView('console')}
        style={{
          ...styles.navBtn,
          color: activeView === 'console' ? 'var(--primary)' : 'var(--text-secondary)',
        }}
        aria-label="Console output"
      >
        <Terminal size={18} />
        <span style={styles.navLabel}>Output</span>
      </button>

      <button
        type="button"
        onClick={isRunning ? onStopClick : onRunClick}
        disabled={isViewer && !isRunning}
        className="btn-primary"
        style={{
          ...styles.centerRunBtn,
          background: isRunning
            ? 'linear-gradient(135deg, #EF4444 0%, #DC2626 100%)'
            : 'linear-gradient(135deg, #22C55E 0%, #14B8A6 100%)',
        }}
        title={isRunning ? 'Stop Execution' : 'Execute Code'}
        aria-label={isRunning ? 'Stop code execution' : 'Run code'}
      >
        {isRunning ? <Loader2 size={18} className="spinner" style={{ animation: 'spin 1s linear infinite' }} /> : <Play size={17} fill="currentColor" />}
      </button>

      <button
        type="button"
        onClick={() => setActiveView('chat')}
        style={{
          ...styles.navBtn,
          color: activeView === 'chat' ? 'var(--primary)' : 'var(--text-secondary)',
        }}
        aria-label="Room chat"
      >
        <div style={styles.iconWrapper}>
          <MessageSquare size={18} />
          {unreadCount > 0 && activeView !== 'chat' && (
            <span style={styles.badge}>{unreadCount}</span>
          )}
        </div>
        <span style={styles.navLabel}>Chat</span>
      </button>

      <button
        type="button"
        onClick={() => setActiveView('users')}
        style={{
          ...styles.navBtn,
          color: activeView === 'users' ? 'var(--primary)' : 'var(--text-secondary)',
        }}
        aria-label="Participants"
      >
        <div style={styles.iconWrapper}>
          <Users size={18} />
          <span style={styles.countBadge}>{onlineCount}</span>
        </div>
        <span style={styles.navLabel}>Peers</span>
      </button>

      <button
        type="button"
        onClick={() => setActiveView('ai')}
        style={{
          ...styles.navBtn,
          color: activeView === 'ai' ? 'var(--primary)' : 'var(--text-secondary)',
        }}
        aria-label="AI Tutor"
      >
        <Brain size={18} />
        <span style={styles.navLabel}>AI</span>
      </button>
    </nav>
  );
}

const styles = {
  navBar: {
    height: 'calc(60px + env(safe-area-inset-bottom, 0px))',
    paddingBottom: 'env(safe-area-inset-bottom, 0px)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-around',
    position: 'fixed',
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: 1000,
    borderRadius: 0,
    borderBottom: 'none',
    borderLeft: 'none',
    borderRight: 'none',
    borderTop: '1px solid var(--glass-border)',
    paddingLeft: '4px',
    paddingRight: '4px',
  },
  navBtn: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '2px',
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    padding: '4px',
    minWidth: '44px',
    minHeight: '44px',
  },
  iconWrapper: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
  },
  badge: {
    position: 'absolute',
    top: '-5px',
    right: '-8px',
    backgroundColor: 'var(--accent)',
    color: '#FFFFFF',
    fontSize: '0.625rem',
    fontWeight: '700',
    borderRadius: '8px',
    padding: '1px 4px',
    minWidth: '14px',
    textAlign: 'center',
  },
  countBadge: {
    position: 'absolute',
    top: '-5px',
    right: '-9px',
    backgroundColor: 'var(--primary)',
    color: '#FFFFFF',
    fontSize: '0.6rem',
    fontWeight: '700',
    borderRadius: '8px',
    padding: '0 4px',
    minWidth: '14px',
    textAlign: 'center',
  },
  navLabel: {
    fontSize: '0.625rem',
    fontWeight: '600',
  },
  centerRunBtn: {
    width: '44px',
    height: '44px',
    borderRadius: '50%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 0,
    border: 'none',
    color: '#FFFFFF',
    cursor: 'pointer',
    boxShadow: '0 4px 12px rgba(var(--primary-rgb), 0.4)',
    marginTop: '-12px',
    flexShrink: 0,
  },
};

