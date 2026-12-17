import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Typography,
} from '@mui/material';
import { useEffect, useState } from 'react';
import { downloadDocumentVersion } from './api';

const ZOOM_MIN = 50;
const ZOOM_MAX = 300;
const ZOOM_STEP = 25;

export interface DocumentPreviewPaneProps {
  /** Signed or blob URL to load and preview inline. */
  url: string;
  fileName?: string;
  mimeType?: string | null;
  /** Height of the scrollable preview area in pixels. */
  height?: number;
}

/**
 * Inline document previewer with Zoom In / Zoom Out / Reset controls for images and PDFs.
 * Fetches remote signed URLs into same-origin blob URLs so frame/CORP headers never block inline viewing.
 */
export function DocumentPreviewPane({ url, fileName, mimeType, height = 540 }: DocumentPreviewPaneProps) {
  const [zoom, setZoom] = useState(100);
  const [blobState, setBlobState] = useState<{
    sourceUrl: string;
    objectUrl: string | null;
    detectedType: string;
    error: string | null;
  }>({
    sourceUrl: url,
    objectUrl: url.startsWith('blob:') || url.startsWith('data:') ? url : null,
    detectedType: mimeType ?? '',
    error: null,
  });

  useEffect(() => {
    setZoom(100);
    if (url.startsWith('blob:') || url.startsWith('data:')) {
      setBlobState({ sourceUrl: url, objectUrl: url, detectedType: mimeType ?? '', error: null });
      return;
    }

    const controller = new AbortController();
    let activeObjectUrl: string | null = null;
    setBlobState({ sourceUrl: url, objectUrl: null, detectedType: mimeType ?? '', error: null });

    fetch(url, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`Could not load document preview (${res.status}).`);
        }
        const rawBlob = await res.blob();
        const resolvedType = mimeType || rawBlob.type || 'application/pdf';
        const typedBlob = rawBlob.type === resolvedType ? rawBlob : new Blob([rawBlob], { type: resolvedType });
        activeObjectUrl = URL.createObjectURL(typedBlob);
        if (!controller.signal.aborted) {
          setBlobState({
            sourceUrl: url,
            objectUrl: activeObjectUrl,
            detectedType: resolvedType,
            error: null,
          });
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        const msg = err instanceof Error ? err.message : 'Unable to load document preview.';
        setBlobState({ sourceUrl: url, objectUrl: null, detectedType: mimeType ?? '', error: msg });
      });

    return () => {
      controller.abort();
      if (activeObjectUrl) URL.revokeObjectURL(activeObjectUrl);
    };
  }, [url, mimeType]);

  const effectiveMime = (mimeType || blobState.detectedType || '').toLowerCase();
  const isImage = effectiveMime.startsWith('image/');
  const zoomOut = () => setZoom((z) => Math.max(ZOOM_MIN, z - ZOOM_STEP));
  const zoomIn = () => setZoom((z) => Math.min(ZOOM_MAX, z + ZOOM_STEP));
  const resetZoom = () => setZoom(100);

  return (
    <Box
      sx={{
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: 1.5,
        overflow: 'hidden',
        bgcolor: 'background.paper',
      }}
      data-testid="document-viewer.pane"
    >
      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        spacing={1}
        sx={{
          px: 1.5,
          py: 1,
          borderBottom: '1px solid',
          borderColor: 'divider',
          bgcolor: 'action.hover',
          flexWrap: 'wrap',
          gap: 1,
        }}
      >
        <Typography variant="body2" fontWeight={600} noWrap sx={{ maxWidth: { xs: '100%', sm: '55%' } }}>
          {fileName || 'Document preview'}
        </Typography>
        <Stack direction="row" spacing={0.75} alignItems="center">
          <Button
            size="small"
            variant="outlined"
            onClick={zoomOut}
            disabled={zoom <= ZOOM_MIN}
            data-testid="document-viewer.zoom-out"
            aria-label="Zoom out"
          >
            − Zoom Out
          </Button>
          <Button
            size="small"
            variant="text"
            onClick={resetZoom}
            data-testid="document-viewer.zoom-reset"
            aria-label="Reset zoom"
            sx={{ minWidth: 64, fontWeight: 700 }}
          >
            {zoom}%
          </Button>
          <Button
            size="small"
            variant="outlined"
            onClick={zoomIn}
            disabled={zoom >= ZOOM_MAX}
            data-testid="document-viewer.zoom-in"
            aria-label="Zoom in"
          >
            + Zoom In
          </Button>
        </Stack>
      </Stack>

      <Box
        sx={{
          height,
          overflow: 'auto',
          bgcolor: '#0f172a',
          display: 'flex',
          alignItems: isImage ? 'center' : 'stretch',
          justifyContent: 'center',
          p: isImage ? 2 : 0,
        }}
      >
        {blobState.error ? (
          <Alert severity="error" sx={{ m: 2, alignSelf: 'center', maxWidth: 460 }}>
            {blobState.error}
          </Alert>
        ) : !blobState.objectUrl ? (
          <Box
            sx={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              width: '100%',
              py: 6,
              color: '#e2e8f0',
            }}
          >
            <CircularProgress size={32} sx={{ mb: 1.5, color: '#93c5fd' }} />
            <Typography variant="body2">Loading document preview...</Typography>
          </Box>
        ) : isImage ? (
          <Box
            component="img"
            src={blobState.objectUrl}
            alt={fileName || 'Document preview'}
            data-testid="document-viewer.image"
            sx={{
              display: 'block',
              margin: 'auto',
              borderRadius: 0.5,
              ...(zoom === 100
                ? { maxWidth: '100%', maxHeight: '100%', width: 'auto', height: 'auto', objectFit: 'contain' }
                : { width: `${zoom}%`, maxWidth: 'none', height: 'auto' }),
            }}
          />
        ) : (
          <Box
            component="iframe"
            key={`${blobState.objectUrl}#${zoom}`}
            src={`${blobState.objectUrl}#zoom=${zoom}`}
            title={fileName || 'Document preview'}
            data-testid="document-viewer.iframe"
            sx={{
              border: 'none',
              display: 'block',
              margin: '0 auto',
              bgcolor: '#ffffff',
              width: `${zoom}%`,
              minWidth: zoom >= 100 ? '100%' : undefined,
              height: `${Math.round(height * Math.max(1, zoom / 100))}px`,
            }}
          />
        )}
      </Box>
    </Box>
  );
}

export interface DocumentViewerDialogProps {
  open: boolean;
  title: string;
  fileName?: string;
  mimeType?: string | null;
  url: string | null;
  loading?: boolean;
  error?: string | null;
  versionId?: string | null;
  onClose: () => void;
}

/** In-app modal viewer for checklist documents with zoom controls and download action (keeps user in the app). */
export function DocumentViewerDialog({
  open,
  title,
  fileName,
  mimeType,
  url,
  loading = false,
  error = null,
  versionId,
  onClose,
}: DocumentViewerDialogProps) {
  return (
    <Dialog open={open} onClose={onClose} maxWidth="lg" fullWidth data-testid="document-viewer.dialog">
      <DialogTitle>
        <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={2}>
          <Box>
            <Typography variant="h6" component="span">
              {title}
            </Typography>
            {fileName && (
              <Typography variant="body2" color="text.secondary">
                {fileName}
              </Typography>
            )}
          </Box>
        </Stack>
      </DialogTitle>
      <DialogContent dividers>
        {loading ? (
          <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', py: 8 }}>
            <CircularProgress size={36} sx={{ mb: 2 }} />
            <Typography variant="body2" color="text.secondary">
              Loading secure document preview...
            </Typography>
          </Box>
        ) : error ? (
          <Alert severity="error">{error}</Alert>
        ) : url ? (
          <DocumentPreviewPane url={url} fileName={fileName} mimeType={mimeType} height={560} />
        ) : null}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5 }}>
        {url && (
          <Button variant="text" onClick={() => window.open(url, '_blank', 'noopener')}>
            Open in New Tab
          </Button>
        )}
        {versionId && (
          <Button variant="outlined" onClick={() => void downloadDocumentVersion(versionId)}>
            Download
          </Button>
        )}
        <Button variant="contained" onClick={onClose} data-testid="document-viewer.close">
          Close
        </Button>
      </DialogActions>
    </Dialog>
  );
}
