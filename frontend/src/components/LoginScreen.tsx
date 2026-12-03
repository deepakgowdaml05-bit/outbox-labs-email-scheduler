import { useEffect, useState, type FormEvent } from 'react';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import {
  fetchGoogleAuthStatus,
  getGoogleAuthStartUrl,
  loginWithPassword,
  setStoredToken,
} from '../api';
import type { User } from '../types';

interface LoginScreenProps {
  onLoginSuccess: (user: User) => void;
  initialError?: string | null;
}

export function LoginScreen({ onLoginSuccess, initialError = null }: LoginScreenProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState<'password' | 'google' | null>(null);
  const [error, setError] = useState<string | null>(initialError);
  const [googleStatus, setGoogleStatus] = useState<{
    configured: boolean;
    redirectUri: string;
  } | null>(null);

  useEffect(() => {
    setError(initialError);
  }, [initialError]);

  useEffect(() => {
    fetchGoogleAuthStatus()
      .then((status) => setGoogleStatus(status))
      .catch(() => {
        // Ignore status check error if API is still warming up
      });
  }, []);

  function handleGoogleLogin() {
    setError(null);
    setLoading('google');
    window.location.assign(getGoogleAuthStartUrl());
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }

    setError(null);
    setLoading('password');
    try {
      const res = await loginWithPassword(email.trim(), password);
      setStoredToken(res.token);
      onLoginSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setLoading(null);
    }
  }

  return (
    <main className="min-h-screen bg-[#FAFAFA] flex flex-col items-center justify-center px-4 py-12">
      <div className="w-full max-w-[420px] bg-white rounded-2xl border border-slate-200 shadow-sm p-8">
        <div className="flex flex-col items-center mb-7">
          <div className="flex items-center gap-2 mb-4">
            <span className="inline-flex items-center justify-center px-2.5 py-1 rounded-md bg-slate-900 text-white font-black tracking-tight text-sm">
              ONB
            </span>
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Outbox Labs
            </span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Login</h1>
        </div>

        <button
          type="button"
          onClick={handleGoogleLogin}
          disabled={loading !== null}
          className="w-full flex items-center justify-center gap-3 rounded-lg bg-[#ECF7F0] hover:bg-[#dff2e6] border border-[#cde8d7] text-slate-800 font-medium text-sm py-3 px-4 transition-colors cursor-pointer disabled:opacity-60"
        >
          {loading === 'google' ? (
            <Loader2 className="w-4 h-4 animate-spin text-emerald-700" />
          ) : (
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
              />
            </svg>
          )}
          <span>Login with Google</span>
        </button>

        {googleStatus && !googleStatus.configured && (
          <p className="mt-2 text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 leading-relaxed">
            Set <code className="font-semibold">GOOGLE_CLIENT_ID</code> &amp;{' '}
            <code className="font-semibold">GOOGLE_CLIENT_SECRET</code> in{' '}
            <code>backend/.env</code> (Redirect URI:{' '}
            <code className="break-all">{googleStatus.redirectUri}</code>) to enable Google OAuth.
          </p>
        )}

        <div className="relative my-6 flex items-center">
          <div className="flex-grow border-t border-slate-200" />
          <span className="px-3 text-xs text-slate-400">or sign up through email</span>
          <div className="flex-grow border-t border-slate-200" />
        </div>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div>
            <label htmlFor="login-email" className="block text-xs font-medium text-slate-600 mb-1.5">
              Email ID
            </label>
            <input
              id="login-email"
              name="email"
              type="email"
              required
              autoComplete="email"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="next"
              placeholder="oliver.brown@domain.io"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg bg-[#F5F6F8] border border-slate-200 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600/25 focus:border-emerald-600"
            />
          </div>

          <div>
            <label htmlFor="login-password" className="block text-xs font-medium text-slate-600 mb-1.5">
              Password
            </label>
            <div className="relative">
              <input
                id="login-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={4}
                autoComplete="current-password"
                enterKeyHint="done"
                placeholder="Enter your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg bg-[#F5F6F8] border border-slate-200 pl-3.5 pr-10 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600/25 focus:border-emerald-600"
              />
              <button
                type="button"
                aria-pressed={showPassword}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading !== null}
            className="w-full rounded-lg bg-[#00A651] hover:bg-[#008f45] text-white font-semibold text-sm py-2.5 px-4 transition-colors shadow-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            {loading === 'password' && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>Login</span>
          </button>
        </form>

        <p className="mt-5 text-center text-[11px] text-slate-400 leading-relaxed">
          Demo sender: <code className="text-slate-600 font-medium">oliver.brown@domain.io</code> /{' '}
          <code className="text-slate-600 font-medium">outbox123</code>
        </p>
      </div>
    </main>
  );
}
