import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState
} from 'react';

import { supabase } from '../api/supabaseClient.js';
import { fetchCurrentUser } from '../api/auth.api.js';
import { watchAwayTimeout } from '../utils/awayTimeout.js';
import { getEmailOtpStatus } from '../api/emailOtp.api.js';

const AWAY_TIMEOUT_MS = 60 * 60 * 1000;

const AuthContext = createContext(null);

async function reportFailedLogin(email) {
  try {
    const response = await fetch('/api/auth/login-failed', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ email }),
      signal: AbortSignal.timeout(5000),
    });

    if (!response.ok) {
      console.warn(
        '[CampusCore] Failed login audit reporting:',
        response.status
      );
    }

  } catch (error) {
    console.warn(
      '[CampusCore] Unable to report failed login:',
      error.message
    );
  }
}

export function AuthProvider({ children }) {

  const [authUserId, setAuthUserId] = useState(undefined);
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState('');

  const [sessionToken, setSessionToken] = useState(null);
  const [otpVersion, setOtpVersion] = useState(0);

  // Track Supabase authentication session.

  useEffect(() => {

    function updateSession(session) {
      setAuthUserId(session?.user.id ?? null);
      setSessionToken(session?.access_token ?? null);
    }

    supabase.auth.getSession().then(({ data }) => {
      updateSession(data.session);
    });

    const { data: listener } =
      supabase.auth.onAuthStateChange((_event, session) => {
        updateSession(session);
      });

    return () => listener.subscription.unsubscribe();

  }, []);

  // Automatic sign-out after being away.

  useEffect(() => {

    if (!authUserId) return;

    return watchAwayTimeout({

      timeoutMs: AWAY_TIMEOUT_MS,

      presenceKey: `campuscore:last-present:${authUserId}`,

      onTimeout: (info) => {

        console.info(
          '[CampusCore] Signed out after being away from the page.',
          info
        );

        setError(
          `You were signed out after ${AWAY_TIMEOUT_MS / 60000} minutes away from the page.`
        );

        supabase.auth.signOut({ scope: 'local' })

          .then(({ error: signOutError }) => {
            if (signOutError) throw signOutError;
          })

          .catch(() => {
            setError(
              'Automatic sign-out failed. Please try signing out again.'
            );

            setStatus('error');
          });

      },
    });

  }, [authUserId]);

  // Retrieve profile and check OTP verification.

  useEffect(() => {

    if (authUserId === undefined) return;

    if (authUserId === null) {
      setUser(null);
      setStatus('signedOut');
      return;
    }

    let cancelled = false;

    setStatus('loading');
    setUser(null);

    fetchCurrentUser()

      .then(async (profile) => {

        if (cancelled) return;

        // Preserve mandatory password change.

        if (profile.mustChangePassword) {
          setUser(profile);
          setError('');
          setStatus('ready');
          return;
        }

        // Check OTP verification from the backend.

        const { verified } = await getEmailOtpStatus();

        if (cancelled) return;

        if (verified !== true) {
          setUser(null);
          setError('');
          setStatus('emailOtpRequired');
          return;
        }

        // Authentication completed successfully.

        setUser(profile);
        setError('');
        setStatus('ready');

      })

      .catch(async (err) => {

        if (cancelled) return;

        setUser(null);
        setError(err.message);
        setStatus('error');

        if (err.status === 401 || err.status === 403) {
          await supabase.auth.signOut();
        }

      });

    return () => {
      cancelled = true;
    };

  }, [authUserId, sessionToken, otpVersion]);

  // Login using email and password.

  const signIn = useCallback(async (email, password) => {

    setError('');

    const { error: signInError } =
      await supabase.auth.signInWithPassword({
        email,
        password
      });

    if (signInError) {

      await reportFailedLogin(email);

      throw new Error('Incorrect email or password.');

    }

  }, []);

  // Logout.

  const signOut = useCallback(async () => {

    setError('');

    await supabase.auth.signOut();

  }, []);

  // Refresh application user profile.

  const refreshUser = useCallback(async () => {

    setUser(await fetchCurrentUser());

  }, []);

  // Called after successful OTP verification.

  const completeEmailVerification = useCallback(() => {

    setOtpVersion(previous => previous + 1);

  }, []);

  // Recheck profile and OTP verification.

  const recheckSession = useCallback(() => {

    setOtpVersion(previous => previous + 1);

  }, []);

  // Provide authentication information to React components.

  const value = {

    user,
    status,
    error,

    signIn,
    signOut,
    refreshUser,

    completeEmailVerification,
    recheckSession,

    hasRole: (role) => !!user?.roles?.includes(role),

  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );

}

export function useAuth() {

  const ctx = useContext(AuthContext);

  if (!ctx) {
    throw new Error(
      'useAuth must be used inside <AuthProvider>'
    );
  }

  return ctx;
}