// Statement mapping on /lenders/:id (owner: Devyani; task P2-02, API-REC-020/021). Which column of this lender's
// monthly remittance file holds what, the format it writes dates in, and how it writes a reversal.
//
// Without a mapping the file is read by guessing: the parser looks for one of the words "loan", "account",
// "customer", "commission" or "disburs" in the header row and infers the rest. That is why the card says plainly
// when nothing is stated — a lender in that state reconciles on a guess, and nobody would otherwise know.
//
// Reading and saving both need finance.reconcile, the same permission the API checks, so the card is not shown to
// someone whose save would come back 403.
import {
  NEGATIVE_NOTATIONS,
  STATEMENT_DATE_FORMATS,
  STATEMENT_TARGET_FIELDS,
  type LenderStatementMappingResponse,
  type NegativeNotation,
  type StatementDateFormat,
} from '@dsa/contracts';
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
  MenuItem,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type InputHTMLAttributes } from 'react';
import { ApiError, apiFetch, errorText } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import {
  FIELD_LABELS,
  emptyFieldMap,
  isRequiredField,
  mapError,
  toColumnMap,
  toFieldMap,
  type FieldMap,
} from './statement-mapping';

const NOTATION_LABELS: Record<NegativeNotation, string> = {
  MINUS: 'Minus sign  −1,234.00',
  BRACKETS: 'Brackets  (1,234.00)',
};

export function LenderStatementMappingCard({ lenderId }: { lenderId: string }) {
  const me = useMe();
  const canReconcile = hasPermission(me.data, 'finance.reconcile');
  const path = `/v1/lenders/${lenderId}/statement-mapping`;
  const mapping = useQuery({
    queryKey: [path],
    queryFn: async () => {
      try {
        return await apiFetch<LenderStatementMappingResponse>(path);
      } catch (err) {
        // A lender with no mapping is a 404 by design, not a failure: it is the state most lenders start in.
        if (err instanceof ApiError && err.httpStatus === 404) return null;
        throw err;
      }
    },
    enabled: canReconcile,
  });
  const [editing, setEditing] = useState(false);

  if (!canReconcile) return null;
  const m = mapping.data ?? null;

  return (
    <Card sx={{ mb: 4 }} data-testid="lenderStatementMapping.card">
      <CardHeader
        title={
          <Typography variant="h6" fontWeight={700}>
            Remittance statement format
          </Typography>
        }
        subheader="How this banking partner's monthly payout statement is read: which column holds what, its date format, and how it writes a reversal."
        action={
          !mapping.isPending && (
            <Button
              variant={m ? 'outlined' : 'contained'}
              size="small"
              onClick={() => setEditing(true)}
              data-testid="lenderStatementMapping.edit"
            >
              {m ? 'Edit format' : 'State the format'}
            </Button>
          )
        }
      />
      <Divider />
      <CardContent>
        {mapping.error ? <Alert severity="error">{errorText(mapping.error)}</Alert> : null}
        {!mapping.isPending && !m ? (
          <Alert severity="warning" data-testid="lenderStatementMapping.none">
            No format stated. This banking partner&apos;s statements are read by guessing the column headings, so a
            file worded differently can be read wrongly without raising an error. State the format once and
            the guessing stops.
          </Alert>
        ) : null}
        {m ? (
          <Stack spacing={2}>
            <Box>
              <Typography variant="caption" color="text.secondary">
                Columns
              </Typography>
              <Stack
                direction="row"
                spacing={1}
                flexWrap="wrap"
                useFlexGap
                sx={{ mt: 0.5 }}
                data-testid="lenderStatementMapping.columns"
              >
                {Object.entries(m.columnMap).map(([header, field]) => (
                  <Chip key={header} size="small" label={`${FIELD_LABELS[field]} → ${header}`} />
                ))}
              </Stack>
            </Box>
            <Stack direction="row" spacing={4} flexWrap="wrap" useFlexGap>
              <Box>
                <Typography variant="caption" color="text.secondary">
                  Date format
                </Typography>
                <Typography variant="body2" data-testid="lenderStatementMapping.dateFormat">
                  {m.dateFormat}
                </Typography>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">
                  Reversals written as
                </Typography>
                <Typography variant="body2" data-testid="lenderStatementMapping.notation">
                  {NOTATION_LABELS[m.negativeNotation]}
                </Typography>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">
                  Header row
                </Typography>
                <Typography variant="body2">{m.hasHeaderRow ? 'Yes' : 'No — column numbers'}</Typography>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">
                  Sheet
                </Typography>
                <Typography variant="body2">{m.sheetName ?? 'First'}</Typography>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">
                  Version
                </Typography>
                <Typography variant="body2" data-testid="lenderStatementMapping.version">
                  {m.version}
                </Typography>
              </Box>
            </Stack>
          </Stack>
        ) : null}
      </CardContent>
      {editing ? <StatementMappingDialog path={path} existing={m} onClose={() => setEditing(false)} /> : null}
    </Card>
  );
}

function StatementMappingDialog({
  path,
  existing,
  onClose,
}: {
  path: string;
  existing: LenderStatementMappingResponse | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [fields, setFields] = useState<FieldMap>(existing ? toFieldMap(existing.columnMap) : emptyFieldMap());
  const [dateFormat, setDateFormat] = useState<StatementDateFormat>(existing?.dateFormat ?? 'DD-MM-YYYY');
  const [notation, setNotation] = useState<NegativeNotation>(existing?.negativeNotation ?? 'MINUS');
  const [hasHeaderRow, setHasHeaderRow] = useState<boolean>(existing?.hasHeaderRow ?? true);
  const [sheetName, setSheetName] = useState<string>(existing?.sheetName ?? '');

  const save = useMutation({
    meta: { handled: true },
    mutationFn: () =>
      apiFetch<LenderStatementMappingResponse>(path, {
        method: 'PUT',
        // The first save of a lender's format has no version to match, so If-Match is sent only once one exists.
        ...(existing ? { version: existing.lockVersion } : {}),
        body: {
          columnMap: toColumnMap(fields),
          dateFormat,
          negativeNotation: notation,
          hasHeaderRow,
          sheetName: sheetName.trim() || null,
        },
      }),
    onSuccess: (saved) => {
      qc.setQueryData([path], saved);
      onClose();
    },
  });

  const error = mapError(fields);
  const set = (field: keyof FieldMap, value: string) => setFields((prev) => ({ ...prev, [field]: value }));

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{existing ? 'Statement format' : 'State the statement format'}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            Copy each heading exactly as the banking partner writes it in the file. Capitals and extra spaces do not
            matter. With no header row, give the column number instead, counting from 1.
          </Typography>
          {STATEMENT_TARGET_FIELDS.map((field) => (
            <TextField
              key={field}
              size="small"
              required={isRequiredField(field)}
              label={FIELD_LABELS[field]}
              value={fields[field]}
              onChange={(e) => set(field, e.target.value)}
              helperText={
                isRequiredField(field) ? undefined : 'Optional — leave empty if the file has no such column.'
              }
              inputProps={{ 'data-testid': `lenderStatementMapping.field.${field}` }}
            />
          ))}
          <TextField
            select
            size="small"
            label="Date format"
            value={dateFormat}
            onChange={(e) => setDateFormat(e.target.value as StatementDateFormat)}
            helperText="Stated, never guessed: a day-first date read month-first is a valid but wrong date on twelve days of every month."
            inputProps={{ 'data-testid': 'lenderStatementMapping.dateFormatInput' }}
          >
            {STATEMENT_DATE_FORMATS.map((f) => (
              <MenuItem key={f} value={f}>
                {f}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            size="small"
            label="Reversals written as"
            value={notation}
            onChange={(e) => setNotation(e.target.value as NegativeNotation)}
            helperText="A clawback arrives as a negative line. Read the wrong way, money taken back looks like money received."
            inputProps={{ 'data-testid': 'lenderStatementMapping.notationInput' }}
          >
            {NEGATIVE_NOTATIONS.map((n) => (
              <MenuItem key={n} value={n}>
                {NOTATION_LABELS[n]}
              </MenuItem>
            ))}
          </TextField>
          <FormControlLabel
            control={
              <Switch
                checked={hasHeaderRow}
                onChange={(e) => setHasHeaderRow(e.target.checked)}
                // Switch types inputProps strictly; the journey needs a handle on the checkbox itself.
                inputProps={
                  {
                    'data-testid': 'lenderStatementMapping.hasHeaderRow',
                  } as InputHTMLAttributes<HTMLInputElement>
                }
              />
            }
            label="The file starts with a header row"
          />
          <TextField
            size="small"
            label="Sheet name"
            value={sheetName}
            onChange={(e) => setSheetName(e.target.value)}
            helperText="Which sheet of a workbook holds the statement. Leave empty for the first."
            inputProps={{ 'data-testid': 'lenderStatementMapping.sheetName' }}
          />
          {error ? (
            <Alert severity="warning" data-testid="lenderStatementMapping.error">
              {error}
            </Alert>
          ) : null}
          {save.error ? <Alert severity="error">{errorText(save.error)}</Alert> : null}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="contained"
          disabled={!!error || save.isPending}
          onClick={() => save.mutate()}
          data-testid="lenderStatementMapping.save"
        >
          Save
        </Button>
      </DialogActions>
    </Dialog>
  );
}
