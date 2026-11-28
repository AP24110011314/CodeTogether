import { useEffect, useState, useRef } from 'react';
import { useParams, useSearchParams, useNavigate } from 'react-router-dom';
import { useRoomStore } from '../store/roomStore.js';
import { useAuthStore } from '../store/authStore.js';
import { Toolbar } from '../components/editor/Toolbar.jsx';
import { CodeEditor } from '../components/editor/CodeEditor.jsx';
import { StatusBar } from '../components/editor/StatusBar.jsx';
import { UserList } from '../components/presence/UserList.jsx';
import { ChatPanel } from '../components/chat/ChatPanel.jsx';
import { AiMentorPanel } from '../components/room/AiMentorPanel.jsx';
import { VoiceLoungeBar } from '../components/room/VoiceLoungeBar.jsx';
import { ChallengesModal } from '../components/room/ChallengesModal.jsx';
import { ShareModal } from '../components/room/ShareModal.jsx';
import { MembersModal } from '../components/room/MembersModal.jsx';
import { RoomSettingsModal } from '../components/room/RoomSettingsModal.jsx';
import { SnapshotsModal } from '../components/room/SnapshotsModal.jsx';
import { SaveSnippetModal } from '../components/snippet/SaveSnippetModal.jsx';
import { InsertSnippetModal } from '../components/snippet/InsertSnippetModal.jsx';
import { OutputPanel } from '../components/editor/OutputPanel.jsx';
import { ShortcutsModal } from '../components/common/ShortcutsModal.jsx';
import { MobileBottomNav } from '../components/room/MobileBottomNav.jsx';
import { toast } from '../store/toastStore.js';
import { getLanguagesApi, getRoomRunsApi } from '../api/runs.js';
import { initSocket, disconnectSocket, getSocket } from '../lib/socket.js';
import {
  MessageSquare,
  Users,
  Brain,
  X,
  RefreshCw,
  Lock,
  ArrowLeft,
  Loader2,
} from 'lucide-react';

export default function Room() {
  const { slug } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const user = useAuthStore((state) => state.user);
  const accessToken = useAuthStore((state) => state.accessToken);

  const {
    room,
    role,
    members,
    isLoading,
    error,
    loadRoom,
    setRoom,
    setMembers,
    setMessages,
    addMessage,
    updateMessageReactions,
    unreadMessagesCount,
    incrementUnread,
    clearUnread,
    language,
    stdin,
    activeRun,
    setActiveRun,
    setLatestRunResult,
    addRun,
    resetLiveTerminal,
    appendLiveOutput,
    setRuns,
    setAvailableLanguages,
    setRunError,
    setLanguage,
    connectionStatus,
    setConnectionStatus,
  } = useRoomStore();

  const [isShareOpen, setIsShareOpen] = useState(false);
  const [isMembersOpen, setIsMembersOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isSnapshotsOpen, setIsSnapshotsOpen] = useState(false);
  const [isSaveSnippetOpen, setIsSaveSnippetOpen] = useState(false);
  const [isInsertSnippetOpen, setIsInsertSnippetOpen] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [isChallengesOpen, setIsChallengesOpen] = useState(false);
  const [isVoiceActive, setIsVoiceActive] = useState(false);
  const [isSideOpen, setIsSideOpen] = useState(typeof window !== 'undefined' ? window.innerWidth >= 900 : true);
  const [snippetSourceCode, setSnippetSourceCode] = useState('');
  const [sideTab, setSideTab] = useState('chat'); // 'chat' | 'users' | 'ai'
  const [bottomTab, setBottomTab] = useState('output'); // 'output' | 'stdin' | 'history'
  const [isBottomOpen, setIsBottomOpen] = useState(false);
  const [mobileView, setMobileView] = useState('code'); // 'code' | 'console' | 'chat' | 'ai' | 'users'
  const [isMobile, setIsMobile] = useState(typeof window !== 'undefined' ? window.innerWidth < 900 : false);

  useEffect(() => {
    if (room?.name) {
      document.title = `${room.name} — CodeTogether`;
    } else {
      document.title = 'Workspace — CodeTogether';
    }
  }, [room?.name]);

  const editorRef = useRef(null);
  const sideTabRef = useRef(sideTab);
  useEffect(() => {
    sideTabRef.current = sideTab;
  }, [sideTab]);

  const handleOpenSaveSnippet = () => {
    let codeToSave = '';
    if (editorRef.current) {
      const model = editorRef.current.getModel();
      const selection = editorRef.current.getSelection();
      if (selection && !selection.isEmpty()) {
        codeToSave = model.getValueInRange(selection);
      } else if (model) {
        codeToSave = model.getValue();
      }
    }
    setSnippetSourceCode(codeToSave);
    setIsSaveSnippetOpen(true);
  };

  const handleInsertSnippet = (code) => {
    if (!editorRef.current) return;
    const selection = editorRef.current.getSelection();
    if (selection) {
      editorRef.current.executeEdits('snippet-insert', [
        {
          range: selection,
          text: code,
          forceMoveMarkers: true,
        },
      ]);
    }
  };

  const handleLoadChallenge = (challenge) => {
    if (!editorRef.current) return;
    const model = editorRef.current.getModel();
    if (model) {
      const fullRange = model.getFullModelRange();
      editorRef.current.executeEdits('challenge-load', [
        {
          range: fullRange,
          text: challenge.starterCode,
          forceMoveMarkers: true,
        },
      ]);
      if (challenge.language && challenge.language !== language) {
        setLanguage(challenge.language);
        const socket = getSocket();
        if (socket && socket.connected && room?.id) {
          socket.emit('room:language', { roomId: room.id, language: challenge.language });
        }
      }
      toast.success(`Loaded challenge: ${challenge.title}`);
    }
  };

  const handleRunCode = () => {
    if (role === 'viewer') return;
    const socket = getSocket();
    if (!socket || !socket.connected || !room?.id) return;

    setRunError(null);
    resetLiveTerminal();
    setActiveRun({
      status: 'queued',
      by: { id: user?.id, name: user?.name },
      language,
      mode: 'pty',
    });
    setBottomTab('output');
    setIsBottomOpen(true);

    if (window.innerWidth < 900) {
      setMobileView('console');
    }

    socket.emit(
      'run:start',
      {
        roomId: room.id,
        language,
        stdin: stdin || '',
      },
      (ack) => {
        if (!ack?.ok) {
          setActiveRun(null);
          const errMsg =
            typeof ack?.error === 'string'
              ? ack.error
              : ack?.error?.message || 'Failed to start execution';
          setRunError(errMsg);
        }
      }
    );
  };

  const handleStopCode = () => {
    const socket = getSocket();
    if (!socket || !socket.connected || !room?.id) return;

    if (activeRun?.runId) {
      socket.emit('run:stop', { runId: activeRun.runId }, (ack) => {
        if (ack?.ok) {
          toast.info('Stopping execution...');
        }
      });
    } else {
      socket.emit('run:cancel', { roomId: room.id }, (ack) => {
        if (ack?.ok) {
          toast.info('Stopping execution...');
        }
      });
    }
  };

  // Keyboard shortcuts listener
  useEffect(() => {
    const handleKeyDown = (e) => {
      const isCmdOrCtrl = e.metaKey || e.ctrlKey;

      if (isCmdOrCtrl && e.key === 'Enter') {
        e.preventDefault();
        handleRunCode();
        return;
      }

      if (isCmdOrCtrl && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        handleOpenSaveSnippet();
        return;
      }

      if (isCmdOrCtrl && (e.key === 'b' || e.key === 'B')) {
        e.preventDefault();
        setIsSideOpen((prev) => !prev);
        return;
      }

      if (isCmdOrCtrl && (e.key === 'j' || e.key === 'J')) {
        e.preventDefault();
        setIsBottomOpen((prev) => !prev);
        return;
      }

      if (e.key === '?' && !e.target.matches('input, textarea, [contenteditable="true"]')) {
        e.preventDefault();
        setIsShortcutsOpen((prev) => !prev);
        return;
      }

      if (e.key === 'Escape') {
        setIsShareOpen(false);
        setIsMembersOpen(false);
        setIsSaveSnippetOpen(false);
        setIsInsertSnippetOpen(false);
        setIsShortcutsOpen(false);
        setIsChallengesOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [role, room?.id, stdin, user]);

  // Responsive auto-collapse under 900px & mobile detection
  useEffect(() => {
    const handleResize = () => {
      const mobile = window.innerWidth < 900;
      setIsMobile(mobile);
      if (mobile) {
        setIsSideOpen(false);
      } else {
        setIsSideOpen(true);
      }
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Load language runtimes at mount
  useEffect(() => {
    getLanguagesApi()
      .then((data) => {
        if (data.languages) {
          setAvailableLanguages(data.languages);
        }
      })
      .catch((err) => console.warn('Could not probe sandbox languages:', err));
  }, [setAvailableLanguages]);

  // Load execution history on room change
  useEffect(() => {
    if (!room?.id) return;
    getRoomRunsApi(room.id, 20)
      .then((data) => {
        if (data.runs) {
          setRuns(data.runs);
        }
      })
      .catch((err) => console.warn('Could not load runs history:', err));
  }, [room?.id, setRuns]);

  // Initial room REST fetch
  useEffect(() => {
    const invite = searchParams.get('invite');
    const view = searchParams.get('view');
    const query = {};
    if (invite) query.invite = invite;
    if (view) query.view = view;

    loadRoom(slug, query).catch(() => {});
  }, [slug, searchParams, loadRoom]);

  // Socket.IO Room Session Connection
  useEffect(() => {
    if (!accessToken || !room?.id) return;

    setConnectionStatus('connecting');
    const socket = initSocket(accessToken);

    socket.on('connect', () => {
      setConnectionStatus('connected');
      const invite = searchParams.get('invite');
      const view = searchParams.get('view');

      socket.emit(
        'room:join',
        {
          slug,
          inviteToken: invite,
          viewToken: view,
        },
        (ack) => {
          if (ack?.ok) {
            setRoom(ack.room, ack.role);
            if (ack.members) setMembers(ack.members);
            if (ack.messages) setMessages(ack.messages);
          }
        }
      );
    });

    socket.on('disconnect', () => {
      setConnectionStatus('disconnected');
    });

    socket.on('chat:message', (msg) => {
      addMessage(msg);
      if (sideTabRef.current !== 'chat') {
        incrementUnread();
      }
      if (msg.type === 'system' && msg.text && (msg.text.includes('joined') || msg.text.includes('restored snapshot'))) {
        toast.info(msg.text);
      }
    });

    socket.on('chat:reaction', ({ messageId, reactions }) => {
      updateMessageReactions(messageId, reactions);
    });

    socket.on('room:members', (updatedMembers) => {
      setMembers(updatedMembers);
    });

    socket.on('room:language', ({ language }) => {
      setLanguage(language);
    });

    socket.on('room:role-changed', ({ userId, role: newRole }) => {
      const currentRoom = useRoomStore.getState().room;
      const currentRole = useRoomStore.getState().role;
      if (currentRoom) {
        const updatedMembers = (currentRoom.members || []).map((m) => {
          const mId = m.userId?._id || m.userId?.id || m.userId;
          return mId?.toString() === userId?.toString() ? { ...m, role: newRole } : m;
        });
        const nextRole = userId === user?.id ? newRole : currentRole;
        setRoom({ ...currentRoom, members: updatedMembers }, nextRole);
        if (userId === user?.id) {
          toast.info(`Your role is now ${newRole}`);
        }
      }
    });

    socket.on('room:updated', ({ room: updated }) => {
      const currentRoom = useRoomStore.getState().room;
      const currentRole = useRoomStore.getState().role;
      if (currentRoom && updated) {
        setRoom({ ...currentRoom, ...updated }, currentRole);
        if (updated.language) setLanguage(updated.language);
      }
    });

    socket.on('room:kicked', () => {
      toast.error('You have been removed from this room');
      navigate('/');
    });

    socket.on('room:deleted', () => {
      toast.error('This room has been deleted by the owner');
      navigate('/');
    });

    socket.on('room:error', (err) => {
      console.warn('Room socket error:', err);
      if (err?.message) {
        toast.error(err.message);
      }
    });

    socket.on('run:queued', (payload) => {
      resetLiveTerminal();
      setActiveRun({
        runId: payload.runId,
        status: 'queued',
        position: payload.position,
        by: payload.by,
        mode: 'pty',
      });
      setRunError(null);
      setBottomTab('output');
      setIsBottomOpen(true);
    });

    socket.on('run:started', (payload) => {
      const current = useRoomStore.getState().activeRun;
      if (!current || current.runId !== payload.runId) {
        resetLiveTerminal();
      }
      setActiveRun({
        runId: payload.runId,
        status: 'running',
        by: payload.by,
        language: payload.language,
        mode: payload.mode || current?.mode || 'pty',
      });
      setRunError(null);
    });

    socket.on('run:output', (payload) => {
      if (!payload?.data) return;
      appendLiveOutput(payload.runId, payload.stream || 'stdout', payload.data);
    });

    socket.on('run:rejected', (payload) => {
      const msg = payload?.message || payload?.reason || 'Execution rejected';
      setActiveRun(null);
      setRunError(msg);
      setBottomTab('output');
      setIsBottomOpen(true);
      toast.error(msg);
    });

    socket.on('run:result', (payload) => {
      const raw = payload?.run || payload;
      if (!raw) return;
      const result = {
        ...raw,
        id: raw.id || raw.runId,
        createdAt: raw.createdAt || new Date().toISOString(),
      };
      setActiveRun(null);
      setLatestRunResult(result);
      addRun(result);
      setBottomTab('output');
      setIsBottomOpen(true);
      if (result.status === 'success') {
        toast.success(`Run finished in ${result.durationMs || 0}ms`);
      } else if (result.status === 'timeout') {
        toast.warning('Execution timed out');
      } else if (result.status === 'input_timeout') {
        toast.warning('Program timed out waiting for input');
      } else if (result.status === 'stopped') {
        toast.info('Execution stopped');
      } else if (result.status === 'memory') {
        toast.error('Execution exceeded memory limit');
      }
      if (window.innerWidth < 900) {
        setMobileView('console');
      }
    });

    return () => {
      socket.emit('room:leave', { roomId: room.id });
      disconnectSocket();
    };
  }, [
    accessToken,
    room?.id,
    slug,
    searchParams,
    navigate,
    setRoom,
    setMembers,
    setMessages,
    addMessage,
    incrementUnread,
    setLanguage,
    setActiveRun,
    setLatestRunResult,
    addRun,
    resetLiveTerminal,
    appendLiveOutput,
    setRunError,
    setConnectionStatus,
  ]);

  const handleReconnect = () => {
    if (!accessToken || !room?.id) return;
    setConnectionStatus('connecting');
    const socket = initSocket(accessToken);
    socket.connect();
  };

  if (isLoading) {
    return (
      <div style={styles.centerContainer}>
        <div className="glass-strong" style={styles.loadingBox}>
          <div className="mac-traffic-lights" style={{ marginBottom: '14px' }}>
            <span className="mac-dot mac-dot-close" />
            <span className="mac-dot mac-dot-min" />
            <span className="mac-dot mac-dot-max" />
          </div>
          <Loader2 size={28} className="spinner" style={{ animation: 'spin 1s linear infinite', color: 'var(--primary)', marginBottom: '8px' }} />
          <span style={styles.loadingText}>Initializing Workspace Canvas...</span>
        </div>
      </div>
    );
  }

  if (error) {
    const isForbidden = error.code === 'FORBIDDEN' || error.response?.status === 403;
    return (
      <div style={styles.centerContainer}>
        <div className="glass-strong" style={styles.errorCard}>
          <div style={styles.errorIconBox}>
            <Lock size={32} style={{ color: 'var(--accent)' }} />
          </div>
          <h2 style={styles.errorTitle}>
            {isForbidden ? 'Private Workspace' : 'Unable to Load Room'}
          </h2>
          <p style={styles.errorSubtitle}>
            {typeof error === 'object' && error.message
              ? error.message
              : 'This room requires an invite link or read-only token to join.'}
          </p>
          <button onClick={() => navigate('/')} className="btn btn-primary" style={{ gap: '6px' }}>
            <ArrowLeft size={16} />
            <span>Return to Dashboard</span>
          </button>
        </div>
      </div>
    );
  }

  if (!room) return null;

  const onlineCount = members.filter((m) => m.online).length;
  const isRunning = Boolean(activeRun && (activeRun.status === 'running' || activeRun.status === 'queued'));

  return (
    <div style={styles.container} className="room-workspace-wrapper">
      {/* Reconnect Banner */}
      {connectionStatus !== 'connected' && (
        <div style={styles.reconnectBanner}>
          <div style={styles.reconnectInfo}>
            <span
              style={{
                ...styles.reconnectDot,
                backgroundColor: connectionStatus === 'connecting' ? 'var(--warning)' : 'var(--danger)',
              }}
            />
            <span>
              {connectionStatus === 'connecting'
                ? 'Connecting to real-time room session...'
                : 'Disconnected from server. Real-time updates paused.'}
            </span>
          </div>
          {connectionStatus === 'disconnected' && (
            <button onClick={handleReconnect} className="btn btn-secondary" style={{ padding: '2px 8px', fontSize: '0.75rem', height: '24px' }}>
              <RefreshCw size={12} />
              <span>Reconnect Now</span>
            </button>
          )}
        </div>
      )}

      {/* Classroom Voice Lounge Bar */}
      {isVoiceActive && (
        <VoiceLoungeBar
          members={members}
          currentUser={user}
          onClose={() => setIsVoiceActive(false)}
        />
      )}

      {/* Translucent Toolbar */}
      <Toolbar
        onShareClick={() => setIsShareOpen(true)}
        onMembersClick={() => setIsMembersOpen(true)}
        onSettingsClick={() => setIsSettingsOpen(true)}
        onSnapshotsClick={() => setIsSnapshotsOpen(true)}
        onSaveSnippetClick={handleOpenSaveSnippet}
        onInsertSnippetClick={() => setIsInsertSnippetOpen(true)}
        onRunClick={handleRunCode}
        onStopClick={handleStopCode}
        onShortcutsClick={() => setIsShortcutsOpen(true)}
        onChallengesClick={() => setIsChallengesOpen(true)}
        onToggleAi={() => {
          setSideTab('ai');
          setIsSideOpen(true);
          if (isMobile) {
            setMobileView('ai');
          }
        }}
        onToggleVoice={() => setIsVoiceActive(!isVoiceActive)}
        isVoiceActive={isVoiceActive}
      />

      {/* Main Workspace Frame */}
      <div style={styles.workspace}>
        {/* Main Editor & Output Panel Area */}
        {(!isMobile || mobileView === 'code' || mobileView === 'console') && (
          <div style={styles.editorArea}>
            {(!isMobile || mobileView === 'code') && (
              <div className="glass" style={styles.editorBox}>
                <div style={styles.editorContainer}>
                  <CodeEditor onEditorMount={(ed) => { editorRef.current = ed; }} />
                </div>

                {/* Status Bar */}
                <StatusBar
                  language={language}
                  getEditorInstance={() => editorRef.current}
                />
              </div>
            )}

            {/* Bottom Execution Console */}
            {(!isMobile || mobileView === 'console') && (
              <OutputPanel
                isBottomOpen={isBottomOpen || (isMobile && mobileView === 'console')}
                setIsBottomOpen={(open) => {
                  setIsBottomOpen(open);
                  if (!open && mobileView === 'console') {
                    setMobileView('code');
                  }
                }}
                bottomTab={bottomTab}
                setBottomTab={setBottomTab}
                isMobileFullHeight={isMobile && mobileView === 'console'}
                onStopClick={handleStopCode}
                getEditorCode={() => editorRef.current?.getValue() || ''}
              />
            )}
          </div>
        )}

        {/* Right Side Panel: Chat / Participants / AI Mentor */}
        {((!isMobile && isSideOpen) || (isMobile && (mobileView === 'chat' || mobileView === 'ai' || mobileView === 'users'))) && (
          <aside
            className={`glass ${isMobile ? 'room-side-panel-mobile' : ''}`}
            style={{
              ...styles.sidePanel,
              ...(isMobile ? styles.mobileSidePanel : {}),
            }}
          >
            <div style={styles.sideHeader}>
              <div style={styles.sideHeaderTabs}>
                <button
                  onClick={() => {
                    setSideTab('chat');
                    clearUnread();
                  }}
                  style={{
                    ...styles.sideTab,
                    ...(sideTab === 'chat' ? styles.activeSideTab : {}),
                  }}
                >
                  <MessageSquare size={13} />
                  <span>Chat</span>
                  {unreadMessagesCount > 0 && sideTab !== 'chat' && (
                    <span className="badge-glass badge-primary" style={{ fontSize: '0.625rem', padding: '1px 5px' }}>
                      {unreadMessagesCount}
                    </span>
                  )}
                </button>

                <button
                  onClick={() => setSideTab('ai')}
                  style={{
                    ...styles.sideTab,
                    ...(sideTab === 'ai' ? styles.activeSideTab : {}),
                  }}
                >
                  <Brain size={13} style={{ color: 'var(--secondary)' }} />
                  <span>AI Tutor</span>
                </button>

                <button
                  onClick={() => setSideTab('users')}
                  style={{
                    ...styles.sideTab,
                    ...(sideTab === 'users' ? styles.activeSideTab : {}),
                  }}
                >
                  <Users size={13} />
                  <span>Peers ({onlineCount})</span>
                </button>
              </div>

              <button
                onClick={() => {
                  setIsSideOpen(false);
                  if (window.innerWidth < 900) {
                    setMobileView('code');
                  }
                }}
                className="btn-ghost"
                style={styles.sideCollapseBtn}
                title="Close side panel"
                aria-label="Close side panel"
              >
                <X size={15} />
              </button>
            </div>

            <div style={styles.sideContent}>
              {sideTab === 'chat' ? (
                <ChatPanel />
              ) : sideTab === 'ai' ? (
                <AiMentorPanel getEditorCode={() => editorRef.current?.getValue() || ''} />
              ) : (
                <UserList />
              )}
            </div>
          </aside>
        )}

        {/* Floating Toggle Button when side panel is collapsed on desktop */}
        {!isSideOpen && !isMobile && (
          <button
            onClick={() => setIsSideOpen(true)}
            className="btn btn-primary"
            style={styles.openSideBtn}
            title="Open Chat & Participants (Cmd/Ctrl+B)"
            aria-label="Open sidebar"
          >
            <MessageSquare size={15} />
            <span>Chat ({onlineCount})</span>
            {unreadMessagesCount > 0 && (
              <span className="badge-glass badge-accent" style={{ fontSize: '0.625rem', padding: '1px 5px' }}>
                {unreadMessagesCount}
              </span>
            )}
          </button>
        )}
      </div>

      {/* Mobile Bottom Navigation Bar (< 900px) */}
      <MobileBottomNav
        activeView={mobileView}
        setActiveView={(view) => {
          setMobileView(view);
          if (view === 'console') {
            setIsBottomOpen(true);
            setIsSideOpen(false);
          } else if (view === 'chat') {
            setSideTab('chat');
            setIsSideOpen(true);
            clearUnread();
          } else if (view === 'users') {
            setSideTab('users');
            setIsSideOpen(true);
          } else if (view === 'ai') {
            setSideTab('ai');
            setIsSideOpen(true);
          } else if (view === 'code') {
            setIsSideOpen(false);
            setIsBottomOpen(false);
          }
        }}
        unreadCount={unreadMessagesCount}
        onlineCount={onlineCount}
        onRunClick={handleRunCode}
        onStopClick={handleStopCode}
        isRunning={isRunning}
        isViewer={role === 'viewer'}
      />

      {/* Modals */}
      <ChallengesModal
        isOpen={isChallengesOpen}
        onClose={() => setIsChallengesOpen(false)}
        onLoadChallenge={handleLoadChallenge}
      />
      <ShareModal isOpen={isShareOpen} onClose={() => setIsShareOpen(false)} />
      <MembersModal isOpen={isMembersOpen} onClose={() => setIsMembersOpen(false)} />
      <RoomSettingsModal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} />
      <SnapshotsModal isOpen={isSnapshotsOpen} onClose={() => setIsSnapshotsOpen(false)} />
      <SaveSnippetModal
        isOpen={isSaveSnippetOpen}
        onClose={() => setIsSaveSnippetOpen(false)}
        defaultCode={snippetSourceCode}
        defaultLanguage={language}
      />
      <InsertSnippetModal
        isOpen={isInsertSnippetOpen}
        onClose={() => setIsInsertSnippetOpen(false)}
        onInsert={handleInsertSnippet}
      />
      <ShortcutsModal
        isOpen={isShortcutsOpen}
        onClose={() => setIsShortcutsOpen(false)}
      />
    </div>
  );
}

const styles = {
  container: {
    height: '100dvh',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    position: 'relative',
    padding: '8px',
    gap: '8px',
  },
  centerContainer: {
    minHeight: '100dvh',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '24px',
  },
  loadingBox: {
    padding: '32px 48px',
    borderRadius: 'var(--radius-xl)',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingText: {
    fontSize: '0.875rem',
    color: 'var(--text-secondary)',
    fontWeight: '500',
  },
  errorCard: {
    padding: '40px',
    borderRadius: 'var(--radius-xl)',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    textAlign: 'center',
    maxWidth: '440px',
    width: '100%',
  },
  errorIconBox: {
    width: '64px',
    height: '64px',
    borderRadius: '50%',
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: '16px',
  },
  errorTitle: {
    fontSize: '1.25rem',
    fontWeight: '700',
    color: 'var(--text-primary)',
    marginBottom: '8px',
  },
  errorSubtitle: {
    fontSize: '0.875rem',
    color: 'var(--text-secondary)',
    marginBottom: '24px',
    lineHeight: '1.5',
  },
  reconnectBanner: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    color: 'var(--danger)',
    padding: '6px 16px',
    fontSize: '0.75rem',
    borderBottom: '1px solid rgba(239, 68, 68, 0.25)',
    zIndex: 30,
  },
  reconnectInfo: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    fontWeight: '500',
  },
  reconnectDot: {
    width: '8px',
    height: '8px',
    borderRadius: '50%',
  },
  workspace: {
    flex: 1,
    display: 'flex',
    gap: '8px',
    overflow: 'hidden',
    position: 'relative',
  },
  editorArea: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    overflow: 'hidden',
    minWidth: 0,
  },
  editorBox: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    borderRadius: 'var(--radius-md)',
    border: '1px solid var(--glass-border)',
    boxShadow: 'var(--glass-shadow)',
  },
  editorContainer: {
    flex: 1,
    overflow: 'hidden',
    backgroundColor: 'var(--editor-bg)',
  },
  sidePanel: {
    width: '340px',
    display: 'flex',
    flexDirection: 'column',
    borderRadius: 'var(--radius-md)',
    border: '1px solid var(--glass-border)',
    boxShadow: 'var(--glass-shadow)',
    overflow: 'hidden',
    flexShrink: 0,
    zIndex: 10,
  },
  mobileSidePanel: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 'calc(56px + env(safe-area-inset-bottom, 0px))',
    width: '100%',
    zIndex: 900,
    borderRadius: 'var(--radius-md)',
    backgroundColor: 'var(--bg-base)',
  },
  sideHeader: {
    height: '44px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '0 10px 0 12px',
    borderBottom: '1px solid var(--glass-border)',
    backgroundColor: 'var(--glass-bg-subtle)',
    flexShrink: 0,
  },
  sideHeaderTabs: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
  },
  sideTab: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    padding: '5px 9px',
    background: 'transparent',
    border: '1px solid transparent',
    color: 'var(--text-secondary)',
    fontSize: '0.75rem',
    fontWeight: '500',
    cursor: 'pointer',
    borderRadius: 'var(--radius-sm)',
    transition: 'all var(--transition-fast)',
  },
  activeSideTab: {
    background: 'var(--glass-bg-strong)',
    border: '1px solid var(--glass-border)',
    color: 'var(--primary)',
    fontWeight: '600',
    boxShadow: '0 2px 6px rgba(0, 0, 0, 0.08)',
  },
  sideCollapseBtn: {
    padding: '4px',
    borderRadius: 'var(--radius-sm)',
    color: 'var(--text-muted)',
  },
  sideContent: {
    flex: 1,
    overflow: 'hidden',
    display: 'flex',
    flexDirection: 'column',
  },
  openSideBtn: {
    position: 'fixed',
    right: '20px',
    bottom: '60px',
    padding: '8px 14px',
    borderRadius: 'var(--radius-full)',
    fontSize: '0.8125rem',
    boxShadow: '0 8px 24px rgba(var(--primary-rgb), 0.45)',
    zIndex: 50,
    gap: '8px',
  },
};
