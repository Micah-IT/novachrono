import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { AuthUser, LoginInput, SetupAdminInput } from "@shared/types";
import { grantsPermission, type Permission } from "@shared/permissions";
import { api } from "./api";
import { errorMessage } from "./errors";

interface AuthContextValue {
  user: AuthUser | null;
  ready: boolean;
  needsSetup: boolean;
  error: string;
  can(permission: Permission): boolean;
  login(input: LoginInput): Promise<void>;
  setup(input: SetupAdminInput): Promise<void>;
  logout(): Promise<void>;
  refresh(): Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    const status = await api.auth.status();
    setNeedsSetup(status.needs_setup);
    setUser(status.user);
    setError("");
  }, []);

  useEffect(() => {
    let cancelled = false;
    refresh()
      .catch((reason: unknown) => {
        if (!cancelled) setError(errorMessage(reason));
      })
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  const login = useCallback(async (input: LoginInput) => {
    const logged = await api.auth.login(input);
    setUser(logged);
    setNeedsSetup(false);
    setError("");
  }, []);

  const setup = useCallback(async (input: SetupAdminInput) => {
    const created = await api.auth.setup(input);
    setUser(created);
    setNeedsSetup(false);
    setError("");
  }, []);

  const logout = useCallback(async () => {
    await api.auth.logout();
    setUser(null);
    setError("");
  }, []);

  const can = useCallback(
    (permission: Permission) => Boolean(user && grantsPermission(user.permissions, permission)),
    [user],
  );

  const value = useMemo<AuthContextValue>(
    () => ({ user, ready, needsSetup, error, can, login, setup, logout, refresh }),
    [user, ready, needsSetup, error, can, login, setup, logout, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth doit être utilisé dans AuthProvider.");
  return context;
}
