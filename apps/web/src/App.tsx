// App root (owner: Dev 1). Server state goes through TanStack Query only; there is no global store.
// supabase-js is used for auth.* only; all data comes from the Express API (Contracts §14).
import { CssBaseline, ThemeProvider } from '@mui/material';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createBrowserRouter } from 'react-router-dom';
import { AuthProvider } from './auth/AuthProvider';
import { HandoverCurtain } from './auth/HandoverCurtain';
import { readConfig } from './config';
import { routes } from './routes';
import { ConfigError } from './shell/ConfigError';
import { createQueryClient } from './shell/queryClient';
import { theme } from './shell/theme';
import { ToastProvider } from './shell/toast';

const queryClient = createQueryClient();
const router = createBrowserRouter(routes, {
  future: {
    v7_relativeSplatPath: true,
  },
});

export function App() {
  const config = readConfig();
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      {config.success ? (
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <ToastProvider>
              <RouterProvider router={router} future={{ v7_startTransition: true }} />
            </ToastProvider>
          </AuthProvider>
        </QueryClientProvider>
      ) : (
        <ConfigError variables={config.error.issues.map((i) => i.path.join('.'))} />
      )}
      {/* Outside the router, so it survives the change from the sign-in page to the dashboard. */}
      <HandoverCurtain />
    </ThemeProvider>
  );
}
