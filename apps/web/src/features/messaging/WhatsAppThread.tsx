// apps/web/src/features/messaging/WhatsAppThread.tsx — P3-03. The WhatsApp thread of one customer (or lead, or application): the template messages
// sent, how far each got (sent, delivered, read, or why it did not go), and the customer's replies, oldest first. It reads
// GET /v1/messages?subjectType=&subjectId=&channel=WHATSAPP and shows nothing to a person who may not send messages (the server would refuse).
import { Alert, Box, Button, Chip, CircularProgress, Stack, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import type { MessageRecord } from '@dsa/contracts';
import { apiFetch } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { DetailCard } from '../../ui';
import {
  STEP_LABELS,
  THREAD_EMPTY_TEXT,
  THREAD_FAILED_TEXT,
  buildThread,
  type ThreadItem,
} from './whatsapp-thread';

export type ThreadSubjectType = 'CUSTOMER' | 'LEAD' | 'LOAN_APPLICATION';

export interface WhatsAppThreadViewProps {
  state: 'loading' | 'error' | 'ready';
  items: readonly ThreadItem[];
  onRetry: () => void;
}

/** The thread as it is drawn. Separate from the data fetch so every state can be rendered and checked on its own. */
export function WhatsAppThreadView({ state, items, onRetry }: WhatsAppThreadViewProps) {
  return (
    <DetailCard
      title="WhatsApp"
      subtitle="Template messages sent to this customer and the replies they sent back."
    >
      <Box data-testid="messaging.thread">
        {state === 'loading' && <CircularProgress size={24} data-testid="messaging.thread.loading" />}
        {state === 'error' && (
          <Alert
            severity="error"
            data-testid="messaging.thread.error"
            action={
              <Button color="inherit" size="small" onClick={onRetry} data-testid="messaging.thread.retry">
                Retry
              </Button>
            }
          >
            {THREAD_FAILED_TEXT}
          </Alert>
        )}
        {state === 'ready' && items.length === 0 && (
          <Typography variant="body2" color="text.secondary" data-testid="messaging.thread.empty">
            {THREAD_EMPTY_TEXT}
          </Typography>
        )}
        {state === 'ready' && items.length > 0 && (
          <Stack spacing={1.5}>
            {items.map((item) => (
              <ThreadBubble key={item.id} item={item} />
            ))}
          </Stack>
        )}
      </Box>
    </DetailCard>
  );
}

function ThreadBubble({ item }: { item: ThreadItem }) {
  const when = new Date(item.at).toLocaleString();
  if (item.kind === 'IN') {
    return (
      <Box sx={{ alignSelf: 'flex-start', maxWidth: '80%' }} data-testid={`messaging.thread.item.${item.id}`}>
        <Typography variant="caption" color="text.secondary">
          Customer reply · {when}
        </Typography>
        <Box sx={{ bgcolor: 'grey.100', borderRadius: 2, px: 1.5, py: 1, whiteSpace: 'pre-wrap' }}>
          {item.text}
        </Box>
      </Box>
    );
  }
  return (
    <Box sx={{ alignSelf: 'flex-end', maxWidth: '80%' }} data-testid={`messaging.thread.item.${item.id}`}>
      <Typography variant="caption" color="text.secondary">
        Template message · {when}
      </Typography>
      <Box sx={{ bgcolor: 'primary.50', border: 1, borderColor: 'divider', borderRadius: 2, px: 1.5, py: 1 }}>
        {item.simulated && (
          <Chip size="small" color="warning" label="SIMULATED — NOT SENT" sx={{ mb: 0.5 }} />
        )}
        {item.failure === null ? (
          <Stack
            direction="row"
            spacing={0.5}
            flexWrap="wrap"
            data-testid={`messaging.thread.steps.${item.id}`}
          >
            {item.reached.map((step) => (
              <Chip
                key={step}
                size="small"
                label={STEP_LABELS[step]}
                color={step === item.step ? 'success' : 'default'}
                variant={step === item.step ? 'filled' : 'outlined'}
              />
            ))}
          </Stack>
        ) : (
          <Typography variant="body2" color="error" data-testid={`messaging.thread.failure.${item.id}`}>
            {item.failure}
          </Typography>
        )}
      </Box>
    </Box>
  );
}

export function WhatsAppThread({
  subjectType,
  subjectId,
}: {
  subjectType: ThreadSubjectType;
  subjectId: string;
}) {
  const me = useMe();
  const allowed = hasPermission(me.data, 'message.send');
  const query = useQuery({
    queryKey: ['whatsapp-thread', subjectType, subjectId],
    enabled: allowed && !!subjectId,
    queryFn: async () =>
      (
        await apiFetch<{ data: MessageRecord[] }>('/v1/messages', {
          query: { subjectType, subjectId, channel: 'WHATSAPP', limit: 200 },
        })
      ).data ?? [],
  });
  if (!allowed) return null;
  // A failed read with nothing to show is an error, never an empty thread; a failed refresh keeps what was read.
  const state = query.data ? 'ready' : query.isError ? 'error' : 'loading';
  return (
    <WhatsAppThreadView
      state={state}
      items={buildThread(query.data ?? [])}
      onRetry={() => void query.refetch()}
    />
  );
}
