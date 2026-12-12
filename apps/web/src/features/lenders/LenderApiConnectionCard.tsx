// The lender's API connection on /lenders/:id (P4-11, guest work in Dipanshu's lenders feature; API-LAC-001..003). How a case is pushed to this lender's
// partner API and how its words for a status map to ours. A lender with no connection says so; a failed read is an error with a Retry button, never an
// empty card. Reading needs integration.read (or manage); saving and testing need integration.manage. Nothing secret is ever shown or typed here: the
// credential is a vault reference and the webhook secret stays in the vault.
//   ConnectionCardView      what is drawn, from plain props (tested by rendering to a string)
//   LenderApiConnectionCard loads the connection, runs the test and the save, and keeps the screen in step with the API
//   ConnectionDialog        the form
import type { LenderApiConnectionResource, LenderApiTestResult } from '@dsa/contracts';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CardHeader,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  IconButton,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { errorText, newIdempotencyKey } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { readConfig } from '../../config';
import {
  PROVIDERS,
  STATUS_LABELS,
  STATUS_OPTIONS,
  canManage,
  canRead,
  connectionProblem,
  draftFrom,
  syncFailed,
  syncLine,
  testSummary,
  toPutBody,
  webhookUrl,
  type ConnectionDraft,
} from './lender-api';
import {
  loadLenderApiConnection,
  saveLenderApiConnection,
  testLenderApiConnection,
} from './lender-api-client';

export type CardState = 'LOADING' | 'ERROR' | 'EMPTY' | 'LOADED';

export interface ConnectionCardViewProps {
  state: CardState;
  resource: LenderApiConnectionResource | null;
  error: string | null;
  mayManage: boolean;
  testing: boolean;
  testResult: LenderApiTestResult | null;
  testError: string | null;
  /** The address of this API, so the webhook can be given to the lender in full. */
  apiBase: string;
  onEdit: () => void;
  onTest: () => void;
  onRetry: () => void;
}

export function ConnectionCardView(props: ConnectionCardViewProps) {
  const {
    state,
    resource,
    error,
    mayManage,
    testing,
    testResult,
    testError,
    apiBase,
    onEdit,
    onTest,
    onRetry,
  } = props;
  const entries = resource ? Object.entries(resource.statusMap) : [];
  return (
    <Card sx={{ mb: 4 }} data-testid="lenderApi.card">
      <CardHeader
        title={
          <Typography variant="h6" fontWeight={700}>
            Banking partner API connection
          </Typography>
        }
        subheader="Push a submitted case to this banking partner's partner API and receive its status updates, so nobody re-types a bank's sheet."
        action={
          <Stack direction="row" spacing={1}>
            {mayManage && resource && (
              <Button
                size="small"
                variant="outlined"
                disabled={testing}
                onClick={onTest}
                data-testid="lenderApi.test"
              >
                {testing ? 'Testing…' : 'Test connection'}
              </Button>
            )}
            {mayManage && (state === 'LOADED' || state === 'EMPTY') && (
              <Button size="small" variant="contained" onClick={onEdit} data-testid="lenderApi.edit">
                {resource ? 'Edit connection' : 'Add connection'}
              </Button>
            )}
          </Stack>
        }
      />
      <Divider />
      <CardContent>
        {state === 'LOADING' && <Typography variant="body2">Loading…</Typography>}
        {state === 'ERROR' && (
          <Alert
            severity="error"
            data-testid="lenderApi.error"
            action={
              <Button color="inherit" size="small" onClick={onRetry} data-testid="lenderApi.retry">
                Retry
              </Button>
            }
          >
            {error ?? 'The connection could not be read.'}
          </Alert>
        )}
        {state === 'EMPTY' && (
          <Alert severity="info" data-testid="lenderApi.empty">
            This banking partner has no API connection. Cases are submitted by hand, and their status is entered by a
            person or imported from the banking partner's sheet.
          </Alert>
        )}
        {state === 'LOADED' && resource && (
          <Stack spacing={2}>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <Chip
                size="small"
                color={resource.active ? 'success' : 'default'}
                label={resource.active ? 'Active' : 'Switched off'}
                data-testid="lenderApi.status"
              />
              <Chip
                size="small"
                variant="outlined"
                label={PROVIDERS.find((p) => p.id === resource.provider)?.label ?? resource.provider}
                data-testid="lenderApi.provider"
              />
              <Chip
                size="small"
                variant="outlined"
                label={resource.environment === 'PRODUCTION' ? 'Production' : 'Sandbox'}
                data-testid="lenderApi.environment"
              />
            </Stack>
            <Typography
              variant="body2"
              color={syncFailed(resource) ? 'error' : 'text.secondary'}
              data-testid="lenderApi.last-sync"
            >
              {syncLine(resource)}
            </Typography>
            <Box>
              <Typography variant="caption" color="text.secondary">
                Banking partner API address
              </Typography>
              <Typography variant="body2" sx={{ fontFamily: 'monospace' }} data-testid="lenderApi.endpoint">
                {resource.config.apiEndpoint ?? 'Not set'}
              </Typography>
            </Box>
            <Box>
              <Typography variant="caption" color="text.secondary">
                Give the banking partner this address for its status updates (it signs each call with the secret you
                keep in the vault)
              </Typography>
              <Typography
                variant="body2"
                sx={{ fontFamily: 'monospace', wordBreak: 'break-all' }}
                data-testid="lenderApi.webhook"
              >
                {webhookUrl(apiBase, resource.webhookPath)}
              </Typography>
            </Box>
            <Box data-testid="lenderApi.map">
              <Typography variant="caption" color="text.secondary">
                What the banking partner's words mean
              </Typography>
              {entries.length === 0 ? (
                <Typography variant="body2" data-testid="lenderApi.map-empty">
                  No status words yet. The connection cannot be switched on without them.
                </Typography>
              ) : (
                <Stack spacing={0.5} sx={{ mt: 0.5 }}>
                  {entries.map(([word, status]) => (
                    <Stack key={word} direction="row" spacing={1} data-testid={`lenderApi.map-row.${word}`}>
                      <Typography variant="body2" sx={{ minWidth: 160 }}>
                        {word}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        → {STATUS_LABELS[status]}
                      </Typography>
                    </Stack>
                  ))}
                </Stack>
              )}
            </Box>
            {testResult && (
              <Alert
                severity={testResult.healthy ? 'success' : 'warning'}
                data-testid="lenderApi.test-result"
              >
                {testSummary(testResult)}
              </Alert>
            )}
            {testError && (
              <Alert severity="error" data-testid="lenderApi.test-error">
                {testError}
              </Alert>
            )}
          </Stack>
        )}
      </CardContent>
    </Card>
  );
}

export function LenderApiConnectionCard({ lenderId }: { lenderId: string }) {
  const me = useMe();
  const qc = useQueryClient();
  const can = (code: string) => hasPermission(me.data, code);
  const allowed = canRead(can);
  const key = ['lender-api-connection', lenderId];
  const query = useQuery({
    queryKey: key,
    queryFn: () => loadLenderApiConnection(lenderId),
    enabled: allowed,
  });
  const [editing, setEditing] = useState(false);
  const [testResult, setTestResult] = useState<LenderApiTestResult | null>(null);
  const testKey = useRef(newIdempotencyKey());
  const test = useMutation({
    meta: { handled: true },
    mutationFn: () => testLenderApiConnection(lenderId, testKey.current),
    onSuccess: (r) => {
      testKey.current = newIdempotencyKey();
      setTestResult(r);
      qc.invalidateQueries({ queryKey: key });
    },
  });
  if (!allowed) return null;

  const resource = query.data?.resource ?? null;
  const config = readConfig();
  const state: CardState = query.isLoading
    ? 'LOADING'
    : query.isError
      ? 'ERROR'
      : resource
        ? 'LOADED'
        : 'EMPTY';
  return (
    <>
      <ConnectionCardView
        state={state}
        resource={resource}
        error={query.error ? errorText(query.error) : null}
        mayManage={canManage(can)}
        testing={test.isPending}
        testResult={testResult}
        testError={test.isError ? errorText(test.error) : null}
        apiBase={config.success ? config.data.VITE_API_BASE_URL : ''}
        onEdit={() => setEditing(true)}
        onTest={() => {
          setTestResult(null);
          test.mutate();
        }}
        onRetry={() => void query.refetch()}
      />
      {editing && (
        <ConnectionDialog
          lenderId={lenderId}
          tenantId={me.data?.tenantId ?? ''}
          resource={resource}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            qc.invalidateQueries({ queryKey: key });
          }}
        />
      )}
    </>
  );
}

export function ConnectionDialog({
  lenderId,
  tenantId,
  resource,
  onClose,
  onSaved,
}: {
  lenderId: string;
  tenantId: string;
  resource: LenderApiConnectionResource | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState<ConnectionDraft>(() => draftFrom(resource, tenantId));
  const problem = connectionProblem(draft, tenantId);
  const save = useMutation({
    meta: { successMessage: 'Banking partner API connection saved.' },
    mutationFn: () => saveLenderApiConnection(lenderId, toPutBody(draft), resource ? resource.version : null),
    onSuccess: onSaved,
  });
  const set = <K extends keyof ConnectionDraft>(k: K, v: ConnectionDraft[K]) =>
    setDraft((d) => ({ ...d, [k]: v }));
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{resource ? 'Edit the banking partner API connection' : 'Add a banking partner API connection'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Stack direction="row" spacing={2}>
            <TextField
              select
              label="Provider"
              value={draft.provider}
              onChange={(e) => set('provider', e.target.value)}
              fullWidth
              inputProps={{ 'data-testid': 'lenderApi.dialog.provider' }}
            >
              {PROVIDERS.map((p) => (
                <MenuItem key={p.id} value={p.id}>
                  {p.label}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              label="Environment"
              value={draft.environment}
              disabled={!!resource}
              onChange={(e) => {
                const environment = e.target.value as ConnectionDraft['environment'];
                setDraft((d) => ({
                  ...d,
                  environment,
                  credentialsRef: d.credentialsRef.replace(
                    /\/(sandbox|production)\//,
                    `/${environment.toLowerCase()}/`,
                  ),
                }));
              }}
              fullWidth
              helperText={
                resource ? 'A connection is per environment; add another for the other one.' : undefined
              }
              inputProps={{ 'data-testid': 'lenderApi.dialog.environment' }}
            >
              <MenuItem value="SANDBOX">Sandbox</MenuItem>
              <MenuItem value="PRODUCTION">Production</MenuItem>
            </TextField>
          </Stack>
          <TextField
            label="Credential reference (vault)"
            value={draft.credentialsRef}
            onChange={(e) => set('credentialsRef', e.target.value)}
            helperText="A reference into the vault, never the key itself. The vault holds apiKey (to call the banking partner) and apiSecret (to check its signed updates)."
            inputProps={{ 'data-testid': 'lenderApi.dialog.credentials' }}
          />
          <TextField
            label="Banking partner API address (https)"
            value={draft.apiEndpoint}
            onChange={(e) => set('apiEndpoint', e.target.value)}
            inputProps={{ 'data-testid': 'lenderApi.dialog.endpoint' }}
          />
          <Stack direction="row" spacing={2}>
            <TextField
              label="Timeout (ms, optional)"
              value={draft.timeoutMs}
              onChange={(e) => set('timeoutMs', e.target.value)}
              fullWidth
              inputProps={{ 'data-testid': 'lenderApi.dialog.timeout' }}
            />
            <TextField
              label="Ask about open cases every (minutes, optional)"
              value={draft.pollIntervalMinutes}
              onChange={(e) => set('pollIntervalMinutes', e.target.value)}
              fullWidth
              inputProps={{ 'data-testid': 'lenderApi.dialog.poll' }}
            />
          </Stack>
          <Box>
            <Typography variant="subtitle2" gutterBottom>
              What the banking partner's words mean
            </Typography>
            <Stack spacing={1}>
              {draft.rows.map((row, i) => (
                <Stack
                  key={i}
                  direction="row"
                  spacing={1}
                  alignItems="center"
                  data-testid={`lenderApi.dialog.row.${i}`}
                >
                  <TextField
                    size="small"
                    label="Banking partner's word"
                    value={row.word}
                    onChange={(e) =>
                      set(
                        'rows',
                        draft.rows.map((r, j) => (j === i ? { ...r, word: e.target.value } : r)),
                      )
                    }
                    inputProps={{ 'data-testid': `lenderApi.dialog.word.${i}` }}
                  />
                  <TextField
                    select
                    size="small"
                    label="Means"
                    value={row.status}
                    onChange={(e) =>
                      set(
                        'rows',
                        draft.rows.map((r, j) =>
                          j === i ? { ...r, status: e.target.value as typeof row.status } : r,
                        ),
                      )
                    }
                    sx={{ minWidth: 220 }}
                    inputProps={{ 'data-testid': `lenderApi.dialog.status.${i}` }}
                  >
                    {STATUS_OPTIONS.map((o) => (
                      <MenuItem key={o.value} value={o.value}>
                        {o.label}
                      </MenuItem>
                    ))}
                  </TextField>
                  <IconButton
                    aria-label="Remove this word"
                    size="small"
                    onClick={() =>
                      set(
                        'rows',
                        draft.rows.filter((_, j) => j !== i),
                      )
                    }
                    data-testid={`lenderApi.dialog.remove.${i}`}
                  >
                    ✕
                  </IconButton>
                </Stack>
              ))}
              <Box>
                <Button
                  size="small"
                  onClick={() => set('rows', [...draft.rows, { word: '', status: '' }])}
                  data-testid="lenderApi.dialog.add-row"
                >
                  Add a word
                </Button>
              </Box>
            </Stack>
          </Box>
          <FormControlLabel
            control={
              <Switch
                checked={draft.active}
                onChange={(e) => set('active', e.target.checked)}
                inputProps={{ 'data-testid': 'lenderApi.dialog.active' } as never}
              />
            }
            label="Switched on (cases submitted by the API channel are pushed, and its updates are accepted)"
          />
          {problem && (
            <Alert severity="warning" data-testid="lenderApi.dialog.problem">
              {problem}
            </Alert>
          )}
          {save.isError && (
            <Alert severity="error" data-testid="lenderApi.dialog.error">
              {errorText(save.error)}
            </Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} data-testid="lenderApi.dialog.cancel">
          Cancel
        </Button>
        <Button
          variant="contained"
          disabled={!!problem || save.isPending}
          onClick={() => save.mutate()}
          data-testid="lenderApi.dialog.save"
        >
          {save.isPending ? 'Saving…' : 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
