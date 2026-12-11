// Toast messages (owner: Dev 1). One provider for the whole app, using the same MUI Alert styles as the inline messages,
// so a toast looks like the rest of the UI. Toasts confirm an action or report a failure; field-level problems stay
// next to the field they belong to.
import { Alert, Snackbar, type AlertColor } from '@mui/material';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

interface Toast {
  id: number;
  message: string;
  severity: AlertColor;
}

export interface ToastApi {
  success(message: string): void;
  error(message: string): void;
  info(message: string): void;
  warning(message: string): void;
}

const ToastContext = createContext<ToastApi | null>(null);

/** Lets code outside React (the query client's mutation cache) raise a toast through the mounted provider. */
let bridge: ToastApi | null = null;
export const toastBridge = {
  success: (m: string) => bridge?.success(m),
  error: (m: string) => bridge?.error(m),
};

/** How long a toast stays: errors stay longer so they can be read. */
const DURATION_MS: Record<AlertColor, number> = { success: 4000, info: 4000, warning: 6000, error: 8000 };

export function ToastProvider({ children }: { children: ReactNode }) {
  const [queue, setQueue] = useState<Toast[]>([]);
  const current = queue[0];

  const push = useCallback((severity: AlertColor, message: string) => {
    setQueue((q) => [...q, { id: Date.now() + Math.random(), message, severity }]);
  }, []);
  const dismiss = useCallback(() => setQueue((q) => q.slice(1)), []);

  // The toast closes on its own timer. MUI's autoHideDuration pauses while focus or the mouse is inside the toast and while the
  // window is in the background, and resumes only when that ends: after a dialog closed, focus could stay in the toast and it
  // never went away. Each toast has its own timer (keyed by id), so a new one in the queue gets its full time.
  useEffect(() => {
    if (!current) return undefined;
    const id = current.id;
    const timer = setTimeout(
      () => setQueue((q) => (q[0]?.id === id ? q.slice(1) : q)),
      DURATION_MS[current.severity],
    );
    return () => clearTimeout(timer);
  }, [current]);

  const api = useMemo<ToastApi>(
    () => ({
      success: (m) => push('success', m),
      error: (m) => push('error', m),
      info: (m) => push('info', m),
      warning: (m) => push('warning', m),
    }),
    [push],
  );

  useEffect(() => {
    bridge = api;
    return () => {
      if (bridge === api) bridge = null;
    };
  }, [api]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <Snackbar
        key={current?.id}
        open={!!current}
        autoHideDuration={null}
        onClose={(_e, reason) => {
          if (reason !== 'clickaway') dismiss();
        }}
        // DEF-R11-10: top centre, just under the app bar. Bottom-right sat on top of every form's primary button (Create Lead, Save),
        // so a click meant for the button landed on the toast until it was closed.
        anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
        sx={{ top: { xs: 64, sm: 72 } }}
      >
        {current ? (
          <Alert
            onClose={dismiss}
            severity={current.severity}
            variant="filled"
            sx={{ width: '100%', minWidth: 300 }}
            data-testid={`toast.${current.severity}`}
          >
            {current.message}
          </Alert>
        ) : undefined}
      </Snackbar>
    </ToastContext.Provider>
  );
}

/** Outside a provider (unit tests that render one screen) the toast is a no-op rather than a crash. */
const NOOP: ToastApi = { success() {}, error() {}, info() {}, warning() {} };

export function useToast(): ToastApi {
  return useContext(ToastContext) ?? NOOP;
}
