import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { authService } from '@/services';
import { onUnauthorized } from '@/lib/apiClient';
import type { AuthMode, Credentials, User } from '@/types';

interface AuthContextValue {
  user: User | null;
  /** True only while the initial session probe is in flight. */
  initializing: boolean;
  signIn: (mode: AuthMode, credentials: Credentials) => Promise<void>;
  signOut: () => Promise<void>;
  setPrivacyMode: (enabled: boolean) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [initializing, setInitializing] = useState(true);

  // Probe for an existing session on mount. The cookie is httpOnly, so asking
  // the server is the only way to know whether the user is signed in.
  useEffect(() => {
    let cancelled = false;
    authService
      .getCurrentUser()
      .then((u) => {
        if (!cancelled) setUser(u);
      })
      .catch(() => {
        if (!cancelled) setUser(null);
      })
      .finally(() => {
        if (!cancelled) setInitializing(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // A session can expire mid-session, and the 401 may surface from any request.
  // Clearing state here means the user is returned to the sign-in screen no
  // matter which part of the app noticed.
  useEffect(() => onUnauthorized(() => setUser(null)), []);

  const signIn = useCallback(async (mode: AuthMode, credentials: Credentials) => {
    setUser(await authService.authenticate(mode, credentials));
  }, []);

  const signOut = useCallback(async () => {
    try {
      await authService.logout();
    } finally {
      // Clear locally even if the request failed — the user asked to leave.
      setUser(null);
    }
  }, []);

  const setPrivacyMode = useCallback(async (enabled: boolean) => {
    await authService.setPrivacyMode(enabled);
    setUser((current) => (current ? { ...current, privacy_mode: enabled } : current));
  }, []);

  const value = useMemo(
    () => ({ user, initializing, signIn, signOut, setPrivacyMode }),
    [user, initializing, signIn, signOut, setPrivacyMode],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>');
  return context;
}
