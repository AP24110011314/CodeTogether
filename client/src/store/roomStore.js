import { create } from 'zustand';
import {
  getRoomBySlugApi,
  createRoomApi,
  deleteRoomApi,
  updateRoomApi,
} from '../api/rooms.js';

const getInitialPreference = (key, fallback) => {
  try {
    const val = localStorage.getItem(`codetogether:${key}`);
    return val !== null ? JSON.parse(val) : fallback;
  } catch {
    return fallback;
  }
};

const setStoredPreference = (key, val) => {
  try {
    localStorage.setItem(`codetogether:${key}`, JSON.stringify(val));
  } catch (e) {
    console.error('Failed to store preference', e);
  }
};

export const useRoomStore = create((set, get) => ({
  room: null,
  role: null,
  language: 'javascript',
  editorCode: '// Welcome to CodeTogether!\n// Start coding collaboratively here.\n\nfunction hello() {\n  console.log("Hello, world!");\n}\n\nhello();\n',
  isLoading: false,
  error: null,
  members: [],
  awarenessUsers: [],
  messages: [],
  unreadMessagesCount: 0,
  hasMoreMessages: true,
  connectionStatus: 'disconnected', // 'disconnected' | 'connecting' | 'connected'
  availableLanguages: [],
  runs: [],
  activeRun: null, // { runId, status: 'queued' | 'running', position, by, mode, language }
  latestRunResult: null,
  liveOutputChunks: [], // [{ runId, stream, data }]
  liveTranscript: '',
  terminalClearSeq: 0,
  runError: null,
  stdin: '',
  followingUserId: null,

  preferences: {
    theme: getInitialPreference('theme', 'vs-dark'),
    fontSize: getInitialPreference('fontSize', 14),
    minimap: getInitialPreference('minimap', false),
  },

  setTheme: (theme) => {
    setStoredPreference('theme', theme);
    set((state) => ({
      preferences: { ...state.preferences, theme },
    }));
  },

  setFontSize: (fontSize) => {
    setStoredPreference('fontSize', fontSize);
    set((state) => ({
      preferences: { ...state.preferences, fontSize },
    }));
  },

  setMinimap: (minimap) => {
    setStoredPreference('minimap', minimap);
    set((state) => ({
      preferences: { ...state.preferences, minimap },
    }));
  },

  setLanguage: (language) => {
    const { room } = get();
    set({
      language,
      room: room ? { ...room, language } : null,
    });
  },

  setEditorCode: (editorCode) => set({ editorCode }),

  setMembers: (members) => set({ members }),

  setAwarenessUsers: (awarenessUsers) => set({ awarenessUsers }),

  setFollowingUserId: (followingUserId) => set({ followingUserId }),

  setMessages: (messages) => set({ messages }),

  updateMessageReactions: (messageId, reactions) =>
    set((state) => ({
      messages: state.messages.map((m) =>
        m.id === messageId ? { ...m, reactions } : m
      ),
    })),

  addMessage: (message) =>
    set((state) => {
      if (state.messages.some((m) => m.id === message.id)) {
        return state;
      }
      return { messages: [...state.messages, message] };
    }),

  prependMessages: (olderMessages) =>
    set((state) => {
      const existingIds = new Set(state.messages.map((m) => m.id));
      const newOlder = olderMessages.filter((m) => !existingIds.has(m.id));
      return { messages: [...newOlder, ...state.messages] };
    }),

  setHasMoreMessages: (hasMoreMessages) => set({ hasMoreMessages }),

  incrementUnread: () =>
    set((state) => ({ unreadMessagesCount: state.unreadMessagesCount + 1 })),

  clearUnread: () => set({ unreadMessagesCount: 0 }),

  setConnectionStatus: (connectionStatus) => set({ connectionStatus }),

  setAvailableLanguages: (availableLanguages) => set({ availableLanguages }),

  setStdin: (stdin) => set({ stdin }),

  setRuns: (runs) => set({ runs }),

  addRun: (run) =>
    set((state) => ({
      runs: [run, ...state.runs.filter((r) => r.id !== run.id)],
    })),

  setActiveRun: (activeRun) => set({ activeRun }),

  setLatestRunResult: (latestRunResult) => set({ latestRunResult }),

  resetLiveTerminal: () =>
    set((state) => ({
      liveOutputChunks: [],
      liveTranscript: '',
      latestRunResult: null,
      terminalClearSeq: state.terminalClearSeq + 1,
    })),

  appendLiveOutput: (runId, stream, data) =>
    set((state) => ({
      liveOutputChunks: [...state.liveOutputChunks, { runId, stream, data }],
      liveTranscript: state.liveTranscript + data,
    })),

  setRunError: (runError) => set({ runError }),

  setRoom: (room, role) =>
    set({
      room,
      role,
      language: room?.language || 'javascript',
      members: room?.members || get().members,
    }),

  loadRoom: async (slug, query = {}) => {
    set({ isLoading: true, error: null });
    try {
      const data = await getRoomBySlugApi(slug, query);
      set({
        room: data.room,
        role: data.role,
        language: data.room.language || 'javascript',
        isLoading: false,
        error: null,
      });
      return data;
    } catch (err) {
      const message = err.response?.data?.error?.message || 'Failed to load room';
      const code = err.response?.data?.error?.code || 'ERROR';
      set({ isLoading: false, error: { message, code } });
      throw err;
    }
  },

  createRoom: async (roomData) => {
    set({ isLoading: true, error: null });
    try {
      const data = await createRoomApi(roomData);
      set({ isLoading: false });
      return data;
    } catch (err) {
      set({
        isLoading: false,
        error: err.response?.data?.error?.message || 'Failed to create room',
      });
      throw err;
    }
  },

  updateRoomLanguage: async (language) => {
    const { room } = get();
    if (!room) return;
    try {
      await updateRoomApi(room.id, { language });
      set({ language, room: { ...room, language } });
    } catch (err) {
      console.error('Failed to update language', err);
    }
  },

  deleteRoom: async (id) => {
    await deleteRoomApi(id);
    if (get().room?.id === id) {
      set({ room: null, role: null, members: [] });
    }
  },
}));
