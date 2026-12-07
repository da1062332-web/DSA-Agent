// P3-02 sync status bar (owner: Dipanshu). Says when the app is offline and how many saved items wait to be sent, and lists them:
// a lead that was refused or has never left the phone can be edited, such an item can be deleted (after a confirmation), and a
// refused one retried. An item that may already be on the server is locked. Renders nothing when online with nothing saved.
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  List,
  ListItem,
  ListItemText,
  Stack,
} from '@mui/material';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { canChange, type QueueItem } from './offline-queue';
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
  if (!v.online)
    return {
      severity: 'warning',
      text: v.waiting ? `Offline · ${w} — will send when signal returns` : 'Offline',
    };
  if (v.waiting) return { severity: 'info', text: v.syncing ? `Sending · ${w}` : w };
  return null;
}

/** What the list says under one saved item. Pure, for the tests. */
export function itemStatusText(item: QueueItem): string {
  if (item.status === 'FAILED') return item.lastError ?? 'Refused by the server.';
  return canChange(item)
    ? 'Not sent yet.'
    : 'Sent, waiting for the server to answer. It cannot be changed until then, so it is not saved twice.';
}

/** `onEdit` is given by field mode; elsewhere Edit opens field mode on that item. */
export function SyncStatusBar({ onEdit }: { onEdit?: (item: QueueItem) => void }) {
  const q = useOfflineQueue();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState<QueueItem | null>(null);
  const empty = q.items.length === 0;
  useEffect(() => {
    if (empty) setOpen(false);
  }, [empty]);
  const bar = syncBarText(q);
  if (!q.owner || !bar) return null;
  const startEdit = (item: QueueItem) => {
    setOpen(false);
    if (onEdit) onEdit(item);
    else navigate('/field', { state: { editItemId: item.id } });
  };
  const linked = deleting ? q.items.filter((i) => i.dependsOn === deleting.id).length : 0;
  return (
    <>
      <Alert
        severity={bar.severity}
        sx={{ mb: 2 }}
        data-testid="pwa.syncBar"
        action={
          <Stack direction="row" spacing={1}>
            {!empty && (
              <Button
                color="inherit"
                size="small"
                onClick={() => setOpen(true)}
                data-testid="pwa.syncBar.view"
              >
                View
              </Button>
            )}
            {q.online && q.waiting > 0 && (
              <Button
                color="inherit"
                size="small"
                disabled={q.syncing}
                onClick={() => void q.sync()}
                data-testid="pwa.syncBar.sync"
              >
                Send now
              </Button>
            )}
          </Stack>
        }
      >
        {bar.text}
      </Alert>
      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>Saved on this phone</DialogTitle>
        <DialogContent>
          <List dense data-testid="pwa.failures">
            {q.items.map((item) => (
              <ListItem
                key={item.id}
                data-testid={`pwa.failure.${item.id}`}
                disableGutters
                sx={{ display: 'block' }}
              >
                <ListItemText primary={item.label} secondary={itemStatusText(item)} />
                <Box sx={{ display: 'flex', gap: 1 }}>
                  {item.kind === 'LEAD' && canChange(item) && (
                    <Button
                      size="small"
                      onClick={() => startEdit(item)}
                      data-testid={`pwa.item.edit.${item.id}`}
                    >
                      Edit
                    </Button>
                  )}
                  {item.status === 'FAILED' && (
                    <Button
                      size="small"
                      onClick={() => void q.retry(item)}
                      data-testid={`pwa.failure.retry.${item.id}`}
                    >
                      Retry
                    </Button>
                  )}
                  {canChange(item) && (
                    <Button
                      size="small"
                      color="error"
                      onClick={() => setDeleting(item)}
                      data-testid={`pwa.failure.discard.${item.id}`}
                    >
                      Delete
                    </Button>
                  )}
                </Box>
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
      <Dialog open={!!deleting} onClose={() => setDeleting(null)} fullWidth maxWidth="xs">
        <DialogTitle>Delete this from the phone?</DialogTitle>
        <DialogContent>
          <DialogContentText data-testid="pwa.delete.text">
            {deleting?.label}
            {linked === 1 && ', and the 1 activity saved for it'}
            {linked > 1 && `, and the ${linked} activities saved for it`}. It has not been saved in the CRM
            and cannot be brought back.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleting(null)} data-testid="pwa.delete.cancel">
            Keep it
          </Button>
          <Button
            color="error"
            variant="contained"
            onClick={() => {
              if (deleting) void q.discard(deleting);
              setDeleting(null);
            }}
            data-testid="pwa.delete.confirm"
          >
            Delete
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
