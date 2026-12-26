import { Navigate, Route, Routes } from 'react-router-dom';
import { AppLayout } from '@/components/layout';
import { ProtectedRoute, ErrorBoundary, NotFound } from '@/components/common';
import { WorkspaceProviders } from './WorkspaceProviders';
import { LoginPage } from '@/features/auth';
import { WorkspacePage } from '@/features/workspace';
import { LEGACY_MODE_ROUTES, ROUTES } from '@/constants';

/**
 * Route table. `WorkspaceProvider` wraps only the authenticated section — the
 * document/selection state it holds has no reason to exist before sign-in and
 * would otherwise fetch `/documents` against a logged-out session.
 *
 * Facts/Timeline/Compare/Study used to be their own routes; they are now modes
 * inside `WorkspacePage`, switched without navigation. The old paths redirect
 * to `chat` so any bookmarks or links made before that change still resolve.
 */
export function AppRouter() {
  return (
    <Routes>
      <Route path={ROUTES.login} element={<LoginPage />} />

      <Route
        element={
          <ProtectedRoute>
            <WorkspaceProviders>
              <AppLayout />
            </WorkspaceProviders>
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to={ROUTES.chat} replace />} />
        <Route
          path={ROUTES.chat}
          element={
            <ErrorBoundary resetKey={ROUTES.chat}>
              <WorkspacePage />
            </ErrorBoundary>
          }
        />
        {LEGACY_MODE_ROUTES.map((path) => (
          <Route key={path} path={path} element={<Navigate to={ROUTES.chat} replace />} />
        ))}
      </Route>

      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
