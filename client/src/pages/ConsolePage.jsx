// Step 1 dashboard for the signed-in role.
//
// The page asks the server for /api/consoles/<key>. The server's RBAC answer
// is what counts; the client-side check below only avoids a pointless call
// and shows a friendlier message.
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { CONSOLE_INFO } from '../consoles/consoles.js';
import FrontOfficeConsole from '../consoles/front-office/FrontOfficeConsole.jsx';
import OptometristConsole from '../consoles/optometrist/OptometristConsole.jsx';
import DoctorConsole from '../consoles/doctor/DoctorConsole.jsx';

// Consoles that are built so far; the rest show their Step 1 placeholder.
const BUILT = { 'front-office': FrontOfficeConsole, optometrist: OptometristConsole, doctor: DoctorConsole };

export default function ConsolePage() {
  const { consoleKey } = useParams();
  const { user } = useAuth();
  const ownConsole = user.console.key === consoleKey;
  const [access, setAccess] = useState({ state: 'checking' });

  const Built = BUILT[consoleKey];

  useEffect(() => {
    if (!ownConsole || Built) return;
    const ctrl = new AbortController();
    setAccess({ state: 'checking' });
    api(`/api/consoles/${consoleKey}`, { signal: ctrl.signal })
      .then(() => setAccess({ state: 'allowed' }))
      .catch((err) => {
        if (err.name !== 'AbortError') setAccess({ state: 'error', message: err.message });
      });
    return () => ctrl.abort();
  }, [consoleKey, ownConsole, Built]);

  if (!ownConsole || (!Built && !CONSOLE_INFO[consoleKey])) {
    return (
      <section className="card">
        <h1>Not available for your role</h1>
        <p className="muted">
          Your role ({user.role.replace('_', ' ')}) cannot open this console.
        </p>
        <Link className="btn btn-primary" to={user.console.path}>
          Go to {user.console.title}
        </Link>
      </section>
    );
  }

  if (Built) return <Built />;

  const info = CONSOLE_INFO[consoleKey];
  return (
    <>
      <section className="card">
        <p className="eyebrow">{user.console.title} console</p>
        <h1>Welcome, {user.fullName}</h1>
        <p className="muted">{info.summary}</p>
        <p className={`access access-${access.state}`} role="status">
          {access.state === 'checking' && 'Checking access with the server…'}
          {access.state === 'allowed' && '✓ Server confirmed your access to this console.'}
          {access.state === 'error' && `Server check failed: ${access.message}`}
        </p>
      </section>

      <section className="card">
        <h2>Coming in later steps</h2>
        <ul className="upcoming">
          {info.upcoming.map(([label, step]) => (
            <li key={label}>
              <span>{label}</span>
              <span className="step-chip">Step {step}</span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
