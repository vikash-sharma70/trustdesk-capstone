import { Navigate, Route, Routes, useLocation } from 'react-router';
import { useAuth } from './auth/AuthContext';
import { Layout } from './components/Layout';
import { Spinner } from './components/ui';
import { ActionsPage } from './pages/ActionsPage';
import { EvalsPage } from './pages/EvalsPage';
import { KnowledgePage } from './pages/KnowledgePage';
import { LoginPage } from './pages/LoginPage';
import { RunPage } from './pages/RunPage';
import { TicketDetailPage } from './pages/TicketDetailPage';
import { TicketsPage } from './pages/TicketsPage';

function RequireAuth() {
  const { user, restoring } = useAuth();
  const location = useLocation();
  if (restoring) return <Spinner label="Restoring session…" />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <Layout />;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<RequireAuth />}>
        <Route path="/" element={<Navigate to="/tickets" replace />} />
        <Route path="/tickets" element={<TicketsPage />} />
        <Route path="/tickets/:ticketId" element={<TicketDetailPage />} />
        <Route path="/actions" element={<ActionsPage />} />
        <Route path="/knowledge" element={<KnowledgePage />} />
        <Route path="/evals" element={<EvalsPage />} />
        <Route path="/evals/:evalRunId" element={<EvalsPage />} />
        <Route path="/runs/:runId" element={<RunPage />} />
        <Route path="*" element={<p className="empty">Page not found.</p>} />
      </Route>
    </Routes>
  );
}
