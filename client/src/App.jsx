import { Navigate, Route, Routes } from 'react-router';
import { useAuth } from './auth/AuthContext.jsx';
import LoginPage from './pages/LoginPage.jsx';
import ConsolePage from './pages/ConsolePage.jsx';
import NotFoundPage from './pages/NotFoundPage.jsx';
import AppShell from './components/AppShell.jsx';

function RequireAuth({ children }) {
  const { user, status } = useAuth();
  if (status === 'checking') return <p className="center muted">Loading…</p>;
  if (!user) return <Navigate to="/login" replace />;
  return children;
}

function Home() {
  const { user, status } = useAuth();
  if (status === 'checking') return <p className="center muted">Loading…</p>;
  return <Navigate to={user ? user.console.path : '/login'} replace />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/login" element={<LoginPage />} />
      <Route
        path="/console/:consoleKey"
        element={
          <RequireAuth>
            <AppShell>
              <ConsolePage />
            </AppShell>
          </RequireAuth>
        }
      />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
