import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { authApi, getClientConfig, userApi } from '../api/services';
import { setAlphaSession } from '../api/client';
import type { ClientConfig, Store, User } from '../types/domain';

interface AuthContextValue {
  user: User | null;
  stores: Store[];
  currentStore: Store | null;
  pendingStoreSelection: Store[] | null;
  currentDate: string; // YYYY-MM-DD
  config: ClientConfig;
  configLoaded: boolean;
  hydrating: boolean;
  setCurrentDate: (iso: string) => void;
  setCurrentStore: (store: Store) => void;
  confirmInitialStore: (store: Store) => void;
  completeLogin: (authenticatedUser: User) => Promise<void>;
  refreshConfig: () => Promise<ClientConfig>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

const DEFAULT_CONFIG: ClientConfig = {
  zLiveEnabled: false,
  version: '2.0.30-web',
  mockMode: false,
  isShopDevice: false,
  allowPasswordLogin: false,
  shopAuthMethod: null,
  shopDeviceLabel: null,
  fallbackExpiresAt: null,
  passkeyEnabled: true,
  shopIdleTimeoutMs: 0,
};

const STORE_STORAGE_KEY = 'alpha_selected_store_id';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [stores, setStores] = useState<Store[]>([]);
  const [currentStore, setCurrentStoreState] = useState<Store | null>(null);
  const [pendingStoreSelection, setPendingStoreSelection] = useState<Store[] | null>(null);
  const [currentDate, setCurrentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [config, setConfig] = useState<ClientConfig>(DEFAULT_CONFIG);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [hydrating, setHydrating] = useState(true);
  const idleTimerRef = useRef<number | null>(null);

  const refreshConfig = useCallback(async () => {
    try {
      const cfg = await getClientConfig(true);
      setConfig(cfg);
      setConfigLoaded(true);
      return cfg;
    } catch {
      setConfig(DEFAULT_CONFIG);
      setConfigLoaded(true);
      return DEFAULT_CONFIG;
    }
  }, []);

  const applyAuthenticatedState = useCallback(
    (fullUser: User, userStores: Store[], isHydration: boolean) => {
      if (userStores.length === 0) {
        throw new Error('No stores found for your user account.');
      }
      setUser(fullUser);
      setStores(userStores);

      if (userStores.length === 1) {
        setCurrentStoreState(userStores[0]);
        setPendingStoreSelection(null);
        return;
      }

      if (isHydration) {
        try {
          const savedId = Number(sessionStorage.getItem(STORE_STORAGE_KEY));
          const savedStore = userStores.find((s) => s.storeID === savedId);
          if (savedStore) {
            setCurrentStoreState(savedStore);
            setPendingStoreSelection(null);
            return;
          }
        } catch {
          // ignore
        }
        setCurrentStoreState(userStores[0]);
        setPendingStoreSelection(null);
      } else {
        // Mirror MainMenuController: default first store and show multi-store picker
        setCurrentStoreState(userStores[0]);
        setPendingStoreSelection(userStores);
      }
    },
    []
  );

  useEffect(() => {
    let active = true;
    (async () => {
      const cfg = await refreshConfig();
      if (!active) return;

      if (!cfg.mockMode) {
        try {
          const me = await authApi.getSessionMe();
          if (active && me?.user && Array.isArray(me.stores) && me.stores.length > 0) {
            const fullUser: User = { ...me.user, permissions: me.permissions ?? me.user.permissions ?? [] };
            applyAuthenticatedState(fullUser, me.stores, true);
          }
        } catch {
          // No active session cookie; show login screen
        }
      }
      if (active) setHydrating(false);
    })();
    return () => {
      active = false;
    };
  }, [refreshConfig, applyAuthenticatedState]);

  const completeLogin = useCallback(
    async (authenticatedUser: User) => {
      const [perms, userStores] = await Promise.all([
        userApi.getPermissions(authenticatedUser.userID),
        userApi.getStores(authenticatedUser.userID),
      ]);
      const fullUser: User = { ...authenticatedUser, permissions: perms };
      applyAuthenticatedState(fullUser, userStores, false);
    },
    [applyAuthenticatedState]
  );

  const confirmInitialStore = useCallback((store: Store) => {
    setCurrentStoreState(store);
    setPendingStoreSelection(null);
    try {
      sessionStorage.setItem(STORE_STORAGE_KEY, String(store.storeID));
    } catch {
      // ignore
    }
  }, []);

  const setCurrentStore = useCallback((store: Store) => {
    setCurrentStoreState(store);
    try {
      sessionStorage.setItem(STORE_STORAGE_KEY, String(store.storeID));
    } catch {
      // ignore
    }
  }, []);

  const logout = useCallback(() => {
    fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setAlphaSession(null);
    try {
      sessionStorage.removeItem(STORE_STORAGE_KEY);
    } catch {
      // ignore
    }
    setUser(null);
    setStores([]);
    setCurrentStoreState(null);
    setPendingStoreSelection(null);
  }, []);

  // Shop computer idle auto-logout (protects shared counter PCs against walk-away sessions)
  useEffect(() => {
    const timeoutMs = config.shopIdleTimeoutMs || 0;
    if (!user || !config.isShopDevice || config.mockMode || timeoutMs <= 0) {
      return;
    }

    const resetIdleTimer = () => {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
      }
      idleTimerRef.current = window.setTimeout(() => {
        logout();
      }, timeoutMs);
    };

    const events: (keyof WindowEventMap)[] = ['mousemove', 'keydown', 'mousedown', 'touchstart', 'scroll'];
    for (const ev of events) {
      window.addEventListener(ev, resetIdleTimer, { passive: true });
    }
    resetIdleTimer();

    return () => {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
      for (const ev of events) {
        window.removeEventListener(ev, resetIdleTimer);
      }
    };
  }, [user, config.isShopDevice, config.mockMode, config.shopIdleTimeoutMs, logout]);

  return (
    <AuthContext.Provider
      value={{
        user,
        stores,
        currentStore,
        pendingStoreSelection,
        currentDate,
        config,
        configLoaded,
        hydrating,
        setCurrentDate,
        setCurrentStore,
        confirmInitialStore,
        completeLogin,
        refreshConfig,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
