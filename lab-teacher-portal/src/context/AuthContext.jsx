import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { supabase } from '../api/supabaseClient.js';
import { fetchCurrentUser } from '../api/auth.api.js';
import { getEmailOtpStatus } from '../api/emailOtp.api.js';
import { THIS_PORTAL_ROLE } from '../config/portals.js';
import { watchAwayTimeout } from '../utils/awayTimeout.js';

const AWAY_TIMEOUT_MS = 60 * 60 * 1000;
const AuthContext = createContext(null);

function getSessionKey(token) {
  if (!token) return null;
  try {
    // Used only to keep the current screen mounted during token renewal.
    // The backend verifies the JWT and checks OTP status on every protected request.
    const [, payload] = token.split('.');
    const claims = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    if (claims.sub && claims.session_id) {
      return `${claims.sub}:${claims.session_id}:${claims.app_metadata?.must_change_password === true}`;
    }
  } catch {
    // Treat a token without readable session claims as a new session.
  }
  return token;
}

async function reportFailedLogin(email) {
  try {
    const response = await fetch('/api/auth/login-failed', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) console.warn('[CampusCore] Failed login audit reporting:', response.status);
  } catch (error) {
    console.warn('[CampusCore] Unable to report failed login:', error.message);
  }
}

export function AuthProvider({ children }) {
  const [authUserId, setAuthUserId] = useState(null);
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState('');
  const [sessionToken, setSessionToken] = useState(undefined);
  const [otpVersion, setOtpVersion] = useState(0);
  const currentToken = useRef(undefined);
  const currentSessionKey = useRef(null);
  const currentOtpVersion = useRef(0);

  useEffect(() => {
    let active = true;
    // Supabase emits INITIAL_SESSION as well as subsequent auth events.
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      const token = session?.access_token ?? null;
      if (!active || token === currentToken.current) return;

      const key = getSessionKey(token);
      const sameSession = key !== null && key === currentSessionKey.current;
      currentSessionKey.current = key;
      currentToken.current = token;
      setSessionToken(token);
      setAuthUserId(session?.user.id ?? null);
      if (!sameSession) {
        setUser(null);
        setStatus(token ? 'loading' : 'signedOut');
      }
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!authUserId) return;

    return watchAwayTimeout({
      timeoutMs: AWAY_TIMEOUT_MS,
      presenceKey: `campuscore:last-present:${authUserId}`,
      onTimeout: (info) => {
        const token = currentToken.current;
        console.info('[CampusCore] Signed out after being away from the page.', info);
        setError(`You were signed out after ${AWAY_TIMEOUT_MS / 1000} seconds away from the page.`);
        supabase.auth.signOut({ scope: 'local' })
          .then(({ error: signOutError }) => {
            if (signOutError) throw signOutError;
          })
          .catch(() => {
            if (currentToken.current !== token) return;
            setError('Automatic sign-out failed. Please try signing out again.');
            setStatus('error');
          });
      },
    });
  }, [authUserId]);

  useEffect(() => {
    if (!sessionToken) return;

    let cancelled = false;
    const isCurrent = () => !cancelled &&
      currentToken.current === sessionToken && currentOtpVersion.current === otpVersion;

    fetchCurrentUser()
      .then(async (profile) => {
        if (!isCurrent()) return;

        if (!profile.roles.includes(THIS_PORTAL_ROLE)) {
          setUser(profile);
          setError('');
          setStatus('noAccess');
          return;
        }

        if (!profile.mustChangePassword) {
          const { verified } = await getEmailOtpStatus();
          if (!isCurrent()) return;
          if (verified !== true) {
            setUser(null);
            setError('');
            setStatus('emailOtpRequired');
            return;
          }
        }

        setUser(profile);
        setError('');
        setStatus('ready');
      })
      .catch(async (err) => {
        if (!isCurrent()) return;
        setUser(null);
        setError(err.message);
        setStatus('error');
        if (err.status === 401 || err.status === 403) {
          await supabase.auth.signOut().catch(() => {});
        }
      });

    return () => {
      cancelled = true;
    };
  }, [sessionToken, otpVersion]);

  const signIn = useCallback(async (email, password) => {
    setError('');
    const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
    if (signInError) {
      await reportFailedLogin(email);
      throw new Error('Incorrect email or password.');
    }
  }, []);

  const signOut = useCallback(async () => {
    const token = currentToken.current;
    setError('');
    try {
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) throw signOutError;
    } catch {
      if (currentToken.current !== token) return;
      setError('Unable to sign out. Please try again.');
    }
  }, []);

  const recheckSession = useCallback(() => {
    if (!currentToken.current) return;
    currentOtpVersion.current += 1;
    setOtpVersion(currentOtpVersion.current);
    setUser(null);
    setStatus('loading');
  }, []);

  const refreshUser = useCallback(async () => {
    const token = currentToken.current;
    const version = currentOtpVersion.current;
    const profile = await fetchCurrentUser();
    if (currentToken.current !== token || currentOtpVersion.current !== version || !user) return;

    if (profile.mustChangePassword !== user.mustChangePassword ||
        profile.roles.includes(THIS_PORTAL_ROLE) !== user.roles.includes(THIS_PORTAL_ROLE)) {
      recheckSession();
      return;
    }
    setUser(profile);
  }, [user, recheckSession]);

  const value = {
    user, status, error, signIn, signOut, refreshUser,
    completeEmailVerification: recheckSession,
    recheckSession,
    hasRole: (role) => !!user?.roles?.includes(role),
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
