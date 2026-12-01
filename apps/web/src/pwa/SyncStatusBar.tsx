// P3-02 sync status bar (owner: Dipanshu). Says when the app is offline, how many saved items wait to be sent, and lists the ones the
// API refused, with Retry and Discard. Renders nothing when online with nothing waiting or failed.
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  List,
  ListItem,
  ListItemText,
  Stack,
} from '@mui/material';
import { useState } from 'react';
import type { QueueItem } from './offline-queue';
import { useOfflineQueue } from './useOfflineQueue';

export interface SyncBarView {
  online: boolean;
  syncing: boolean;
  waiting: number;
  failed: QueueItem[];
}

/** The bar's sentence; null when there is nothing to say. Pure, for the tests. */
export function syncBarText(v: SyncBarView): { severity: 'info' | 'warning' | 'error'; text: string } | null {
  const w = v.waiting === 1 ? '1 waiting' : `${v.waiting} waiting`;
  const f = v.failed.length === 1 ? '1 could not be saved' : `${v.failed.length} could not be saved`;
  if (v.failed.length) return { severity: 'error', text: v.waiting ? `${f} · ${w}` : f };
  if (!v.online) return { severity: 'warning', text: v.waiting ? `Offline · ${w} — will send when signal returns` : 'Offline' };
  if (v.waiting) return { severity: 'info', text: v.syncing ? `Sending · ${w}` : w };
  return null;
}

export function SyncStatusBar() {
  const q = useOfflineQueue();
  const [open, setOpen] = useState(false);
  const bar = syncBarText(q);
  if (!q.owner || !bar) return null;
  return (
    <>
      <Alert
        severity={bar.severity}
        sx={{ mb: 2 }}
        data-testid="pwa.syncBar"
        action={
          <Stack direction="row" spacing={1}>
            {q.failed.length > 0 && (
              <Button color="inherit" size="small" onClick={() => setOpen(true)} data-testid="pwa.syncBar.view">
                View
              </Button>
            )}
            {q.online && q.waiting > 0 && (
              <Button color="inherit" size="small" disabled={q.syncing} onClick={() => void q.sync()} data-testid="pwa.syncBar.sync">
                Send now
              </Button>
            )}
          </Stack>
        }
      >
        {bar.text}
      </Alert>
      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>Not saved</DialogTitle>
        <DialogContent>
          <List dense data-testid="pwa.failures">
            {q.failed.map((item) => (
              <ListItem
                key={item.id}
                data-testid={`pwa.failure.${item.id}`}
                secondaryAction={
                  <Box>
                    <Button size="small" onClick={() => void q.retry(item)} data-testid={`pwa.failure.retry.${item.id}`}>
                      Retry
                    </Button>
                    <Button
                      size="small"
                      color="error"
                      onClick={() => void q.discard(item)}
                      data-testid={`pwa.failure.discard.${item.id}`}
                    >
                      Discard
                    </Button>
                  </Box>
                }
              >
                <ListItemText primary={item.label} secondary={item.lastError ?? 'Refused by the server.'} sx={{ pr: 16 }} />
              </ListItem>
            ))}
          </List>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)} data-testid="pwa.failures.close">
            Close
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
