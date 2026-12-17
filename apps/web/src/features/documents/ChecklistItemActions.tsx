// Actions on one checklist row (owner: Dev 3; DSA Notion MODULE 20: CMP-DOC.03.1 upload widget, CMP-DOC.05.1 review, CMP-DOC.05.2
// viewer, API-APP-009 waiver). Staff upload a file for the item, a reviewer opens the current version and accepts or rejects it with a
// reason code, and Loan Ops or a branch manager waive an item that does not apply. Which buttons show comes from itemActions().
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { DOCUMENT_MIME_TYPES, DOCUMENT_REJECT_REASONS } from '@dsa/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { errorText, newIdempotencyKey } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import {
  currentVersion,
  getDocument,
  getDocumentViewUrl,
  downloadDocumentVersion,
  reviewDocumentVersion,
  uploadChecklistDocument,
  waiveChecklistItem,
} from './api';
import { DocumentVersionPanel, FileDetailsDialog } from './DocumentVersionPanel';
import { DocumentPreviewPane, DocumentViewerDialog } from './DocumentViewerDialog';
import { itemActions, readable, type ChecklistItem } from './model';
import { uploadScanProblem } from './scan-status';
import { CameraCaptureButton } from '../../pwa/CameraCaptureButton'; // P3-02 (Dipanshu)

export function ChecklistItemActions({ item }: { item: ChecklistItem }) {
  const me = useMe();
  const qc = useQueryClient();
  const actions = itemActions(item, (code) => hasPermission(me.data, code));
  const fileInput = useRef<HTMLInputElement>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [waiveOpen, setWaiveOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerData, setViewerData] = useState<{
    url: string;
    fileName: string;
    mimeType: string;
    versionId: string;
  } | null>(null);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['application-checklist', item.applicationId] });
    // A review or waiver can complete the checklist, and the API then moves the application to Under review by itself: reload it too.
    qc.invalidateQueries({ queryKey: [`/v1/applications/${item.applicationId}`] });
    qc.invalidateQueries({ queryKey: [`/v1/applications/${item.applicationId}/readiness`] });
    qc.invalidateQueries({ queryKey: ['/v1/applications'] });
  };

  const upload = useMutation({
    meta: { successMessage: 'Document uploaded. It now waits for review.' },
    mutationFn: async (file: File) => {
      const r = await uploadChecklistDocument(item.id, file);
      // A file that fails the scan (held, or found infected) is kept apart and the item stays where it was: report it as an error.
      const problem = uploadScanProblem(r.scanStatus);
      if (problem) throw new Error(problem);
      return r;
    },
    onSettled: refresh,
  });

  const view = useMutation({
    mutationFn: async () => {
      if (!item.documentId) {
        throw new Error('No document has been linked to this checklist item.');
      }
      try {
        const doc = await getDocument(item.documentId);
        const v = currentVersion(doc);
        if (!v) throw new Error('This document has no version to open.');
        const link = await getDocumentViewUrl(v.id);
        return {
          url: link.url,
          fileName: v.fileName,
          mimeType: v.detectedMime,
          versionId: v.id,
        };
      } catch (err: unknown) {
        const errorObj = err as { httpStatus?: number; status?: number; code?: string; message?: string };
        if (errorObj?.httpStatus === 404 || errorObj?.status === 404 || errorObj?.code === 'NOT_FOUND') {
          throw new Error('Document record was not found or is no longer available on the server.');
        }
        throw err;
      }
    },
    onMutate: () => {
      setViewerData(null);
      setViewerOpen(true);
    },
    onSuccess: (data) => {
      setViewerData(data);
    },
  });

  const download = useMutation({
    mutationFn: async () => {
      if (!item.documentId) throw new Error('No document has been linked to this checklist item.');
      const v = currentVersion(await getDocument(item.documentId));
      if (!v) throw new Error('This document has no version to download.');
      await downloadDocumentVersion(v.id);
    },
  });

  if (!actions.upload && !actions.view && !actions.download && !actions.review && !actions.waive) return null;

  return (
    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
      {actions.upload && (
        <>
          <input
            ref={fileInput}
            type="file"
            hidden
            accept={DOCUMENT_MIME_TYPES.join(',')}
            data-testid={`documents.upload-input.${item.id}`}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) upload.mutate(file);
            }}
          />
          <Button
            size="small"
            variant="outlined"
            disabled={upload.isPending}
            onClick={() => fileInput.current?.click()}
            data-testid={`documents.upload.${item.id}`}
          >
            {upload.isPending ? 'Uploading…' : item.documentId ? 'Upload new version' : 'Upload'}
          </Button>
          {/* P3-02 (Dipanshu): photograph the document with the phone camera; compressed, then the same upload. */}
          <CameraCaptureButton
            disabled={upload.isPending}
            onCapture={(file) => upload.mutate(file)}
            testId={`documents.photo.${item.id}`}
          />
        </>
      )}
      {actions.view && (
        <Button
          size="small"
          disabled={view.isPending}
          onClick={() => view.mutate()}
          data-testid={`documents.view.${item.id}`}
        >
          View
        </Button>
      )}
      {actions.view && (
        <Button
          size="small"
          onClick={() => setDetailsOpen(true)}
          data-testid={`documents.details.${item.id}`}
        >
          Details
        </Button>
      )}
      {actions.download && (
        <Button
          size="small"
          disabled={download.isPending}
          onClick={() => download.mutate()}
          data-testid={`documents.download.${item.id}`}
        >
          Download
        </Button>
      )}
      {actions.review && (
        <Button
          size="small"
          variant="contained"
          onClick={() => setReviewOpen(true)}
          data-testid={`documents.review.${item.id}`}
        >
          Review
        </Button>
      )}
      {actions.waive && (
        <Button
          size="small"
          color="inherit"
          onClick={() => setWaiveOpen(true)}
          data-testid={`documents.waive.${item.id}`}
        >
          Mark not needed
        </Button>
      )}
      {view.isError && (
        <Typography variant="caption" color="error">
          {errorText(view.error)}
        </Typography>
      )}
      {detailsOpen && item.documentId && (
        <FileDetailsDialog
          documentId={item.documentId}
          applicationId={item.applicationId}
          title={item.documentTypeCode}
          onClose={() => setDetailsOpen(false)}
        />
      )}
      <DocumentViewerDialog
        open={viewerOpen}
        title={readable(item.documentTypeCode)}
        fileName={viewerData?.fileName}
        mimeType={viewerData?.mimeType}
        url={viewerData?.url ?? null}
        versionId={viewerData?.versionId}
        loading={view.isPending}
        error={view.isError ? errorText(view.error) : null}
        onClose={() => {
          setViewerOpen(false);
          setViewerData(null);
        }}
      />
      {reviewOpen && <ReviewDialog item={item} onClose={() => setReviewOpen(false)} onDone={refresh} />}
      {waiveOpen && <WaiveDialog item={item} onClose={() => setWaiveOpen(false)} onDone={refresh} />}
    </Stack>
  );
}

/** Whether the signed-in user uploaded this version (maker-checker: they may not accept it). Unknown either way reads as not. */
export function isOwnUpload(version: { uploadedBy: string } | undefined, meId: string | undefined): boolean {
  return Boolean(version && meId && version.uploadedBy === meId);
}

/** Accept or reject the current version (API-DOC-006). A rejection needs a reason code, which the checklist then shows. */
function ReviewDialog({
  item,
  onClose,
  onDone,
}: {
  item: ChecklistItem;
  onClose: () => void;
  onDone: () => void;
}) {
  const doc = useQuery({
    queryKey: ['document', item.documentId],
    queryFn: () => getDocument(item.documentId!),
  });
  const version = doc.data ? currentVersion(doc.data) : undefined;
  // Maker-checker: the person who uploaded a version cannot accept it (the API refuses with SOD_VIOLATION). Rejecting is still allowed.
  const me = useMe();
  const ownUpload = isOwnUpload(version, me.data?.id);
  const [reasonCode, setReasonCode] = useState<(typeof DOCUMENT_REJECT_REASONS)[number] | ''>('');
  const [comment, setComment] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const key = useRef(newIdempotencyKey());

  const review = useMutation({
    meta: { successMessage: 'Review recorded.' },
    mutationFn: (decision: 'ACCEPT' | 'REJECT') =>
      reviewDocumentVersion(
        version!.id,
        {
          decision,
          ...(decision === 'REJECT' && reasonCode ? { reasonCode } : {}),
          ...(comment.trim() ? { comment: comment.trim() } : {}),
          ...(decision === 'ACCEPT' && validUntil ? { validUntil } : {}),
        },
        key.current,
      ),
    onSuccess: () => {
      onDone();
      onClose();
    },
  });
  const preview = useQuery({
    queryKey: ['document-view-url', version?.id],
    queryFn: () => getDocumentViewUrl(version!.id),
    enabled: Boolean(version?.id && version.scanStatus === 'CLEAN'),
    staleTime: 240_000,
  });

  return (
    <Dialog open onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle>Review {readable(item.documentTypeCode)}</DialogTitle>
      <DialogContent>
        {doc.isError && <Alert severity="error">{errorText(doc.error)}</Alert>}
        {version && (
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mt: 1 }}>
            <Box sx={{ flex: 1.4, minWidth: 0 }}>
              {version.scanStatus !== 'CLEAN' ? (
                <Alert severity="warning">
                  This file did not pass security scanning ({version.scanStatus}) and cannot be previewed.
                </Alert>
              ) : preview.isLoading ? (
                <Box
                  sx={{
                    height: 480,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    border: '1px solid',
                    borderColor: 'divider',
                    borderRadius: 1.5,
                    bgcolor: '#0f172a',
                    color: '#e2e8f0',
                  }}
                >
                  <CircularProgress size={32} sx={{ mb: 1.5, color: '#93c5fd' }} />
                  <Typography variant="body2">Loading document preview…</Typography>
                </Box>
              ) : preview.isError ? (
                <Alert severity="error">{errorText(preview.error)}</Alert>
              ) : preview.data ? (
                <DocumentPreviewPane
                  url={preview.data.url}
                  fileName={version.fileName}
                  mimeType={version.detectedMime}
                  height={480}
                />
              ) : null}
            </Box>
            <Stack spacing={2} sx={{ flex: 1, minWidth: 0 }}>
              <DialogContentText>
                Check the document against the checklist, then accept or reject it.
              </DialogContentText>
              {ownUpload && (
                <Alert severity="info" data-testid="documents.review-dialog.own-upload">
                  You uploaded this document, so another person must accept it. You can still reject it.
                </Alert>
              )}
              <DocumentVersionPanel documentId={item.documentId!} applicationId={item.applicationId} />
              <TextField
                select
                label="Reason code (needed to reject)"
                value={reasonCode}
                onChange={(e) => setReasonCode(e.target.value as typeof reasonCode)}
                inputProps={{ 'data-testid': 'documents.review-dialog.reason' }}
              >
                {DOCUMENT_REJECT_REASONS.map((r) => (
                  <MenuItem key={r} value={r}>
                    {readable(r)}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                label="Comment"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                multiline
                minRows={2}
                inputProps={{ maxLength: 1000, 'data-testid': 'documents.review-dialog.comment' }}
                helperText="Do not type PAN, Aadhaar or account numbers."
              />
              <TextField
                type="date"
                label="Valid until (optional, on accept)"
                value={validUntil}
                onChange={(e) => setValidUntil(e.target.value)}
                InputLabelProps={{ shrink: true }}
              />
            </Stack>
          </Stack>
        )}
        {review.isError && (
          <Alert severity="error" sx={{ mt: 2 }}>
            {errorText(review.error)}
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          color="error"
          variant="outlined"
          disabled={!version || !reasonCode || review.isPending}
          onClick={() => review.mutate('REJECT')}
          data-testid="documents.review-dialog.reject"
        >
          Reject
        </Button>
        <Button
          color="success"
          variant="contained"
          disabled={!version || ownUpload || review.isPending}
          onClick={() => review.mutate('ACCEPT')}
          data-testid="documents.review-dialog.accept"
        >
          Accept
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Mark an item WAIVED or NOT_APPLICABLE with a reason (API-APP-009). */
function WaiveDialog({
  item,
  onClose,
  onDone,
}: {
  item: ChecklistItem;
  onClose: () => void;
  onDone: () => void;
}) {
  const [status, setStatus] = useState<'WAIVED' | 'NOT_APPLICABLE'>('WAIVED');
  const [reason, setReason] = useState('');
  const key = useRef(newIdempotencyKey());
  const waive = useMutation({
    meta: { successMessage: status === 'WAIVED' ? 'Marked not needed.' : 'Item marked not applicable.' },
    mutationFn: () =>
      waiveChecklistItem(
        item.applicationId,
        { checklistItemId: item.id, status, reason: reason.trim() },
        key.current,
      ),
    onSuccess: () => {
      onDone();
      onClose();
    },
  });
  const tooShort = reason.trim().length < 5;
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Mark not needed {readable(item.documentTypeCode)}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField
            select
            label="Mark as"
            value={status}
            onChange={(e) => setStatus(e.target.value as typeof status)}
          >
            <MenuItem value="WAIVED">Not needed</MenuItem>
            <MenuItem value="NOT_APPLICABLE">Not applicable</MenuItem>
          </TextField>
          <TextField
            label="Reason"
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            multiline
            minRows={2}
            helperText="At least 5 characters. The reason is kept in the audit trail."
            inputProps={{ maxLength: 500, 'data-testid': 'documents.waive-dialog.reason' }}
          />
          {waive.isError && <Alert severity="error">{errorText(waive.error)}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="contained"
          disabled={tooShort || waive.isPending}
          onClick={() => waive.mutate()}
          data-testid="documents.waive-dialog.submit"
        >
          Confirm
        </Button>
      </DialogActions>
    </Dialog>
  );
}
