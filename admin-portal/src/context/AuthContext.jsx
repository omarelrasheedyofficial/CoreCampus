
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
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
        'Content-Type': 'application/json',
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
  const [otpVersion, setOtpVersion] = useState(0);
  const [sessionToken, setSessionToken] = useState(null);

  useEffect(() => {
    function updateSession(session) {
        setAuthUserId(session?.user.id ?? null);
        setSessionToken(session?.access_token ?? null);
    }

    supabase.auth.getSession().then(({ data }) => {
        updateSession(data.session);
    });

    const { data: listener } =
        supabase.auth.onAuthStateChange(
            (_event, session) => {
                updateSession(session);
            }
        );

    return () => listener.subscription.unsubscribe();
  }, []);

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
          `You were signed out after ${AWAY_TIMEOUT_MS / 1000
          } seconds away from the page.`
        );

        supabase.auth
          .signOut({ scope: 'local' })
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

  useEffect(() => {
    if (authUserId === undefined) return;

    if (authUserId === null) {
        setUser(null);
        setStatus('signedOut');
        return;
    }

    if (!sessionToken) return;

    let cancelled = false;

    setStatus('loading');
    setUser(null);

    // /api/auth/me is the only call the backend allows while the account still
    // has a temporary password, so load the profile first. Accounts that must
    // change their password go straight to the "choose your own password" page;
    // the email-OTP check runs once the password has been changed.
    fetchCurrentUser()
        .then(async (profile) => {
            if (cancelled) return;

            if (profile.mustChangePassword) {
                setUser(profile);
                setError('');
                setStatus('ready');
                return;
            }

            const { verified } = await getEmailOtpStatus();

            if (cancelled) return;

            if (verified !== true) {
                setStatus('emailOtpRequired');
                return;
            }

            setUser(profile);
            setError('');
            setStatus('ready');
        })
        .catch((err) => {
            if (cancelled) return;

            setUser(null);
            setError(err.message);
            setStatus('error');
        });

    return () => {
        cancelled = true;
    };

  }, [authUserId, sessionToken, otpVersion]);

  const signIn = useCallback(async (email, password) => {
    setError('');

    const { error: signInError } =
      await supabase.auth.signInWithPassword({
        email,
        password,
      });

    if (signInError) {
      try {
        const response = await fetch('/api/auth/login-failed', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ email }),
        });

        if (!response.ok) {
          console.warn('Failed login audit reporting:', response.status);
        }
      } catch (error) {
        console.warn('Unable to report failed login');
      }

      throw new Error('Incorrect email or password.');
    }
  }, []);

  const signOut = useCallback(async () => {
    setError('');
    await supabase.auth.signOut();
  }, []);

  const refreshUser = useCallback(async () => {
    setUser(await fetchCurrentUser());
  }, []);

  function completeEmailVerification() {
    setOtpVersion(previous => previous + 1);
  }

  // Re-run the full post-login checks (profile, then email OTP).
  const recheckSession = useCallback(() => {
    setOtpVersion(previous => previous + 1);
  }, []);

  const value = {
    user,
    status,
    error,
    signIn,
    signOut,
    refreshUser,
    recheckSession,
    completeEmailVerification,
    hasRole: (role) => !!user?.roles.includes(role),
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
