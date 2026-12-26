import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from '@/hooks/useAuth';
import { ToastProvider } from '@/hooks/useToast';
import { ThemeProvider } from '@/hooks/useTheme';
import { ToastViewport } from '@/components/ui';
import { AppRouter } from '@/routes/AppRouter';

/** Provider order: Theme and Toast have no dependencies and go outermost; Auth
 *  may want to notify on session expiry, so it sits inside Toast; the router
 *  needs both above it. */
export function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <BrowserRouter>
            <AppRouter />
          </BrowserRouter>
        </AuthProvider>
        <ToastViewport />
      </ToastProvider>
    </ThemeProvider>
  );
}
