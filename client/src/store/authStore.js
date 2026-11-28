import { create } from 'zustand';
import { registerApi, loginApi, refreshApi, logoutApi, getMeApi } from '../api/auth.js';
import { setAuthStoreGetter } from '../api/http.js';

const TOKEN_KEY = 'codetogether_access_token';
const REFRESH_KEY = 'codetogether_refresh_token';
const USER_KEY = 'codetogether_user_cache';

const storage = {
  get: (key) => {
    try {
      return typeof window !== 'undefined' ? localStorage.getItem(key) : null;
    } catch {
      return null;
    }
  },
  set: (key, val) => {
    try {
      if (typeof window !== 'undefined') localStorage.setItem(key, val);
    } catch {
      // ignore storage errors
    }
  },
  remove: (key) => {
    try {
      if (typeof window !== 'undefined') localStorage.removeItem(key);
    } catch {
      // ignore storage errors
    }
  },
};

const parseCachedUser = () => {
  const raw = storage.get(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

const initialAccessToken = storage.get(TOKEN_KEY);
const initialRefreshToken = storage.get(REFRESH_KEY);
const initialCachedUser = parseCachedUser();
const hasFastSession = Boolean(initialAccessToken && initialCachedUser);
const isClearlyLoggedOut = !initialAccessToken && !initialRefreshToken;

export const useAuthStore = create((set, get) => ({
  user: hasFastSession ? initialCachedUser : null,
  accessToken: initialAccessToken,
  isLoading: false,
  isInitialized: isClearlyLoggedOut || hasFastSession,
  error: null,

  setAccessToken: (accessToken) => {
    if (accessToken) {
      storage.set(TOKEN_KEY, accessToken);
    } else {
      storage.remove(TOKEN_KEY);
    }
    set({ accessToken });
  },

  clearAuth: () => {
    storage.remove(TOKEN_KEY);
    storage.remove(REFRESH_KEY);
    storage.remove(USER_KEY);
    set({ user: null, accessToken: null, error: null });
  },

  register: async ({ name, email, password }) => {
    set({ isLoading: true, error: null });
    try {
      const data = await registerApi({ name, email, password });
      storage.set(TOKEN_KEY, data.accessToken);
      if (data.refreshToken) storage.set(REFRESH_KEY, data.refreshToken);
      if (data.user) storage.set(USER_KEY, JSON.stringify(data.user));

      set({
        user: data.user,
        accessToken: data.accessToken,
        isLoading: false,
        error: null,
        isInitialized: true,
      });
      return data;
    } catch (err) {
      const message = err.response?.data?.error?.message || 'Registration failed';
      set({ isLoading: false, error: message });
      throw new Error(message);
    }
  },

  login: async ({ email, password }) => {
    set({ isLoading: true, error: null });
    try {
      const data = await loginApi({ email, password });
      storage.set(TOKEN_KEY, data.accessToken);
      if (data.refreshToken) storage.set(REFRESH_KEY, data.refreshToken);
      if (data.user) storage.set(USER_KEY, JSON.stringify(data.user));

      set({
        user: data.user,
        accessToken: data.accessToken,
        isLoading: false,
        error: null,
        isInitialized: true,
      });
      return data;
    } catch (err) {
      const message = err.response?.data?.error?.message || 'Invalid email or password';
      set({ isLoading: false, error: message });
      throw new Error(message);
    }
  },

  logout: async () => {
    set({ isLoading: true });
    try {
      await logoutApi();
    } catch (err) {
      console.warn('Logout request warning:', err);
    } finally {
      storage.remove(TOKEN_KEY);
      storage.remove(REFRESH_KEY);
      storage.remove(USER_KEY);
      set({ user: null, accessToken: null, isLoading: false, error: null });
    }
  },

  initAuth: async () => {
    const savedToken = storage.get(TOKEN_KEY);
    const savedRefreshToken = storage.get(REFRESH_KEY);
    const cachedUser = parseCachedUser();

    // Fast Path 1: No stored tokens -> immediately ready for /login without blocking
    if (!savedToken && !savedRefreshToken) {
      set({ user: null, accessToken: null, isInitialized: true });
      return;
    }

    // Fast Path 2: Cached session exists -> render UI immediately and verify in background
    if (savedToken && cachedUser) {
      if (!get().isInitialized || !get().user) {
        set({ accessToken: savedToken, user: cachedUser, isInitialized: true });
      }
      try {
        const meData = await getMeApi();
        storage.set(USER_KEY, JSON.stringify(meData.user));
        set({ user: meData.user, isInitialized: true });
      } catch (err) {
        const status = err?.response?.status;
        // Only clear local session when server explicitly rejects auth (401/403 after refresh attempt)
        if (status === 401 || status === 403) {
          storage.remove(TOKEN_KEY);
          storage.remove(REFRESH_KEY);
          storage.remove(USER_KEY);
          set({ user: null, accessToken: null, isInitialized: true });
        }
      }
      return;
    }

    // Hydrate token without cached user, or attempt refresh
    if (savedToken) {
      set({ accessToken: savedToken });
      try {
        const meData = await getMeApi();
        storage.set(USER_KEY, JSON.stringify(meData.user));
        set({ user: meData.user, isInitialized: true });
        return;
      } catch (err) {
        if (!err?.response) {
          set({ isInitialized: true });
          return;
        }
      }
    }

    try {
      const refreshData = await refreshApi();
      storage.set(TOKEN_KEY, refreshData.accessToken);
      if (refreshData.refreshToken) {
        storage.set(REFRESH_KEY, refreshData.refreshToken);
      }
      set({ accessToken: refreshData.accessToken });

      const meData = await getMeApi();
      storage.set(USER_KEY, JSON.stringify(meData.user));
      set({ user: meData.user, isInitialized: true });
    } catch {
      storage.remove(TOKEN_KEY);
      storage.remove(REFRESH_KEY);
      storage.remove(USER_KEY);
      set({ user: null, accessToken: null, isInitialized: true });
    }
  },
}));

// Wire store to axios interceptor
setAuthStoreGetter(() => useAuthStore.getState());
