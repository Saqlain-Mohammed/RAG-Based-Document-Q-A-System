import { Navigate, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { LoadingState } from '@/components/ui';
import { ROUTES } from '@/constants';

/**
 * Gates authenticated routes.
 *
 * Waiting for `initializing` matters: without it, a page refresh would bounce a
 * signed-in user to /login for the moment before the session probe resolves.
 * The attempted location is preserved so they land where they meant to go.
 */
export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, initializing } = useAuth();
  const location = useLocation();

  if (initializing) return <LoadingState label="Restoring your session…" />;
  if (!user) return <Navigate to={ROUTES.login} state={{ from: location }} replace />;
  return <>{children}</>;
}
