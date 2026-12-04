// App bar shared by every console. Nav shows only what the signed-in role
// can open; the server enforces the same rule independently.
import { NavLink } from 'react-router';
import { useAuth } from '../auth/AuthContext.jsx';

export default function AppShell({ children }) {
  const { user, logout } = useAuth();
  return (
    <div className="shell">
      <header className="appbar no-print">
        <div className="brand">
          <img src="/eye.svg" alt="" width="24" height="24" />
          Techdome Eye EMR
        </div>
        <nav aria-label="Consoles">
          <NavLink to={user.console.path} className="navlink">
            {user.console.title}
          </NavLink>
          <NavLink to="/queue" className="navlink">
            Queue
          </NavLink>
        </nav>
        <div className="userbox">
          <span>{user.fullName}</span>
          <span className="role-chip">{user.role.replace('_', ' ')}</span>
          <button type="button" className="btn btn-ghost" onClick={logout}>
            Sign out
          </button>
        </div>
      </header>
      <main className="content">{children}</main>
    </div>
  );
}
