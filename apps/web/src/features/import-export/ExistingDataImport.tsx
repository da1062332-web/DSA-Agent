// F-02 import of a DSA's existing data: partners, applications, lender cases and opening payout balances. Download the template,
// upload the filled file, preview (every row checked, nothing written, an error per row), commit, and, for the DSA owner, undo within
// 24 hours. Imported records are history: nothing is sent to anyone.
import React, { useState } from 'react';
import {
  IMPORT_TEMPLATES,
  type ImportBatch,
  type ImportPreviewResponse,
  type MigrationImportTarget,
} from '@dsa/contracts';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { apiFetch, errorText } from '../../api/client';
import { useCan } from '../../shell/Can';
import { useCommitImport, useCreateImport, useRollbackImport } from './api';
import {
  EXISTING_DATA_TARGETS,
  templateCsv,
  templateFilename,
  undoOpen,
  undoSummary,
} from './existing-data-model';

function downloadTemplate(target: MigrationImportTarget) {
  const url = URL.createObjectURL(new Blob([templateCsv(target)], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = templateFilename(target);
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function ExistingDataImport() {
  const [target, setTarget] = useState<MigrationImportTarget>('CONNECTOR');
  const [file, setFile] = useState<{ name: string; base64: string } | null>(null);
  const [batch, setBatch] = useState<ImportBatch | null>(null);
  const [preview, setPreview] = useState<ImportPreviewResponse | null>(null);
  const [undone, setUndone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const createImport = useCreateImport();
  const commitImport = useCommitImport();
  const rollback = useRollbackImport();
  const canUndo = useCan('import.undo');
  const info = EXISTING_DATA_TARGETS.find((t) => t.target === target)!;

  const reset = () => {
    setFile(null);
    setBatch(null);
    setPreview(null);
    setUndone(null);
    setError(null);
  };

  const run = async (step: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await step();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      setFile({ name: f.name, base64: result.split(',')[1] ?? result });
      setBatch(null);
      setPreview(null);
      setUndone(null);
    };
    reader.readAsDataURL(f);
  };

  const uploadAndPreview = () =>
    run(async () => {
      const created = await createImport.mutateAsync({
        targetEntity: target,
        fileFormat: 'CSV',
        filename: file!.name,
        contentBase64: file!.base64,
        importOptions: {},
      });
      setBatch(created);
      setPreview(
        await apiFetch<ImportPreviewResponse>(`/v1/imports/${created.id}/validate`, {
          method: 'POST',
          body: {},
        }),
      );
    });

  const commit = () =>
    run(async () => {
      setBatch(await commitImport.mutateAsync({ id: batch!.id }));
    });

  const undo = () =>
    run(async () => {
      const result = await rollback.mutateAsync({
        id: batch!.id,
        dto: { reason: 'Undo of an import of existing data' },
      });
      setBatch(result);
      if (result.undoResult) setUndone(undoSummary(result.undoResult));
    });

  // An undone batch was committed too: it keeps its summary and never offers the commit again.
  const committed =
    batch?.status === 'COMPLETED' || batch?.status === 'FAILED' || batch?.status === 'ROLLED_BACK';

  return (
    <Card data-testid="import.existing">
      <CardContent>
        <Typography variant="h6" sx={{ mb: 1, fontSize: 16 }}>
          Import your existing data
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Bring partners, applications, banking partner cases and opening payout balances over from your old system, in
          this order. Imported records are history: no customer is messaged, nothing is routed and no
          commission is calculated. The same file imported twice changes nothing.
        </Typography>
        {error && (
          <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
            {error}
          </Alert>
        )}
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={2}
          alignItems={{ sm: 'center' }}
          sx={{ mb: 1 }}
        >
          <TextField
            select
            size="small"
            label="What to import"
            value={target}
            onChange={(e) => {
              setTarget(e.target.value as MigrationImportTarget);
              reset();
            }}
            sx={{ minWidth: 260 }}
            inputProps={{ 'data-testid': 'import.existing.target' }}
          >
            {EXISTING_DATA_TARGETS.map((t) => (
              <MenuItem key={t.target} value={t.target}>
                {t.label}
              </MenuItem>
            ))}
          </TextField>
          <Button
            variant="outlined"
            onClick={() => downloadTemplate(target)}
            data-testid="import.existing.template"
          >
            Download template
          </Button>
        </Stack>
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 2 }}>
          {info.hint} Required columns:{' '}
          {IMPORT_TEMPLATES[target]
            .filter((c) => c.required)
            .map((c) => c.name)
            .join(', ')}
          .
        </Typography>

        <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 2 }}>
          <Button variant="outlined" component="label" data-testid="import.existing.file">
            Choose CSV file
            <input hidden type="file" accept=".csv,text/csv" onChange={onFile} />
          </Button>
          <Typography variant="body2">{file?.name ?? 'No file chosen'}</Typography>
          <Button
            variant="contained"
            disabled={!file || busy || !!batch}
            onClick={uploadAndPreview}
            data-testid="import.existing.preview"
          >
            Preview
          </Button>
        </Stack>

        {preview && (
          <Box data-testid="import.existing.result" sx={{ mb: 2 }}>
            <Stack direction="row" spacing={1} sx={{ mb: 1 }} flexWrap="wrap">
              <Chip label={`${preview.totalRows} rows`} />
              <Chip color="success" label={`${preview.validRows} ready`} />
              <Chip
                color={preview.invalidRows ? 'error' : 'default'}
                label={`${preview.invalidRows} with errors`}
              />
              {preview.alreadyImportedRows > 0 && (
                <Chip label={`${preview.alreadyImportedRows} already imported`} />
              )}
            </Stack>
            {preview.errors.length > 0 && (
              <Table size="small" data-testid="import.existing.errors">
                <TableHead>
                  <TableRow>
                    <TableCell>Row</TableCell>
                    <TableCell>Column</TableCell>
                    <TableCell>Problem</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {preview.errors.slice(0, 200).map((e, i) => (
                    <TableRow key={`${e.rowNumber}-${i}`}>
                      <TableCell>{e.rowNumber}</TableCell>
                      <TableCell>{e.field ?? '—'}</TableCell>
                      <TableCell>{e.message}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {preview.errors.length > 200 && (
              <Typography variant="caption" color="text.secondary">
                The first 200 errors are shown; the error report on the batch lists them all.
              </Typography>
            )}
          </Box>
        )}

        {batch && !committed && preview && (
          <Button
            variant="contained"
            disabled={busy || preview.validRows === 0}
            onClick={commit}
            data-testid="import.existing.commit"
          >
            Import {preview.validRows} {preview.validRows === 1 ? 'row' : 'rows'}
          </Button>
        )}

        {batch && committed && (
          <Alert
            severity={batch.importedRows > 0 ? 'success' : 'info'}
            sx={{ mb: 1 }}
            data-testid="import.existing.committed"
          >
            {batch.importedRows} imported, {batch.invalidRows} with errors.
          </Alert>
        )}
        {batch?.status === 'COMPLETED' && canUndo && undoOpen(batch.committedAt, new Date()) && (
          <Button
            color="warning"
            variant="outlined"
            disabled={busy}
            onClick={undo}
            data-testid="import.existing.undo"
          >
            Undo this import
          </Button>
        )}
        {undone && (
          <Alert severity="info" sx={{ mt: 1 }} data-testid="import.existing.undone">
            Undone: {undone}. Records changed or used since the import are kept.
          </Alert>
        )}
        {(batch || file) && (
          <Button sx={{ ml: 1 }} onClick={reset} data-testid="import.existing.reset">
            Start another
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
