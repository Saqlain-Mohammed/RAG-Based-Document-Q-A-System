import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { Button, Input, Card } from '@/components/ui';
import { authService } from '@/services';
import { errorMessage } from '@/lib/apiClient';
import { ROUTES } from '@/constants';
import type { AuthMode } from '@/types';
import './LoginPage.css';

interface LocationState {
  from?: { pathname: string };
}

/** Google's own multi-colour "G" mark — brand icons are excluded from the
 *  single stroke-icon set in `components/ui/Icon.tsx`. */
function GoogleMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.52 12.27c0-.85-.08-1.67-.22-2.45H12v4.64h6.47a5.53 5.53 0 0 1-2.4 3.63v3h3.87c2.27-2.09 3.58-5.17 3.58-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.96-1.07 7.94-2.91l-3.87-3c-1.08.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.27v3.11A12 12 0 0 0 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.28A7.2 7.2 0 0 1 4.89 12c0-.79.14-1.56.38-2.28V6.61H1.27A12 12 0 0 0 0 12c0 1.94.46 3.77 1.27 5.39z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.61l4 3.11C6.22 6.86 8.87 4.75 12 4.75z"
      />
    </svg>
  );
}

/** Sign-in / registration. The only unauthenticated route in the app. */
export function LoginPage() {
  const { user, signIn } = useAuth();
  const location = useLocation();
  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState(false);

  useEffect(() => {
    authService
      .googleStatus()
      .then((status) => setGoogleEnabled(status.enabled))
      .catch(() => setGoogleEnabled(false));
  }, []);

  // A failed/cancelled Google sign-in redirects back here with `?error=`
  // (the OAuth round trip is a full page navigation, not a fetch this app
  // controls, so the callback has no other way to hand back what went wrong).
  useEffect(() => {
    const fromQuery = new URLSearchParams(location.search).get('error');
    if (fromQuery) {
      setError(fromQuery);
      // Drop it from the URL so refreshing the page doesn't re-show a stale error.
      window.history.replaceState(null, '', location.pathname);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (user) {
    const from = (location.state as LocationState | null)?.from?.pathname;
    return <Navigate to={from ?? ROUTES.chat} replace />;
  }

  const isLogin = mode === 'login';

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);

    // Validate before the round trip so the message is immediate and specific.
    if (!email.trim()) return setError('Enter your email address.');
    if (!password) return setError('Enter your password.');
    if (!isLogin && password.length < 8) {
      return setError('Password must be at least 8 characters.');
    }

    setSubmitting(true);
    try {
      await signIn(mode, { email: email.trim(), password });
    } catch (err) {
      setError(errorMessage(err, 'Authentication failed.'));
    } finally {
      setSubmitting(false);
    }
  }

  function switchMode() {
    setMode(isLogin ? 'register' : 'login');
    setError(null);
    setPassword('');
  }

  return (
    <main className="login-page">
      <Card className="login-card">
        <header className="login-card__header">
          <h1 className="login-card__title">{isLogin ? 'Sign in' : 'Create account'}</h1>
          <p className="login-card__subtitle">
            {isLogin
              ? 'Your documents and conversations are private to your account.'
              : 'Choose a password of at least 8 characters.'}
          </p>
        </header>

        {error ? (
          <p className="login-card__error" role="alert">
            {error}
          </p>
        ) : null}

        <form className="login-card__form" onSubmit={handleSubmit} noValidate>
          <Input
            type="email"
            label="Email"
            autoComplete="username"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />
          <Input
            type="password"
            label="Password"
            autoComplete={isLogin ? 'current-password' : 'new-password'}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            hint={!isLogin ? 'At least 8 characters.' : undefined}
            required
          />
          <Button
            type="submit"
            variant="primary"
            fullWidth
            loading={submitting}
            loadingText={isLogin ? 'Signing in…' : 'Creating account…'}
          >
            {isLogin ? 'Sign in' : 'Create account'}
          </Button>
        </form>

        {googleEnabled ? (
          <>
            <div className="login-card__divider">
              <span>or</span>
            </div>
            <Button
              type="button"
              variant="secondary"
              fullWidth
              icon={<GoogleMark />}
              onClick={() => {
                window.location.href = authService.googleLoginUrl();
              }}
            >
              Continue with Google
            </Button>
          </>
        ) : null}

        <p className="login-card__switch">
          {isLogin ? 'No account yet?' : 'Already have an account?'}{' '}
          <button type="button" className="login-card__link" onClick={switchMode}>
            {isLogin ? 'Create one' : 'Sign in'}
          </button>
        </p>
      </Card>
    </main>
  );
}
