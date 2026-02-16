/**
 * Auth context for cloud mode.
 * Wraps Supabase Auth and provides user/org state.
 * In self-hosted mode, auth is disabled and everything passes through.
 */

import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from 'react';
import { createClient, type SupabaseClient, type Session } from '@supabase/supabase-js';

interface User {
  id: string;
  email: string;
  organization_id: string | null;
  role: string;
  created_at: string;
}

interface Organization {
  id: string;
  name: string;
  plan: 'free' | 'pro' | 'team';
  max_projects: number;
  max_events_per_day: number;
  retention_days: number;
  max_seats: number;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
}

interface AuthState {
  isCloudMode: boolean;
  loading: boolean;
  session: Session | null;
  user: User | null;
  organization: Organization | null;
  supabase: SupabaseClient | null;
  signIn: (email: string, password: string) => Promise<{ error?: string }>;
  signUp: (email: string, password: string, name?: string) => Promise<{ error?: string }>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

// Check if cloud mode env vars are set (injected by Vite)
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || '';
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

function createSupabaseClient(): SupabaseClient | null {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return null;
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [supabase] = useState(() => createSupabaseClient());
  const isCloudMode = !!supabase;
  const [loading, setLoading] = useState(isCloudMode);
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [organization, setOrganization] = useState<Organization | null>(null);

  const fetchUserData = useCallback(async (accessToken: string) => {
    try {
      const res = await fetch('/auth/me', {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (res.ok) {
        const data = await res.json();
        setUser(data.user);
        setOrganization(data.organization);
      }
    } catch {
      // User may not have completed signup yet
    }
  }, []);

  useEffect(() => {
    if (!supabase) return;

    supabase.auth.getSession().then(({ data: { session: s } }) => {
      setSession(s);
      if (s?.access_token) {
        fetchUserData(s.access_token).finally(() => setLoading(false));
      } else {
        setLoading(false);
      }
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s);
      if (s?.access_token) {
        fetchUserData(s.access_token);
      } else {
        setUser(null);
        setOrganization(null);
      }
    });

    return () => subscription.unsubscribe();
  }, [supabase, fetchUserData]);

  const signIn = useCallback(async (email: string, password: string) => {
    if (!supabase) return { error: 'Auth not available' };
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) return { error: error.message };
    return {};
  }, [supabase]);

  const signUp = useCallback(async (email: string, password: string, name?: string) => {
    if (!supabase) return { error: 'Auth not available' };
    const { data, error } = await supabase.auth.signUp({ email, password });
    if (error) return { error: error.message };

    // Create user + org on our server
    if (data.session?.access_token) {
      try {
        const res = await fetch('/auth/signup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            access_token: data.session.access_token,
            email,
            name,
          }),
        });
        if (!res.ok) {
          const err = await res.json();
          return { error: err.error || 'Failed to create account' };
        }
        const result = await res.json();
        setUser(result.user);
        setOrganization(result.organization);
      } catch {
        return { error: 'Failed to connect to server' };
      }
    }

    return {};
  }, [supabase]);

  const signOut = useCallback(async () => {
    if (!supabase) return;
    await supabase.auth.signOut();
    setUser(null);
    setOrganization(null);
    setSession(null);
  }, [supabase]);

  const refresh = useCallback(async () => {
    if (session?.access_token) {
      await fetchUserData(session.access_token);
    }
  }, [session, fetchUserData]);

  return (
    <AuthContext.Provider value={{
      isCloudMode,
      loading,
      session,
      user,
      organization,
      supabase,
      signIn,
      signUp,
      signOut,
      refresh,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

/**
 * Returns auth headers for API requests.
 * In cloud mode, includes Bearer token.
 * In self-hosted mode, returns empty object.
 */
export function useAuthHeaders(): Record<string, string> {
  const { session, isCloudMode } = useAuth();
  if (!isCloudMode || !session?.access_token) return {};
  return { Authorization: `Bearer ${session.access_token}` };
}
