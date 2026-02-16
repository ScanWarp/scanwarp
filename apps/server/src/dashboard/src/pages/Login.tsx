/**
 * Login / Signup page for cloud mode.
 * Shows email + password form with toggle between login and signup.
 * Redirects to / on success or /onboarding if no projects.
 */

import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';

export function Login() {
  const { isCloudMode, session, user, loading } = useAuth();
  const navigate = useNavigate();

  // Self-hosted mode: skip login entirely
  if (!isCloudMode) return <Navigate to="/" replace />;

  // Already logged in
  if (!loading && session && user) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="min-h-screen bg-sand-light flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        {/* Brand header */}
        <div className="text-center mb-8">
          <div className="inline-flex items-center gap-3 mb-4">
            <svg width="36" height="36" viewBox="0 0 28 28" xmlns="http://www.w3.org/2000/svg">
              <rect width="28" height="28" fill="#a44200" stroke="#5C4A32" strokeWidth="2" />
              <rect x="6" y="6" width="5" height="5" fill="#FAF6F0" />
              <rect x="14" y="6" width="5" height="5" fill="#FAF6F0" />
              <rect x="6" y="14" width="5" height="5" fill="#FAF6F0" />
            </svg>
            <span className="font-pixel text-lg text-brown-darker tracking-[2px]">SCANWARP</span>
          </div>
          <p className="text-brown text-sm">Your AI writes your code. ScanWarp keeps it running.</p>
        </div>

        <LoginForm onSuccess={() => navigate('/')} />
      </div>
    </div>
  );
}

function LoginForm({ onSuccess }: { onSuccess: () => void }) {
  const { signIn, signUp } = useAuth();
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);

    try {
      const result = mode === 'login'
        ? await signIn(email, password)
        : await signUp(email, password, name || undefined);

      if (result.error) {
        setError(result.error);
      } else {
        onSuccess();
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="card p-8">
      <h2 className="section-title mb-6">
        {mode === 'login' ? 'Sign In' : 'Create Account'}
      </h2>

      <form onSubmit={handleSubmit} className="space-y-4">
        {mode === 'signup' && (
          <div>
            <label className="block text-xs text-brown font-mono mb-1">Team Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="My awesome project"
              className="w-full bg-cream border-[2px] border-brown-dark px-3 py-2 text-sm font-mono focus:outline-none focus:border-accent-orange"
            />
          </div>
        )}

        <div>
          <label className="block text-xs text-brown font-mono mb-1">Email</label>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            placeholder="you@example.com"
            className="w-full bg-cream border-[2px] border-brown-dark px-3 py-2 text-sm font-mono focus:outline-none focus:border-accent-orange"
          />
        </div>

        <div>
          <label className="block text-xs text-brown font-mono mb-1">Password</label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={6}
            placeholder="••••••••"
            className="w-full bg-cream border-[2px] border-brown-dark px-3 py-2 text-sm font-mono focus:outline-none focus:border-accent-orange"
          />
        </div>

        {error && (
          <div className="bg-accent-red/10 border-[2px] border-accent-red text-accent-red text-xs font-mono p-3">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="btn-primary w-full text-center"
        >
          {submitting ? 'Please wait...' : mode === 'login' ? 'Sign In' : 'Create Account'}
        </button>
      </form>

      <div className="mt-6 text-center">
        <button
          onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setError(''); }}
          className="text-xs text-brown hover:text-accent-orange font-mono transition-colors"
        >
          {mode === 'login' ? "Don't have an account? Sign up" : 'Already have an account? Sign in'}
        </button>
      </div>
    </div>
  );
}
