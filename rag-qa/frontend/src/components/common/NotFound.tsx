import { useNavigate } from 'react-router-dom';
import { EmptyState } from '@/components/ui';
import { ROUTES } from '@/constants';

export function NotFound() {
  const navigate = useNavigate();
  return (
    <EmptyState
      icon="search"
      title="Page not found"
      description="That address does not match any part of the application."
      action={{ label: 'Back to chat', onClick: () => navigate(ROUTES.chat) }}
    />
  );
}
