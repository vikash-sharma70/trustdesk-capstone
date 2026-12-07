import { NavLink, Outlet } from 'react-router';
import { useUser, useAuth } from '../auth/AuthContext';
import { humanize } from '../lib/format';

const NAV = [
  { to: '/tickets', label: 'Tickets' },
  { to: '/actions', label: 'Tool actions' },
  { to: '/knowledge', label: 'Knowledge base' },
  { to: '/evals', label: 'Evaluations' },
];

export function Layout() {
  const user = useUser();
  const { logout } = useAuth();
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            T
          </span>
          TrustDesk
        </div>
        <nav aria-label="Main">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) => (isActive ? 'active' : '')}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="user">
          <span>
            {user.name} <span className="role">{humanize(user.role)}</span>
          </span>
          <button className="btn btn-ghost" onClick={logout}>
            Sign out
          </button>
        </div>
      </header>
      <main className="content">
        <Outlet />
      </main>
    </div>
  );
}
