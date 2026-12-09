import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { getClientConfig, userApi } from '../api/services';
import { setAlphaSession } from '../api/client';
import type { ClientConfig, Store, User } from '../types/domain';

interface AuthContextValue {
  user: User | null;
  stores: Store[];
  currentStore: Store | null;
  pendingStoreSelection: Store[] | null;
  currentDate: string; // YYYY-MM-DD
  config: ClientConfig;
  setCurrentDate: (iso: string) => void;
  setCurrentStore: (store: Store) => void;
  confirmInitialStore: (store: Store) => void;
  completeLogin: (authenticatedUser: User) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

const DEFAULT_CONFIG: ClientConfig = { zLiveEnabled: false, version: '2.0.30-web', mockMode: false };

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [stores, setStores] = useState<Store[]>([]);
  const [currentStore, setCurrentStoreState] = useState<Store | null>(null);
  const [pendingStoreSelection, setPendingStoreSelection] = useState<Store[] | null>(null);
  const [currentDate, setCurrentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [config, setConfig] = useState<ClientConfig>(DEFAULT_CONFIG);

  useEffect(() => {
    getClientConfig()
      .then(setConfig)
      .catch(() => setConfig(DEFAULT_CONFIG));
  }, []);

  const completeLogin = useCallback(async (authenticatedUser: User) => {
    const [perms, userStores] = await Promise.all([
      userApi.getPermissions(authenticatedUser.userID),
      userApi.getStores(authenticatedUser.userID),
    ]);
    const fullUser: User = { ...authenticatedUser, permissions: perms };
    if (userStores.length === 0) {
      throw new Error('No stores found for your user account.');
    }
    setUser(fullUser);
    setStores(userStores);
    if (userStores.length === 1) {
      setCurrentStoreState(userStores[0]);
      setPendingStoreSelection(null);
    } else {
      // Mirror MainMenuController: default first store and show multi-store picker
      setCurrentStoreState(userStores[0]);
      setPendingStoreSelection(userStores);
    }
  }, []);

  const confirmInitialStore = useCallback((store: Store) => {
    setCurrentStoreState(store);
    setPendingStoreSelection(null);
  }, []);

  const setCurrentStore = useCallback((store: Store) => {
    setCurrentStoreState(store);
  }, []);

  const logout = useCallback(() => {
    fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setAlphaSession(null);
    setUser(null);
    setStores([]);
    setCurrentStoreState(null);
    setPendingStoreSelection(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        stores,
        currentStore,
        pendingStoreSelection,
        currentDate,
        config,
        setCurrentDate,
        setCurrentStore,
        confirmInitialStore,
        completeLogin,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
