import { useState, type FormEvent } from 'react';
import { Navigate, useLocation } from 'react-router';
import { errorMessage } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Button } from '../components/ui';

const DEMO_USERS = [
  { email: 'agent@trustdesk.local', label: 'Support agent' },
  { email: 'manager@trustdesk.local', label: 'Support manager' },
  { email: 'admin@trustdesk.local', label: 'Admin' },
];

export function LoginPage() {
  const { user, login } = useAuth();
  const location = useLocation();
  const [email, setEmail] = useState(DEMO_USERS[0]!.email);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const from = (location.state as { from?: string } | null)?.from ?? '/tickets';
  if (user) return <Navigate to={from} replace />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email.trim(), password);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <form className="card login-card" onSubmit={submit}>
        <h1>
          <span className="brand-mark" aria-hidden="true">
            T
          </span>
          TrustDesk
        </h1>
        <p className="muted">AI support operations agent — sign in to the support console.</p>
        <div className="demo-users" role="group" aria-label="Demo users">
          {DEMO_USERS.map((demo) => (
            <button
              type="button"
              key={demo.email}
              className={`chip ${email === demo.email ? 'chip-active' : ''}`}
              onClick={() => setEmail(demo.email)}
            >
              {demo.label}
            </button>
          ))}
        </div>
        <label>
          Email
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="username"
            required
          />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
        </label>
        <p className="hint">Demo password: the SEED_DEMO_PASSWORD value from your .env.</p>
        {error && (
          <div className="alert alert-danger" role="alert">
            {error}
          </div>
        )}
        <Button type="submit" variant="primary" busy={busy}>
          Sign in
        </Button>
      </form>
    </div>
  );
}
