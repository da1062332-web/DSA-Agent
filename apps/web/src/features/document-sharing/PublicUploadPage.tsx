// apps/web/src/features/document-sharing/PublicUploadPage.tsx
// Public Customer Upload Portal (SUB-DSH.01)
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Container,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControl,
  Grid,
  IconButton,
  InputLabel,
  LinearProgress,
  List,
  ListItem,
  ListItemIcon,
  ListItemText,
  MenuItem,
  Paper,
  Select,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { PublicUploadLinkStatus, UploadFileResponse, VerifyUploadOtpResponse } from '@dsa/contracts';
import { apiFetch, ApiError } from '../../api/client';
import { displayContact } from '../../shell/display';
import {
  CancelIcon,
  CheckCircleIcon,
  ChecklistIcon,
  CloseIcon,
  CloudUploadIcon,
  DeleteOutlineIcon,
  DescriptionIcon,
  HourglassEmptyIcon,
  LockIcon,
  OpenInNewIcon,
  ShieldIcon,
  VisibilityIcon,
} from '../../shell/icons';
import { PageHeader } from '../../ui';
import { readable } from '../documents/model';
import {
  MAX_PUBLIC_UPLOAD_BYTES,
  formatFileSize,
  isImageFile,
  isPdfFile,
  nextPendingChecklistItemId,
} from './public-upload-helpers';

interface SessionUploadedFile extends UploadFileResponse {
  previewUrl: string | null;
}

interface PreviewTarget {
  filename: string;
  mimeType: string;
  url: string;
}

function formatRequestedItemLabel(
  item: { documentTypeCode: string; ordinal?: number },
  totalForType?: number,
): string {
  const base = readable(item.documentTypeCode);
  if (item.documentTypeCode === 'SALARY_SLIP') {
    if (totalForType && totalForType > 1) {
      return `${base} (Month ${item.ordinal ?? 1} of ${totalForType})`;
    }
    return `${base} (Month ${item.ordinal ?? 1})`;
  }
  if (item.documentTypeCode === 'BANK_STATEMENT') {
    return `${base} (Last 3 Months)`;
  }
  return base;
}

export function PublicUploadPage() {
  const { token } = useParams<{ token: string }>();

  // State
  const [otpInput, setOtpInput] = useState('');
  const [otpError, setOtpError] = useState<string | null>(null);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [selectedChecklistItemId, setSelectedChecklistItemId] = useState<string>('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [stagedPreviewUrl, setStagedPreviewUrl] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [uploadedFiles, setUploadedFiles] = useState<SessionUploadedFile[]>([]);
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);
  const [isCompleted, setIsCompleted] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sessionUrlsRef = useRef<string[]>([]);

  // 1. Fetch Link Status (Public)
  const {
    data: linkStatus,
    isLoading: isLoadingStatus,
    error: statusError,
    refetch: refetchStatus,
  } = useQuery<PublicUploadLinkStatus>({
    queryKey: ['public-upload-status', token],
    queryFn: () => apiFetch<PublicUploadLinkStatus>(`/public/v1/upload/${token}`),
    enabled: Boolean(token),
    retry: false,
  });

  // Only the items this link asks for (QA plan Module 14: the customer sees only the intended workflow).
  const effectiveRequestedItems = useMemo(
    () => linkStatus?.requestedItems ?? [],
    [linkStatus?.requestedItems],
  );

  const typeCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of effectiveRequestedItems) {
      map.set(item.documentTypeCode, (map.get(item.documentTypeCode) || 0) + 1);
    }
    return map;
  }, [effectiveRequestedItems]);

  const sessionUploadedIds = useMemo(
    () => new Set(uploadedFiles.map((f) => f.checklistItemId)),
    [uploadedFiles],
  );

  const completedItemCount = useMemo(
    () =>
      effectiveRequestedItems.filter(
        (i) => Boolean(i.alreadyUploaded) || sessionUploadedIds.has(i.checklistItemId),
      ).length,
    [effectiveRequestedItems, sessionUploadedIds],
  );

  // Set default selected checklist item and direct session token when OTP is not required
  useEffect(() => {
    if (linkStatus && !linkStatus.otpRequired && linkStatus.uploadSessionToken && !sessionToken) {
      setSessionToken(linkStatus.uploadSessionToken);
    }
    if (effectiveRequestedItems.length > 0) {
      if (
        !selectedChecklistItemId ||
        !effectiveRequestedItems.some((i) => i.checklistItemId === selectedChecklistItemId)
      ) {
        const firstPending =
          effectiveRequestedItems.find(
            (i) => !i.alreadyUploaded && !sessionUploadedIds.has(i.checklistItemId),
          ) ?? effectiveRequestedItems[0];
        if (firstPending) {
          setSelectedChecklistItemId(firstPending.checklistItemId);
        }
      }
    }
  }, [linkStatus, sessionToken, effectiveRequestedItems, selectedChecklistItemId, sessionUploadedIds]);

  // Manage preview URL lifecycle for the currently staged file
  useEffect(() => {
    if (!selectedFile || typeof URL.createObjectURL !== 'function') {
      setStagedPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(selectedFile);
    setStagedPreviewUrl(url);
    return () => {
      // Keep URLs that were transferred to uploadedFiles; revoke only discarded staged previews.
      if (!sessionUrlsRef.current.includes(url)) {
        URL.revokeObjectURL(url);
      }
    };
  }, [selectedFile]);

  // Revoke any retained session upload URLs on unmount
  useEffect(() => {
    return () => {
      for (const url of sessionUrlsRef.current) {
        URL.revokeObjectURL(url);
      }
      sessionUrlsRef.current = [];
    };
  }, []);

  // 2. Verify OTP Mutation
  const verifyOtpMutation = useMutation({
    meta: { successMessage: 'Code verified.' },
    mutationFn: (otp: string) =>
      apiFetch<VerifyUploadOtpResponse>(`/public/v1/upload/${token}/otp-verification`, {
        method: 'POST',
        body: { otp },
      }),
    onSuccess: (data) => {
      setSessionToken(data.uploadSessionToken);
      setOtpError(null);
      refetchStatus();
    },
    onError: (err: unknown) => {
      if (err instanceof ApiError) {
        setOtpError(err.message);
      } else {
        setOtpError('Invalid OTP or verification failed. Please try again.');
      }
    },
  });

  // 3. Upload File Mutation
  const uploadFileMutation = useMutation({
    meta: { successMessage: 'File uploaded.' },
    mutationFn: async ({
      file,
      checklistItemId,
      previewUrl,
    }: {
      file: File;
      checklistItemId: string;
      previewUrl: string | null;
    }) => {
      const contentBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const res = reader.result as string;
          const commaIdx = res.indexOf(',');
          resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
        };
        reader.onerror = () => reject(new Error('Failed to read file.'));
        reader.readAsDataURL(file);
      });

      const activeSession = sessionToken ?? linkStatus?.uploadSessionToken ?? '';
      const response = await apiFetch<UploadFileResponse>(`/public/v1/upload/${token}/files`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${activeSession}`,
        },
        body: {
          checklistItemId,
          filename: file.name,
          mimeType: file.type || 'application/octet-stream',
          contentBase64,
        },
      });
      return { response, previewUrl };
    },
    onSuccess: ({ response, previewUrl }) => {
      if (previewUrl) {
        sessionUrlsRef.current.push(previewUrl);
      }
      setUploadedFiles((prev) => [...prev, { ...response, previewUrl }]);
      setSelectedFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      setUploadError(null);
      setUploadSuccess(`Uploaded ${response.filename}`);

      const updatedIds = new Set([...sessionUploadedIds, response.checklistItemId]);
      setSelectedChecklistItemId(
        nextPendingChecklistItemId(effectiveRequestedItems, response.checklistItemId, updatedIds),
      );
      refetchStatus();
    },
    onError: (err: unknown) => {
      setUploadSuccess(null);
      if (err instanceof ApiError) {
        setUploadError(err.message);
      } else {
        setUploadError('Failed to upload document. Please check the file format and size.');
      }
    },
  });

  const handleVerifyOtp = (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpInput.trim()) {
      setOtpError('Please enter the 6-digit verification code.');
      return;
    }
    verifyOtpMutation.mutate(otpInput.trim());
  };

  const acceptCandidateFile = (file: File | undefined | null) => {
    if (!file) return;
    if (file.size <= 0) {
      setUploadError('The selected file is empty.');
      setSelectedFile(null);
      return;
    }
    if (file.size > MAX_PUBLIC_UPLOAD_BYTES) {
      setUploadError('File size exceeds the 15MB limit.');
      setSelectedFile(null);
      return;
    }
    setSelectedFile(file);
    setUploadError(null);
    setUploadSuccess(null);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    acceptCandidateFile(e.target.files?.[0]);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    acceptCandidateFile(e.dataTransfer.files?.[0]);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleClearSelectedFile = () => {
    setSelectedFile(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleUploadSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      setUploadError('Please select a file to upload.');
      return;
    }
    if (!selectedChecklistItemId) {
      setUploadError('Please specify the document category.');
      return;
    }
    uploadFileMutation.mutate({
      file: selectedFile,
      checklistItemId: selectedChecklistItemId,
      previewUrl: stagedPreviewUrl,
    });
  };

  // Loading State
  if (isLoadingStatus) {
    return (
      <Container maxWidth="sm" sx={{ py: 10, textAlign: 'center' }}>
        <CircularProgress size={48} sx={{ mb: 3 }} />
        <Typography variant="h6" color="text.secondary">
          Validating secure upload link...
        </Typography>
      </Container>
    );
  }

  // Error / Invalid Link State
  if (statusError || !linkStatus) {
    const errorMsg =
      statusError instanceof ApiError ? statusError.message : 'This upload link is invalid or has expired.';
    return (
      <Container maxWidth="sm" sx={{ py: 8 }}>
        <Card sx={{ p: 2, borderRadius: 3, boxShadow: 3, border: '1px solid #fee2e2' }}>
          <CardContent sx={{ textAlign: 'center', py: 4 }}>
            <LockIcon color="error" sx={{ fontSize: 48, mb: 1.5 }} />
            <Typography variant="h5" color="error.main" fontWeight={700} gutterBottom>
              Link Inaccessible
            </Typography>
            <Typography variant="body1" color="text.secondary" sx={{ mb: 3 }}>
              {errorMsg}
            </Typography>
            <Alert severity="info" sx={{ textAlign: 'left' }}>
              If you require a new upload link, please contact your loan officer or representative.
            </Alert>
          </CardContent>
        </Card>
      </Container>
    );
  }

  // Terminal States
  if (linkStatus.status === 'EXPIRED') {
    return (
      <Container maxWidth="sm" sx={{ py: 8 }}>
        <Card sx={{ p: 2, borderRadius: 3, boxShadow: 3, border: '1px solid #fee2e2' }}>
          <CardContent sx={{ textAlign: 'center', py: 4 }}>
            <HourglassEmptyIcon color="error" sx={{ fontSize: 48, mb: 1.5 }} />
            <Typography variant="h5" color="error.main" fontWeight={700} gutterBottom>
              Upload Link Expired
            </Typography>
            <Typography variant="body1" color="text.secondary" sx={{ mb: 3 }}>
              This document upload link expired on {new Date(linkStatus.expiresAt).toLocaleString()}.
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Please request a fresh upload link from your loan advisor.
            </Typography>
          </CardContent>
        </Card>
      </Container>
    );
  }

  if (linkStatus.status === 'LOCKED') {
    return (
      <Container maxWidth="sm" sx={{ py: 8 }}>
        <Card sx={{ p: 2, borderRadius: 3, boxShadow: 3, border: '1px solid #E2E8F0' }}>
          <CardContent sx={{ textAlign: 'center', py: 4 }}>
            <ShieldIcon color="warning" sx={{ fontSize: 48, mb: 1.5 }} />
            <Typography variant="h5" color="warning.main" fontWeight={700} gutterBottom>
              Link Temporarily Locked
            </Typography>
            <Typography variant="body1" color="text.secondary" sx={{ mb: 3 }}>
              For your security, this upload link has been locked after multiple unsuccessful verification
              attempts.
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Please contact your loan advisor to unlock or reissue your upload link.
            </Typography>
          </CardContent>
        </Card>
      </Container>
    );
  }

  if (linkStatus.status === 'REVOKED') {
    return (
      <Container maxWidth="sm" sx={{ py: 8 }}>
        <Card sx={{ p: 2, borderRadius: 3, boxShadow: 3, border: '1px solid #fee2e2' }}>
          <CardContent sx={{ textAlign: 'center', py: 4 }}>
            <CancelIcon color="error" sx={{ fontSize: 48, mb: 1.5 }} />
            <Typography variant="h5" color="error.main" fontWeight={700} gutterBottom>
              Upload Link Cancelled
            </Typography>
            <Typography variant="body1" color="text.secondary" sx={{ mb: 3 }}>
              This upload link has been cancelled by the loan operations team.
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Please contact your loan advisor if you still need to submit documents.
            </Typography>
          </CardContent>
        </Card>
      </Container>
    );
  }

  if (linkStatus.status === 'COMPLETED' || isCompleted) {
    return (
      <Container maxWidth="sm" sx={{ py: 8 }}>
        <Card sx={{ p: 2, borderRadius: 3, boxShadow: 3, border: '1px solid #bbf7d0' }}>
          <CardContent sx={{ textAlign: 'center', py: 4 }}>
            <CheckCircleIcon color="success" sx={{ fontSize: 52, mb: 1.5 }} />
            <Typography variant="h5" color="success.main" fontWeight={700} gutterBottom>
              Upload Complete!
            </Typography>
            <Typography variant="body1" color="text.secondary" sx={{ mb: 3 }}>
              Your documents have been securely submitted and staged for processing by our verification team.
            </Typography>
            {uploadedFiles.length > 0 && (
              <Box sx={{ textAlign: 'left', mb: 3, bgcolor: '#f8fafc', p: 2, borderRadius: 2 }}>
                <Typography variant="subtitle2" fontWeight={600} gutterBottom>
                  Submitted Documents ({uploadedFiles.length}):
                </Typography>
                <List dense>
                  {uploadedFiles.map((f, i) => (
                    <ListItem key={f.documentId ?? `${f.filename}-${i}`} sx={{ px: 0 }}>
                      <ListItemText
                        primary={f.filename}
                        secondary={`Size: ${formatFileSize(f.fileSizeBytes)} • Ref: ${f.documentId}`}
                      />
                    </ListItem>
                  ))}
                </List>
              </Box>
            )}
            <Typography variant="body2" color="text.secondary">
              You may now close this page safely. Thank you!
            </Typography>
          </CardContent>
        </Card>
      </Container>
    );
  }

  // STEP 1: OTP Verification Gate (only shown when link explicitly requires OTP)
  if (linkStatus.otpRequired && !sessionToken) {
    return (
      <Container maxWidth="sm" sx={{ py: 8 }}>
        <Card sx={{ borderRadius: 3, boxShadow: 4, overflow: 'hidden' }}>
          <Box sx={{ bgcolor: '#0f172a', color: 'white', p: 3, textAlign: 'center' }}>
            <Typography variant="h5" fontWeight={700} data-testid="public-upload.business-name">
              {linkStatus.businessName ?? 'Loan document upload'}
            </Typography>
            <Typography variant="body2" sx={{ opacity: 0.8, mt: 0.5 }}>
              Secure Customer Document Upload
            </Typography>
          </Box>
          <CardContent sx={{ p: 4 }}>
            <Typography variant="h6" fontWeight={600} gutterBottom>
              Two-Step Identity Verification
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
              To safeguard your private financial documents, please enter the one-time verification code (OTP)
              sent to your registered contact:
            </Typography>

            <Box
              sx={{
                bgcolor: '#f1f5f9',
                p: 2,
                borderRadius: 2,
                textAlign: 'center',
                mb: 3,
                border: '1px dashed #cbd5e1',
              }}
            >
              <Typography variant="subtitle1" fontWeight={700} color="#1e293b">
                {displayContact(linkStatus.maskedContact) || 'Your Registered Contact'}
              </Typography>
            </Box>

            {otpError && (
              <Alert severity="error" sx={{ mb: 3 }}>
                {otpError}
              </Alert>
            )}

            <Box component="form" onSubmit={handleVerifyOtp}>
              <TextField
                fullWidth
                label="6-Digit Verification Code"
                placeholder="123456"
                value={otpInput}
                onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                inputProps={{
                  maxLength: 6,
                  style: { fontSize: '1.25rem', letterSpacing: '0.25rem', textAlign: 'center' },
                }}
                autoFocus
                sx={{ mb: 3 }}
              />

              <Button
                type="submit"
                variant="contained"
                size="large"
                fullWidth
                disabled={verifyOtpMutation.isPending || otpInput.length < 6}
                sx={{
                  bgcolor: '#2563eb',
                  py: 1.5,
                  fontWeight: 600,
                  '&:hover': { bgcolor: '#1d4ed8' },
                }}
              >
                {verifyOtpMutation.isPending ? (
                  <CircularProgress size={24} color="inherit" />
                ) : (
                  'Verify Code & Access'
                )}
              </Button>
            </Box>

            <Divider sx={{ my: 3 }} />
            <Typography variant="caption" color="text.secondary" align="center" display="block">
              Expires on {new Date(linkStatus.expiresAt).toLocaleString()} • Bank-grade 256-bit SSL encryption
            </Typography>
          </CardContent>
        </Card>
      </Container>
    );
  }

  const totalItems = effectiveRequestedItems.length;
  const progressPercent = totalItems > 0 ? Math.round((completedItemCount / totalItems) * 100) : 0;
  const activeChecklistItem = effectiveRequestedItems.find(
    (i) => i.checklistItemId === selectedChecklistItemId,
  );
  const activeItemLabel = activeChecklistItem
    ? formatRequestedItemLabel(activeChecklistItem, typeCounts.get(activeChecklistItem.documentTypeCode))
    : '';

  // STEP 2: Document Upload Portal
  return (
    <Container maxWidth="lg" sx={{ py: { xs: 3, md: 5 } }}>
      <Paper
        elevation={0}
        sx={{
          mb: 3,
          p: { xs: 2.5, md: 3 },
          borderRadius: 3,
          background: 'linear-gradient(135deg, #0f172a 0%, #1e3a8a 100%)',
          color: 'white',
        }}
      >
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          justifyContent="space-between"
          alignItems={{ xs: 'flex-start', sm: 'center' }}
          spacing={1.5}
        >
          <Box>
            <Typography variant="overline" sx={{ opacity: 0.8, letterSpacing: 1 }}>
              {linkStatus.businessName ?? 'Secure Customer Document Upload'}
            </Typography>
            <Typography variant="h5" fontWeight={700} data-testid="public-upload.business-name">
              Document Upload Portal
            </Typography>
            <Typography variant="body2" sx={{ opacity: 0.85, mt: 0.5 }}>
              Upload clear, readable copies of your requested documents. Link valid until{' '}
              {new Date(linkStatus.expiresAt).toLocaleString()}.
            </Typography>
          </Box>
          <Chip
            label={`${completedItemCount} of ${totalItems} Uploaded`}
            sx={{
              bgcolor: 'rgba(255,255,255,0.16)',
              color: 'white',
              fontWeight: 700,
              border: '1px solid rgba(255,255,255,0.28)',
            }}
          />
        </Stack>
        {totalItems > 0 && (
          <Box sx={{ mt: 2 }}>
            <LinearProgress
              variant="determinate"
              value={progressPercent}
              sx={{
                height: 6,
                borderRadius: 3,
                bgcolor: 'rgba(255,255,255,0.2)',
                '& .MuiLinearProgress-bar': { bgcolor: '#22c55e', borderRadius: 3 },
              }}
            />
          </Box>
        )}
      </Paper>

      <Box sx={{ display: 'none' }}>
        <PageHeader
          title="Document Upload Portal"
          subtitle="Secure Upload Session Active"
          badge={<Chip label={`${uploadedFiles.length} Uploaded`} color="primary" variant="outlined" />}
        />
      </Box>

      <Grid container spacing={3}>
        {/* Left: Requested Documents Checklist */}
        <Grid item xs={12} md={5}>
          <Card sx={{ borderRadius: 3, boxShadow: 2, height: '100%' }}>
            <CardContent sx={{ p: 3 }}>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
                <ChecklistIcon color="primary" />
                <Typography variant="subtitle1" fontWeight={700}>
                  Requested Documents Checklist
                </Typography>
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>
                Select a document below, preview your file, and upload it securely.
              </Typography>

              <List dense disablePadding>
                {effectiveRequestedItems.map((item) => {
                  const isUploaded =
                    Boolean(item.alreadyUploaded) || sessionUploadedIds.has(item.checklistItemId);
                  const isSelected = selectedChecklistItemId === item.checklistItemId;
                  return (
                    <ListItem
                      key={item.checklistItemId}
                      onClick={() => {
                        setSelectedChecklistItemId(item.checklistItemId);
                        setUploadError(null);
                      }}
                      sx={{
                        bgcolor: isSelected ? '#eff6ff' : isUploaded ? '#f0fdf4' : '#ffffff',
                        border: isSelected
                          ? '2px solid #2563eb'
                          : isUploaded
                            ? '1px solid #86efac'
                            : '1px solid #e2e8f0',
                        mb: 1.25,
                        borderRadius: 2,
                        py: 1.25,
                        px: 1.75,
                        cursor: 'pointer',
                        transition: 'all 0.15s ease-in-out',
                        '&:hover': {
                          bgcolor: isSelected ? '#dbeafe' : '#f8fafc',
                          borderColor: isSelected ? '#1d4ed8' : '#94a3b8',
                        },
                      }}
                    >
                      <ListItemIcon sx={{ minWidth: 34 }}>
                        {isUploaded ? (
                          <CheckCircleIcon color="success" fontSize="small" />
                        ) : (
                          <DescriptionIcon color={isSelected ? 'primary' : 'action'} fontSize="small" />
                        )}
                      </ListItemIcon>
                      <ListItemText
                        primary={
                          <Typography
                            variant="subtitle2"
                            fontWeight={isSelected ? 700 : 600}
                            color={isSelected ? 'primary.main' : 'text.primary'}
                          >
                            {formatRequestedItemLabel(item, typeCounts.get(item.documentTypeCode))}
                          </Typography>
                        }
                        secondary={
                          <Stack direction="row" spacing={0.75} sx={{ mt: 0.75 }} flexWrap="wrap" useFlexGap>
                            <Chip
                              label={item.mandatory ? 'Required' : 'Optional'}
                              size="small"
                              color={item.mandatory ? 'error' : 'default'}
                              variant="outlined"
                              sx={{ height: 20, fontSize: 11 }}
                            />
                            {isUploaded && (
                              <Chip
                                label="Uploaded"
                                size="small"
                                color="success"
                                sx={{ height: 20, fontSize: 11 }}
                              />
                            )}
                            {isSelected && (
                              <Chip
                                label="Selected"
                                size="small"
                                color="primary"
                                sx={{ height: 20, fontSize: 11, fontWeight: 700 }}
                              />
                            )}
                          </Stack>
                        }
                      />
                    </ListItem>
                  );
                })}
              </List>
            </CardContent>
          </Card>
        </Grid>

        {/* Right: Upload + Before-Upload Preview + Uploaded Files */}
        <Grid item xs={12} md={7}>
          <Stack spacing={3}>
            <Card sx={{ borderRadius: 3, boxShadow: 2 }}>
              <CardContent sx={{ p: 3 }}>
                <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <CloudUploadIcon color="primary" />
                    <Typography variant="subtitle1" fontWeight={700}>
                      Upload Document
                    </Typography>
                  </Stack>
                  {activeItemLabel && (
                    <Chip label={activeItemLabel} size="small" color="primary" variant="outlined" />
                  )}
                </Stack>

                {uploadError && (
                  <Alert severity="error" sx={{ mb: 2.5 }} onClose={() => setUploadError(null)}>
                    {uploadError}
                  </Alert>
                )}
                {uploadSuccess && (
                  <Alert severity="success" sx={{ mb: 2.5 }} onClose={() => setUploadSuccess(null)}>
                    {uploadSuccess}
                  </Alert>
                )}

                <Box component="form" onSubmit={handleUploadSubmit}>
                  <Stack spacing={2.5}>
                    <FormControl fullWidth size="small">
                      <InputLabel id="doc-type-label">Select Checklist Item</InputLabel>
                      <Select
                        labelId="doc-type-label"
                        value={selectedChecklistItemId}
                        label="Select Checklist Item"
                        onChange={(e) => setSelectedChecklistItemId(e.target.value)}
                      >
                        {effectiveRequestedItems.map((item) => (
                          <MenuItem key={item.checklistItemId} value={item.checklistItemId}>
                            {formatRequestedItemLabel(item, typeCounts.get(item.documentTypeCode))}{' '}
                            {item.mandatory ? '(Required)' : '(Optional)'}
                          </MenuItem>
                        ))}
                      </Select>
                    </FormControl>

                    {/* Drag and Drop Zone */}
                    <Box
                      data-testid="public-upload.dropzone"
                      onDragEnter={handleDragOver}
                      onDragOver={handleDragOver}
                      onDragLeave={handleDragLeave}
                      onDrop={handleDrop}
                      onClick={() => fileInputRef.current?.click()}
                      sx={{
                        border: isDragging ? '2px dashed #2563eb' : '2px dashed #cbd5e1',
                        borderRadius: 2.5,
                        p: { xs: 3, sm: 4 },
                        textAlign: 'center',
                        bgcolor: isDragging ? '#eff6ff' : '#f8fafc',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease-in-out',
                        '&:hover': { bgcolor: '#f1f5f9', borderColor: '#64748b' },
                      }}
                    >
                      <input
                        ref={fileInputRef}
                        id="public-file-input"
                        type="file"
                        accept=".pdf,.png,.jpg,.jpeg"
                        style={{ display: 'none' }}
                        onChange={handleFileChange}
                      />
                      <CloudUploadIcon
                        sx={{ fontSize: 42, color: isDragging ? 'primary.main' : 'text.secondary', mb: 1 }}
                      />
                      <Typography variant="body1" fontWeight={600} color="text.primary">
                        {isDragging
                          ? 'Drop your file here'
                          : selectedFile
                            ? 'Drag a different file or click to replace'
                            : 'Drag & drop your file here, or click to browse'}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                        Supported formats: PDF, PNG, JPG (Max 15MB)
                      </Typography>
                    </Box>

                    {/* Live Preview Before Upload */}
                    {selectedFile && (
                      <Paper
                        variant="outlined"
                        data-testid="public-upload.staged-preview"
                        sx={{ p: 2, borderRadius: 2, bgcolor: '#ffffff', borderColor: '#cbd5e1' }}
                      >
                        <Stack
                          direction="row"
                          justifyContent="space-between"
                          alignItems="center"
                          spacing={1}
                          sx={{ mb: stagedPreviewUrl ? 1.5 : 0 }}
                        >
                          <Box sx={{ minWidth: 0 }}>
                            <Typography variant="subtitle2" fontWeight={700} noWrap>
                              Ready to upload: {selectedFile.name}
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                              {formatFileSize(selectedFile.size)} • {selectedFile.type || 'Document'}
                            </Typography>
                          </Box>
                          <Stack direction="row" spacing={0.5} flexShrink={0}>
                            {stagedPreviewUrl && (isImageFile(selectedFile) || isPdfFile(selectedFile)) && (
                              <Tooltip title="Expand preview">
                                <IconButton
                                  size="small"
                                  color="primary"
                                  aria-label="Preview selected file"
                                  onClick={() =>
                                    setPreviewTarget({
                                      filename: selectedFile.name,
                                      mimeType: selectedFile.type,
                                      url: stagedPreviewUrl,
                                    })
                                  }
                                >
                                  <VisibilityIcon fontSize="small" />
                                </IconButton>
                              </Tooltip>
                            )}
                            <Tooltip title="Remove selected file">
                              <IconButton
                                size="small"
                                color="error"
                                aria-label="Remove selected file"
                                onClick={handleClearSelectedFile}
                              >
                                <DeleteOutlineIcon fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          </Stack>
                        </Stack>

                        {stagedPreviewUrl && isImageFile(selectedFile) && (
                          <Box
                            sx={{
                              border: '1px solid #e2e8f0',
                              borderRadius: 1.5,
                              bgcolor: '#f8fafc',
                              p: 1,
                              textAlign: 'center',
                              cursor: 'pointer',
                            }}
                            onClick={() =>
                              setPreviewTarget({
                                filename: selectedFile.name,
                                mimeType: selectedFile.type,
                                url: stagedPreviewUrl,
                              })
                            }
                          >
                            <Box
                              component="img"
                              src={stagedPreviewUrl}
                              alt={`Preview of ${selectedFile.name}`}
                              sx={{
                                maxWidth: '100%',
                                maxHeight: 240,
                                objectFit: 'contain',
                                borderRadius: 1,
                              }}
                            />
                          </Box>
                        )}

                        {stagedPreviewUrl && isPdfFile(selectedFile) && (
                          <Box sx={{ border: '1px solid #e2e8f0', borderRadius: 1.5, overflow: 'hidden' }}>
                            <Box
                              component="iframe"
                              src={stagedPreviewUrl}
                              title={`Preview of ${selectedFile.name}`}
                              sx={{ width: '100%', height: 260, border: 0, display: 'block' }}
                            />
                            <Box sx={{ px: 1.5, py: 0.75, bgcolor: '#f8fafc', textAlign: 'right' }}>
                              <Button
                                size="small"
                                href={stagedPreviewUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                endIcon={<OpenInNewIcon fontSize="small" />}
                              >
                                Open PDF in new tab
                              </Button>
                            </Box>
                          </Box>
                        )}
                      </Paper>
                    )}

                    <Button
                      type="submit"
                      variant="contained"
                      size="large"
                      disabled={!selectedFile || uploadFileMutation.isPending}
                      sx={{
                        py: 1.4,
                        fontWeight: 600,
                        bgcolor: '#2563eb',
                        '&:hover': { bgcolor: '#1d4ed8' },
                      }}
                    >
                      {uploadFileMutation.isPending ? (
                        <CircularProgress size={24} color="inherit" />
                      ) : (
                        'Securely Upload Document'
                      )}
                    </Button>
                  </Stack>
                </Box>
              </CardContent>
            </Card>

            {/* Uploaded Files List with Preview */}
            {uploadedFiles.length > 0 && (
              <Card sx={{ borderRadius: 3, boxShadow: 2 }}>
                <CardContent sx={{ p: 3 }}>
                  <Typography variant="subtitle1" fontWeight={700} gutterBottom>
                    Uploaded in this Session ({uploadedFiles.length})
                  </Typography>
                  <List dense disablePadding>
                    {uploadedFiles.map((file, idx) => {
                      const matchedItem = effectiveRequestedItems.find(
                        (i) => i.checklistItemId === file.checklistItemId,
                      );
                      const categoryLabel = matchedItem
                        ? formatRequestedItemLabel(matchedItem, typeCounts.get(matchedItem.documentTypeCode))
                        : file.checklistItemId;
                      return (
                        <ListItem
                          key={file.documentId ?? `${file.checklistItemId}-${idx}`}
                          divider={idx < uploadedFiles.length - 1}
                          sx={{ px: 0 }}
                          secondaryAction={
                            <Stack direction="row" spacing={1} alignItems="center">
                              {file.previewUrl &&
                                (isImageFile({ name: file.filename, type: file.mimeType }) ||
                                  isPdfFile({ name: file.filename, type: file.mimeType })) && (
                                  <Button
                                    size="small"
                                    variant="outlined"
                                    startIcon={<VisibilityIcon fontSize="small" />}
                                    onClick={() =>
                                      setPreviewTarget({
                                        filename: file.filename,
                                        mimeType: file.mimeType,
                                        url: file.previewUrl!,
                                      })
                                    }
                                  >
                                    View
                                  </Button>
                                )}
                              <Chip label="Uploaded" size="small" color="success" variant="outlined" />
                            </Stack>
                          }
                        >
                          <ListItemIcon sx={{ minWidth: 34 }}>
                            <CheckCircleIcon color="success" fontSize="small" />
                          </ListItemIcon>
                          <ListItemText
                            primary={file.filename}
                            secondary={`${categoryLabel} • ${formatFileSize(file.fileSizeBytes)}`}
                            sx={{ pr: 14 }}
                          />
                        </ListItem>
                      );
                    })}
                  </List>
                </CardContent>
              </Card>
            )}

            <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
              <Button
                variant="contained"
                color="success"
                size="large"
                onClick={() => setIsCompleted(true)}
                disabled={completedItemCount === 0}
                sx={{ fontWeight: 600, px: 4 }}
              >
                Complete Submission
              </Button>
            </Box>
          </Stack>
        </Grid>
      </Grid>

      {/* Full Document Preview Dialog */}
      <Dialog open={Boolean(previewTarget)} onClose={() => setPreviewTarget(null)} maxWidth="md" fullWidth>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <Typography variant="subtitle1" fontWeight={700} noWrap sx={{ pr: 2 }}>
            {previewTarget?.filename}
          </Typography>
          <IconButton size="small" aria-label="Close preview" onClick={() => setPreviewTarget(null)}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers sx={{ bgcolor: '#f8fafc', textAlign: 'center' }}>
          {previewTarget && isImageFile({ name: previewTarget.filename, type: previewTarget.mimeType }) && (
            <Box
              component="img"
              src={previewTarget.url}
              alt={previewTarget.filename}
              sx={{ maxWidth: '100%', maxHeight: '72vh', objectFit: 'contain' }}
            />
          )}
          {previewTarget && isPdfFile({ name: previewTarget.filename, type: previewTarget.mimeType }) && (
            <Box
              component="iframe"
              src={previewTarget.url}
              title={previewTarget.filename}
              sx={{ width: '100%', height: '72vh', border: 0 }}
            />
          )}
        </DialogContent>
        <DialogActions>
          {previewTarget && (
            <Button
              href={previewTarget.url}
              target="_blank"
              rel="noopener noreferrer"
              endIcon={<OpenInNewIcon fontSize="small" />}
            >
              Open in new tab
            </Button>
          )}
          <Button variant="contained" onClick={() => setPreviewTarget(null)}>
            Close
          </Button>
        </DialogActions>
      </Dialog>
    </Container>
  );
}
