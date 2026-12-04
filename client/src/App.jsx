import { Navigate, Route, Routes } from 'react-router';
import { useAuth } from './auth/AuthContext.jsx';
import LoginPage from './pages/LoginPage.jsx';
import ConsolePage from './pages/ConsolePage.jsx';
import NotFoundPage from './pages/NotFoundPage.jsx';
import AppShell from './components/AppShell.jsx';
import QueuePage from './pages/QueuePage.jsx';
import OverviewPage from './pages/OverviewPage.jsx';
import WorkupPage from './consoles/optometrist/WorkupPage.jsx';
import DoctorWorkupPage from './consoles/doctor/DoctorWorkupPage.jsx';
import RxPage from './pages/RxPage.jsx';

function RequireAuth({ children }) {
  const { user, status } = useAuth();
  if (status === 'checking') return <p className="center muted">Loading…</p>;
  if (!user) return <Navigate to="/login" replace />;
  return children;
}

const Protected = ({ children }) => (
  <RequireAuth>
    <AppShell>{children}</AppShell>
  </RequireAuth>
);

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
          <Protected>
            <ConsolePage />
          </Protected>
        }
      />
      <Route path="/queue" element={<Protected><QueuePage /></Protected>} />
      <Route path="/visits/:visitId/overview" element={<Protected><OverviewPage /></Protected>} />
      <Route path="/visits/:visitId/optometry" element={<Protected><WorkupPage /></Protected>} />
      <Route path="/visits/:visitId/doctor" element={<Protected><DoctorWorkupPage /></Protected>} />
      <Route path="/visits/:visitId/rx" element={<Protected><RxPage /></Protected>} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
