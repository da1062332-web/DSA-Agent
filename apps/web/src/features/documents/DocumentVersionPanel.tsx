// The file behind a checklist item (P4-07): its scan status, the masked fields a machine read from it, and a button to scan it again.
//   VersionView            what is drawn, from plain props (tested by rendering to a string)
//   DocumentVersionPanel   loads the document, runs the re-scan, and keeps the screen in step with the API
//   FileDetailsDialog      the panel in a dialog, opened from a checklist row
// A failed read is an error with a Retry button, never an empty panel. The re-scan needs document.upload; the API checks it again.
import type { DocumentScanStatus, DocumentVersion } from '@dsa/contracts';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { errorText, newIdempotencyKey } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { AsyncContainer } from '../../ui';
import { NotSet } from '../../ui/NotSet';
import { currentVersion, getDocument, rescanDocumentVersion } from './api';
import { EXTRACTED_NOTE, extractedPanel } from './extracted-fields';
import { readable } from './model';
import { SCAN_EXPLANATION, SCAN_LABELS, canRescan, rescanSummary, scanTone } from './scan-status';

export interface VersionViewProps {
  version: DocumentVersion;
  documentTypeCode: string;
  /** Whether the re-scan button is offered (document.upload). */
  mayRescan: boolean;
  rescanning: boolean;
  /** What the last re-scan changed, or null. */
  rescanMessage: string | null;
  /** The last re-scan's error, or null. */
  rescanError: string | null;
  onRescan: () => void;
}

export function VersionView(props: VersionViewProps) {
  const { version, documentTypeCode, mayRescan, rescanning, rescanMessage, rescanError, onRescan } = props;
  const id = version.id;
  const panel = extractedPanel(documentTypeCode, version);
  return (
    <Stack spacing={1.5} data-testid={`documents.version.${id}`}>
      <Typography variant="body2">
        Version {version.versionNo}: {version.fileName} ({Math.max(1, Math.ceil(version.sizeBytes / 1024))}{' '}
        KB)
      </Typography>

      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        <Chip
          size="small"
          color={scanTone(version.scanStatus)}
          label={SCAN_LABELS[version.scanStatus]}
          data-testid={`documents.scan-badge.${id}`}
        />
        {mayRescan && (
          <Button
            size="small"
            variant="outlined"
            disabled={rescanning}
            onClick={onRescan}
            data-testid={`documents.rescan.${id}`}
          >
            {rescanning ? 'Scanning…' : 'Scan again'}
          </Button>
        )}
      </Stack>
      <Typography variant="caption" color="text.secondary" data-testid={`documents.scan-text.${id}`}>
        {SCAN_EXPLANATION[version.scanStatus]}
      </Typography>
      {rescanMessage && (
        <Alert severity="info" data-testid={`documents.rescan-result.${id}`}>
          {rescanMessage}
        </Alert>
      )}
      {rescanError && (
        <Alert severity="error" data-testid={`documents.rescan-error.${id}`}>
          {rescanError}
        </Alert>
      )}

      {panel.kind === 'FIELDS' && (
        <Box data-testid={`documents.extracted.${id}`}>
          <Typography variant="subtitle2" gutterBottom>
            Read from the file
          </Typography>
          <Stack spacing={0.5}>
            {panel.rows.map((row) => (
              <Stack
                key={row.id}
                direction="row"
                spacing={1}
                data-testid={`documents.extracted-row.${id}.${row.id}`}
              >
                <Typography variant="body2" color="text.secondary" sx={{ minWidth: 150 }}>
                  {row.label}
                </Typography>
                <Typography variant="body2" data-testid={`documents.extracted-value.${id}.${row.id}`}>
                  {row.value ?? <NotSet>Not read</NotSet>}
                </Typography>
              </Stack>
            ))}
          </Stack>
          <Alert severity="warning" sx={{ mt: 1 }} data-testid={`documents.extracted-note.${id}`}>
            {EXTRACTED_NOTE}
          </Alert>
        </Box>
      )}
      {panel.kind === 'NOT_READ' && (
        <Typography variant="caption" color="text.secondary" data-testid={`documents.extracted-empty.${id}`}>
          {panel.text}
        </Typography>
      )}
    </Stack>
  );
}

/** Loads one document and shows its current version. `applicationId` keeps the checklist in step after a re-scan. */
export function DocumentVersionPanel({
  documentId,
  applicationId,
}: {
  documentId: string;
  applicationId?: string;
}) {
  const me = useMe();
  const qc = useQueryClient();
  const doc = useQuery({ queryKey: ['document', documentId], queryFn: () => getDocument(documentId) });
  const version = doc.data ? currentVersion(doc.data) : undefined;
  // One key per intended re-scan: a retry after an error repeats the same request, a later re-scan is a new one.
  const key = useRef(newIdempotencyKey());
  const [summary, setSummary] = useState<string | null>(null);
  const rescan = useMutation({
    meta: { handled: true },
    mutationFn: async (before: DocumentScanStatus) => {
      const after = await rescanDocumentVersion(version!.id, key.current);
      return { before, after: after.scanStatus };
    },
    onSuccess: ({ before, after }) => {
      key.current = newIdempotencyKey();
      setSummary(rescanSummary(before, after));
      qc.invalidateQueries({ queryKey: ['document', documentId] });
      if (applicationId) {
        qc.invalidateQueries({ queryKey: ['application-checklist', applicationId] });
        qc.invalidateQueries({ queryKey: [`/v1/applications/${applicationId}`] });
        qc.invalidateQueries({ queryKey: [`/v1/applications/${applicationId}/readiness`] });
      }
    },
  });

  return (
    <AsyncContainer
      dataTestId="documents.version"
      isLoading={doc.isLoading}
      isError={doc.isError}
      error={doc.error ? errorText(doc.error) : null}
      onRetry={() => void doc.refetch()}
      isEmpty={!doc.isLoading && !doc.isError && !version}
      emptyTitle="No file yet"
      emptyDescription="Nothing has been uploaded for this item."
    >
      {version && doc.data && (
        <VersionView
          version={version}
          documentTypeCode={doc.data.documentTypeCode}
          mayRescan={canRescan(version, (code) => hasPermission(me.data, code))}
          rescanning={rescan.isPending}
          rescanMessage={summary}
          rescanError={rescan.isError ? errorText(rescan.error) : null}
          onRescan={() => {
            setSummary(null);
            rescan.mutate(version.scanStatus);
          }}
        />
      )}
    </AsyncContainer>
  );
}

/** The panel in a dialog, opened from a checklist row. */
export function FileDetailsDialog({
  documentId,
  applicationId,
  title,
  onClose,
}: {
  documentId: string;
  applicationId: string;
  title: string;
  onClose: () => void;
}) {
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{readable(title)}: file details</DialogTitle>
      <DialogContent>
        <DocumentVersionPanel documentId={documentId} applicationId={applicationId} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} data-testid="documents.details-dialog.close">
          Close
        </Button>
      </DialogActions>
    </Dialog>
  );
}
