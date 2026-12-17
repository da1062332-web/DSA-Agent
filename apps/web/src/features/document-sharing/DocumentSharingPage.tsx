// apps/web/src/features/document-sharing/DocumentSharingPage.tsx
// Document sharing: customer upload links and case share packages; QA plan Module 14.
// The forms pick a real application, its open checklist items and a lender from the API: nothing is typed or prefilled from
// fixtures. Opening /document-sharing?applicationId=…&action=upload-link (from a customer or application page) starts a link.
import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControl,
  FormControlLabel,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  Switch,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { DataTable, PageHeader } from '../../ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, errorText, newIdempotencyKey } from '../../api/client';
import { Can } from '../../shell/Can';
import { useMe, hasPermission, moduleEnabled } from '../../api/useMe';
import { ApplicationName, displayEmail } from '../../shell/display';
import type { ExternalShareRecord, UploadLinkRecord } from '@dsa/contracts';
import { useLookup } from '../admin/api';
import { ApplicationSelect } from '../applications/ApplicationSelect';
import { ConnectorSelect } from '../connectors/ConnectorSelect';
import { useChecklist } from '../documents/api';
import { readable } from '../documents/model';
import { RowAction } from '../../shell/RowAction';
import { CUSTOMER_UPLOAD_LINKS_OPEN, UPLOAD_LINKS_OFF_TEXT } from './upload-links-state';
import {
  countUploadedDocuments,
  defaultSharePurpose,
  pickPrimaryContact,
  type ShareLenderContact,
} from './share-contact';

/** Checklist items a customer can still send: nothing accepted, waived or not applicable. */
const OPEN_FOR_UPLOAD = ['PENDING', 'REJECTED', 'EXPIRED', 'SUBMITTED'];

export function DocumentSharingPage() {
  const queryClient = useQueryClient();
  const [tabIndex, setTabIndex] = useState(0);

  // Modals
  const [isLinkModalOpen, setIsLinkModalOpen] = useState(false);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; severity: 'success' | 'error' } | null>(null);

  const [params, setParams] = useSearchParams();
  const fromUrl = params.get('applicationId') ?? '';

  // Link form state
  const [linkAppId, setLinkAppId] = useState(fromUrl);
  const [linkItems, setLinkItems] = useState<string[]>([]);
  const [linkHours, setLinkHours] = useState(48);
  const [linkMaxUses, setLinkMaxUses] = useState(5);
  const [linkOtpRequired, setLinkOtpRequired] = useState(true);
  const [createdLinkResult, setCreatedLinkResult] = useState<any | null>(null);

  const toggleChecklistItem = (itemId: string) =>
    setLinkItems((current) =>
      current.includes(itemId) ? current.filter((id) => id !== itemId) : [...current, itemId],
    );
  const checklist = useChecklist(linkAppId || null);
  // TC-WF3-026: the same document type can be asked of two applicants (two PAN cards), so each item says whose it is.
  const linkParties = useLookup<{ id: string; role: string; removedAt: string | null }>(
    `/v1/applications/${linkAppId}/parties`,
    {},
    Boolean(linkAppId),
  );
  const partyRoleLabel = useMemo(() => {
    const names: Record<string, string> = {
      PRIMARY: 'Primary applicant',
      CO_APPLICANT: 'Co-applicant',
      GUARANTOR: 'Guarantor',
    };
    const map = new Map<string, string>();
    for (const p of linkParties.data ?? []) {
      if (p.removedAt === null) map.set(p.id, names[p.role] ?? p.role);
    }
    return map;
  }, [linkParties.data]);
  const uploadable = (checklist.data?.data ?? []).filter((i) => OPEN_FOR_UPLOAD.includes(i.status));
  const uploadableCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of uploadable) {
      map.set(item.documentTypeCode, (map.get(item.documentTypeCode) || 0) + 1);
    }
    return map;
  }, [uploadable]);

  const getChipLabel = (item: (typeof uploadable)[number]) => {
    const base = readable(item.documentTypeCode);
    const total = uploadableCounts.get(item.documentTypeCode) || 1;
    let label = base;
    if (item.documentTypeCode === 'SALARY_SLIP' && (total > 1 || item.requiredCount > 1)) {
      label = `${base} (Month ${item.ordinal} of ${item.requiredCount || total})`;
    } else if (item.documentTypeCode === 'BANK_STATEMENT' && item.periodMonths) {
      label = `${base} (Last ${item.periodMonths} Months)`;
    }
    const who = partyRoleLabel.get(item.partyId);
    return `${label}${who ? ` · ${who}` : ''}${item.mandatory ? '' : ' (optional)'}`;
  };

  const [linkKey, setLinkKey] = useState(newIdempotencyKey);

  // Share form state
  const [shareAppId, setShareAppId] = useState(fromUrl);
  const [shareRecipientType, setShareRecipientType] = useState('LENDER');
  const [shareRecipientId, setShareRecipientId] = useState('');
  const [selectedContactId, setSelectedContactId] = useState('');
  const [shareRecipientName, setShareRecipientName] = useState('');
  const [shareRecipientEmail, setShareRecipientEmail] = useState('');
  const [showShareOptions, setShowShareOptions] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const isBankRecipient = shareRecipientType === 'LENDER' || shareRecipientType === 'CO_LENDER';
  const shareChecklist = useChecklist(isShareModalOpen && shareAppId ? shareAppId : null);
  const shareUploadedCount = countUploadedDocuments(shareChecklist.data?.data ?? []);
  const hasNoUploadedDocs = Boolean(
    shareAppId && shareChecklist.isFetched && !shareChecklist.isError && shareUploadedCount === 0,
  );
  const lenders = useLookup<{ id: string; name: string; status?: string }>(
    '/v1/lenders',
    {},
    isShareModalOpen,
  );
  const lenderContacts = useQuery({
    queryKey: ['lenders', shareRecipientId, 'contacts'],
    queryFn: () =>
      apiFetch<{ data: ShareLenderContact[] }>(`/v1/lenders/${shareRecipientId}/contacts`).then(
        (r) => r.data ?? [],
      ),
    enabled: isShareModalOpen && isBankRecipient && Boolean(shareRecipientId),
  });
  const [shareKey, setShareKey] = useState(newIdempotencyKey);

  useEffect(() => {
    if (!isShareModalOpen || !isBankRecipient || !shareRecipientId) return;
    const primary = pickPrimaryContact(lenderContacts.data ?? []);
    if (primary) {
      setSelectedContactId(primary.id);
      setShareRecipientName(primary.name);
      setShareRecipientEmail(primary.email ?? '');
    }
  }, [isShareModalOpen, isBankRecipient, shareRecipientId, lenderContacts.data]);

  // A link from a customer or application page opens the upload-link form for that application.
  useEffect(() => {
    if (fromUrl && params.get('action') === 'upload-link' && CUSTOMER_UPLOAD_LINKS_OPEN) {
      setIsLinkModalOpen(true);
      params.delete('action');
      setParams(params, { replace: true });
    }
    // Only on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [sharePurpose, setSharePurpose] = useState('LENDER_SUBMISSION');
  const [shareDays, setShareDays] = useState(7);

  // Queries
  const {
    data: uploadLinksData,
    isLoading: isLoadingLinks,
    isError: isLinksError,
    error: linksError,
  } = useQuery({
    queryKey: ['upload-links'],
    queryFn: () => apiFetch<{ data: UploadLinkRecord[] }>('/v1/upload-links'),
  });

  const me = useMe().data;
  const canShare = hasPermission(me, 'share.create') || hasPermission(me, 'customer.read');

  const {
    data: sharesData,
    isLoading: isLoadingShares,
    isError: isSharesError,
    error: sharesError,
  } = useQuery({
    queryKey: ['shares'],
    queryFn: () => apiFetch<{ data: ExternalShareRecord[] }>('/v1/shares'),
    enabled: Boolean(canShare && tabIndex === 1),
  });

  // Mutations
  const createLinkMutation = useMutation({
    meta: { successMessage: 'Upload link created.' },
    mutationFn: (payload: any) =>
      apiFetch<UploadLinkRecord & { uploadUrl: string; generatedOtp?: string }>('/v1/upload-links', {
        method: 'POST',
        idempotencyKey: linkKey,
        body: payload,
      }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['upload-links'] });
      setLinkKey(newIdempotencyKey());
      setCreatedLinkResult(data);
      setFeedback({ message: 'Upload link generated successfully!', severity: 'success' });
    },
    onError: (err: any) => {
      setFeedback({ message: errorText(err), severity: 'error' });
    },
  });

  const revokeLinkMutation = useMutation({
    meta: { successMessage: 'Upload link cancelled.' },
    mutationFn: (id: string) => apiFetch(`/v1/upload-links/${id}/revocation`, { method: 'POST' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['upload-links'] });
      setFeedback({ message: 'Upload link cancelled successfully.', severity: 'success' });
    },
    onError: (err: any) => {
      setFeedback({ message: errorText(err), severity: 'error' });
    },
  });

  const createShareMutation = useMutation({
    meta: { successMessage: 'Share created.' },
    mutationFn: (payload: any) =>
      apiFetch<ExternalShareRecord>('/v1/shares', {
        method: 'POST',
        idempotencyKey: shareKey,
        body: payload,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['shares'] });
      setShareKey(newIdempotencyKey());
      setShareError(null);
      setIsShareModalOpen(false);
      setFeedback({
        message: 'Case share package created.',
        severity: 'success',
      });
    },
    onError: (err: any) => {
      setShareError(errorText(err));
    },
  });

  const revokeShareMutation = useMutation({
    meta: { successMessage: 'Sharing stopped.' },
    mutationFn: (id: string) => apiFetch(`/v1/shares/${id}/revocation`, { method: 'POST' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['shares'] });
      setFeedback({ message: 'Case sharing stopped.', severity: 'success' });
    },
    onError: (err: any) => {
      setFeedback({ message: errorText(err), severity: 'error' });
    },
  });

  const handleCreateLink = (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkAppId || linkItems.length === 0) {
      setFeedback({
        message: 'Choose an application and at least one document to request.',
        severity: 'error',
      });
      return;
    }
    createLinkMutation.mutate({
      applicationId: linkAppId,
      checklistItemIds: linkItems,
      expiresInHours: linkHours,
      maxUses: linkMaxUses,
      otpRequired: linkOtpRequired,
    });
  };

  const handleCreateShare = (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !shareAppId ||
      !shareRecipientId.trim() ||
      !shareRecipientName.trim() ||
      !shareRecipientEmail.trim()
    ) {
      setShareError('Fill in the application, recipient, contact name and email.');
      return;
    }
    setShareError(null);
    const expiresInDays = Math.min(30, Math.max(1, Math.round(shareDays) || 7));
    createShareMutation.mutate({
      applicationId: shareAppId,
      recipientType: shareRecipientType,
      recipientId: shareRecipientId.trim(),
      recipientContact: {
        name: shareRecipientName.trim(),
        email: shareRecipientEmail.trim(),
      },
      purpose: sharePurpose,
      expiresInDays,
    });
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setFeedback({ message: 'Copied to clipboard!', severity: 'success' });
  };

  return (
    <Box>
      <PageHeader
        title="Document Sharing"
        subtitle="Secure upload links for customers, and consent-checked case packages for banking partners"
        actions={
          <Stack direction="row" spacing={1.5}>
            <Can action="share.create">
              <Button
                variant="outlined"
                onClick={() => {
                  setShareError(null);
                  setIsShareModalOpen(true);
                }}
              >
                + Create Share Package
              </Button>
            </Can>
            {CUSTOMER_UPLOAD_LINKS_OPEN && (
              <Can action="document.upload">
                <Button
                  variant="contained"
                  onClick={() => {
                    setCreatedLinkResult(null);
                    setIsLinkModalOpen(true);
                  }}
                  data-testid="sharing.link.open"
                >
                  + Generate Upload Link
                </Button>
              </Can>
            )}
          </Stack>
        }
      />

      {(isLinksError || isSharesError) && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {errorText(linksError ?? sharesError)}
        </Alert>
      )}

      {feedback && (
        <Alert severity={feedback.severity} onClose={() => setFeedback(null)} sx={{ mb: 3 }}>
          {feedback.message}
        </Alert>
      )}

      {/* Tabs */}
      <Box sx={{ borderBottom: 1, borderColor: 'divider', mb: 3 }}>
        <Tabs value={tabIndex} onChange={(_, val) => setTabIndex(val)}>
          <Tab label="Customer Upload Links" />
          <Tab label="Case Share Packages" />
        </Tabs>
      </Box>

      {/* Tab 1: Upload Links */}
      {tabIndex === 0 && (
        <Card elevation={0} sx={{ border: '1px solid #e0e0e0', borderRadius: 2 }}>
          <CardContent sx={{ p: 0 }}>
            {isLoadingLinks ? (
              <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
                <CircularProgress />
              </Box>
            ) : !uploadLinksData?.data?.length ? (
              <Box sx={{ textAlign: 'center', py: 6 }}>
                <Typography color="text.secondary">No customer upload links created yet.</Typography>
                {CUSTOMER_UPLOAD_LINKS_OPEN ? (
                  <Button sx={{ mt: 1.5 }} variant="text" onClick={() => setIsLinkModalOpen(true)}>
                    Generate your first upload link
                  </Button>
                ) : (
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }} data-testid="sharing.link.off">
                    {UPLOAD_LINKS_OFF_TEXT}
                  </Typography>
                )}
              </Box>
            ) : (
              <DataTable<(typeof uploadLinksData.data)[number]>
                dataTestId="docshare.table.links"
                data={uploadLinksData.data}
                keyExtractor={(link) => link.id}
                columns={[
                  {
                    id: 'application',
                    header: 'Application',
                    render: (link) => <ApplicationName id={link.applicationId} linkToApp />,
                  },
                  {
                    id: 'items',
                    header: 'Items Requested',
                    render: (link) => {
                      if (link.itemDetails && link.itemDetails.length > 0) {
                        const counts = new Map<string, number>();
                        for (const d of link.itemDetails) {
                          counts.set(d.documentTypeCode, (counts.get(d.documentTypeCode) || 0) + 1);
                        }
                        const tags = Array.from(counts.entries()).map(([code, count]) => ({
                          code,
                          label: count > 1 ? `${readable(code)} (${count})` : readable(code),
                          count,
                        }));
                        return (
                          <Tooltip
                            title={
                              <Box sx={{ p: 0.5 }}>
                                <Typography
                                  variant="caption"
                                  fontWeight={700}
                                  display="block"
                                  sx={{ mb: 0.5 }}
                                >
                                  Requested Documents ({link.items.length}):
                                </Typography>
                                {link.itemDetails.map((item, idx) => (
                                  <Typography
                                    key={`${item.documentTypeCode}-${item.ordinal || idx}-${idx}`}
                                    variant="caption"
                                    display="block"
                                  >
                                    • {readable(item.documentTypeCode)}
                                    {counts.get(item.documentTypeCode)! > 1
                                      ? item.documentTypeCode === 'SALARY_SLIP'
                                        ? ` (Month ${item.ordinal} of ${counts.get(item.documentTypeCode)})`
                                        : ` (#${item.ordinal})`
                                      : ''}
                                  </Typography>
                                ))}
                              </Box>
                            }
                            arrow
                          >
                            <Stack
                              direction="row"
                              spacing={0.5}
                              flexWrap="wrap"
                              useFlexGap
                              sx={{ maxWidth: 300 }}
                            >
                              {tags.map((t) => (
                                <Chip
                                  key={t.code}
                                  label={t.label}
                                  size="small"
                                  variant="outlined"
                                  color="primary"
                                  sx={{ fontSize: '0.75rem', height: 24 }}
                                />
                              ))}
                            </Stack>
                          </Tooltip>
                        );
                      }
                      return (
                        <Chip
                          label={`${link.items.length} items`}
                          size="small"
                          variant="outlined"
                          sx={{ fontSize: '0.75rem', height: 24 }}
                        />
                      );
                    },
                  },
                  { id: 'uses', header: 'Uses / Max', render: (link) => `${link.uses} / ${link.maxUses}` },
                  {
                    id: 'expires',
                    header: 'Expires At',
                    render: (link) => new Date(link.expiresAt).toLocaleString(),
                  },
                  {
                    id: 'status',
                    header: 'Status',
                    render: (link) => {
                      const isExpired = new Date(link.expiresAt) < new Date();
                      const isRevoked = Boolean(link.revokedAt);
                      const isLocked = Boolean(link.lockedAt);
                      const isExhausted = link.uses >= link.maxUses;
                      if (isRevoked) return <Chip label="REVOKED" color="error" size="small" />;
                      if (isLocked) return <Chip label="LOCKED" color="error" size="small" />;
                      if (isExpired) return <Chip label="EXPIRED" color="default" size="small" />;
                      if (isExhausted) return <Chip label="COMPLETED" color="info" size="small" />;
                      return <Chip label="ACTIVE" color="success" size="small" />;
                    },
                  },
                  {
                    id: 'actions',
                    header: 'Actions',
                    align: 'right',
                    render: (link) => {
                      const isExpired = new Date(link.expiresAt) < new Date();
                      const isRevoked = Boolean(link.revokedAt);
                      const isLocked = Boolean(link.lockedAt);
                      const isExhausted = link.uses >= link.maxUses;
                      return (
                        <RowAction
                          allowed={!isRevoked && !isExpired && !isLocked && !isExhausted}
                          action="document.upload"
                        >
                          <Button
                            size="small"
                            color="error"
                            onClick={() => revokeLinkMutation.mutate(link.id)}
                            data-testid="sharing.link.revoke"
                          >
                            Remove access
                          </Button>
                        </RowAction>
                      );
                    },
                  },
                ]}
              />
            )}
          </CardContent>
        </Card>
      )}

      {/* Tab 2: Case Share Packages */}
      {tabIndex === 1 && (
        <Card elevation={0} sx={{ border: '1px solid #e0e0e0', borderRadius: 2 }}>
          <CardContent sx={{ p: 0 }}>
            {isLoadingShares ? (
              <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
                <CircularProgress />
              </Box>
            ) : !sharesData?.data?.length ? (
              <Box sx={{ textAlign: 'center', py: 6 }}>
                <Typography color="text.secondary">No external share packages created yet.</Typography>
                <Button sx={{ mt: 1.5 }} variant="text" onClick={() => setIsShareModalOpen(true)}>
                  Create a banking partner share package
                </Button>
              </Box>
            ) : (
              <DataTable<(typeof sharesData.data)[number]>
                dataTestId="docshare.table.shares"
                data={sharesData.data}
                keyExtractor={(share) => share.id}
                columns={[
                  {
                    id: 'application',
                    header: 'Application',
                    render: (share) => <ApplicationName id={share.applicationId} linkToApp />,
                  },
                  {
                    id: 'recipient',
                    header: 'Recipient',
                    render: (share) => (
                      <>
                        <Typography variant="body2" fontWeight={600}>
                          {share.recipientContact.name}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {displayEmail(share.recipientContact.email)}
                        </Typography>
                      </>
                    ),
                  },
                  {
                    id: 'purpose',
                    header: 'Purpose',
                    render: (share) => <Chip label={share.purpose} size="small" variant="outlined" />,
                  },
                  {
                    id: 'consent',
                    header: 'Consent Verified',
                    render: (share) => (
                      <Chip label={`${share.consentIds.length} Active`} color="info" size="small" />
                    ),
                  },
                  {
                    id: 'expires',
                    header: 'Expires At',
                    render: (share) => new Date(share.expiresAt).toLocaleDateString(),
                  },
                  {
                    id: 'status',
                    header: 'Status',
                    render: (share) => {
                      const isExpired = new Date(share.expiresAt) < new Date();
                      if (share.revokedAt) return <Chip label="REVOKED" color="error" size="small" />;
                      if (isExpired) return <Chip label="EXPIRED" color="default" size="small" />;
                      return <Chip label="ACTIVE" color="success" size="small" />;
                    },
                  },
                  {
                    id: 'actions',
                    header: 'Actions',
                    align: 'right',
                    render: (share) => {
                      const isExpired = new Date(share.expiresAt) < new Date();
                      const isRevoked = Boolean(share.revokedAt);
                      return (
                        <RowAction allowed={!isRevoked && !isExpired} action="share.create">
                          <Button
                            size="small"
                            color="error"
                            onClick={() => revokeShareMutation.mutate(share.id)}
                          >
                            Remove access
                          </Button>
                        </RowAction>
                      );
                    },
                  },
                ]}
              />
            )}
          </CardContent>
        </Card>
      )}

      {/* Modal: Generate Upload Link */}
      <Dialog open={isLinkModalOpen} onClose={() => setIsLinkModalOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Generate Customer Upload Link</DialogTitle>
        <DialogContent dividers>
          {createdLinkResult ? (
            <Stack spacing={2.5}>
              <Alert severity="success">
                Customer upload link generated successfully! Share this link with the applicant.
              </Alert>
              <Box sx={{ p: 2, bgcolor: '#f5f5f5', borderRadius: 1.5 }}>
                <Typography variant="caption" color="text.secondary">
                  Public Upload URL
                </Typography>
                <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5 }}>
                  <Typography
                    variant="body2"
                    sx={{ fontFamily: 'monospace', wordBreak: 'break-all', flexGrow: 1 }}
                  >
                    {window.location.origin}
                    {createdLinkResult.uploadUrl}
                  </Typography>
                  <Button
                    size="small"
                    variant="contained"
                    onClick={() => copyToClipboard(`${window.location.origin}${createdLinkResult.uploadUrl}`)}
                  >
                    Copy
                  </Button>
                </Stack>
              </Box>

              {createdLinkResult.generatedOtp && (
                <Box sx={{ p: 2, bgcolor: '#e8f4fd', borderRadius: 1.5 }}>
                  <Typography variant="caption" color="text.secondary">
                    Demonstration OTP (Simulated)
                  </Typography>
                  <Typography variant="h5" fontWeight={700} sx={{ letterSpacing: 2, mt: 0.5 }}>
                    {createdLinkResult.generatedOtp}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    (Use this 6-digit code on the public verification screen)
                  </Typography>
                </Box>
              )}
            </Stack>
          ) : (
            <Box component="form" onSubmit={handleCreateLink}>
              <Stack spacing={2.5}>
                <ApplicationSelect
                  required
                  value={linkAppId}
                  onChange={(id) => {
                    setLinkAppId(id);
                    setLinkItems([]);
                  }}
                  testId="sharing.link.application"
                />

                <Box>
                  <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                    <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
                      Documents to request (click to select):
                    </Typography>
                    {uploadable.length > 0 && (
                      <Button
                        size="small"
                        variant="text"
                        sx={{ textTransform: 'none', py: 0, minHeight: 0, fontSize: '0.75rem' }}
                        onClick={() => {
                          if (linkItems.length === uploadable.length) {
                            setLinkItems([]);
                          } else {
                            setLinkItems(uploadable.map((i) => i.id));
                          }
                        }}
                      >
                        {linkItems.length === uploadable.length ? 'Deselect All' : 'Select All'}
                      </Button>
                    )}
                  </Stack>
                  {!linkAppId ? (
                    <Typography variant="body2" color="text.secondary">
                      Choose an application first.
                    </Typography>
                  ) : checklist.isLoading ? (
                    <CircularProgress size={20} />
                  ) : uploadable.length === 0 ? (
                    <Typography variant="body2" color="text.secondary">
                      {checklist.isError
                        ? errorText(checklist.error)
                        : "Nothing is outstanding on this application's checklist."}
                    </Typography>
                  ) : (
                    <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                      {uploadable.map((item) => {
                        const selected = linkItems.includes(item.id);
                        return (
                          <Chip
                            key={item.id}
                            label={getChipLabel(item)}
                            size="small"
                            color={selected ? 'primary' : 'default'}
                            variant={selected ? 'filled' : 'outlined'}
                            onClick={() => toggleChecklistItem(item.id)}
                            clickable
                            data-testid="sharing.link.item"
                          />
                        );
                      })}
                    </Stack>
                  )}
                </Box>

                <Stack direction="row" spacing={2}>
                  <FormControl fullWidth>
                    <InputLabel id="document-sharing-expires-in">Expires In</InputLabel>
                    <Select
                      labelId="document-sharing-expires-in"
                      value={linkHours}
                      label="Expires In"
                      onChange={(e) => setLinkHours(Number(e.target.value))}
                    >
                      <MenuItem value={24}>24 Hours</MenuItem>
                      <MenuItem value={48}>48 Hours (2 Days)</MenuItem>
                      <MenuItem value={72}>72 Hours (3 Days)</MenuItem>
                      <MenuItem value={168}>7 Days</MenuItem>
                    </Select>
                  </FormControl>

                  <TextField
                    label="Max Uploads"
                    type="number"
                    fullWidth
                    value={linkMaxUses}
                    onChange={(e) => setLinkMaxUses(Number(e.target.value))}
                  />
                </Stack>

                <FormControlLabel
                  control={
                    <Switch
                      checked={linkOtpRequired}
                      onChange={(e) => setLinkOtpRequired(e.target.checked)}
                    />
                  }
                  label="Mandatory 6-digit OTP Verification before document upload"
                />
              </Stack>
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setIsLinkModalOpen(false)}>Close</Button>
          {!createdLinkResult && (
            <Button
              variant="contained"
              onClick={handleCreateLink}
              disabled={createLinkMutation.isPending}
              data-testid="sharing.link.submit"
            >
              {createLinkMutation.isPending ? 'Generating...' : 'Generate Link'}
            </Button>
          )}
        </DialogActions>
      </Dialog>

      {/* Modal: Create Share Package */}
      <Dialog open={isShareModalOpen} onClose={() => setIsShareModalOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Create Case Share Package</DialogTitle>
        <DialogContent dividers>
          <Box component="form" onSubmit={handleCreateShare}>
            <Stack spacing={2.5}>
              <Alert severity="info">
                Requires active customer consent to share documents with this recipient.
              </Alert>

              {shareError && (
                <Alert severity="error" onClose={() => setShareError(null)}>
                  {shareError}
                </Alert>
              )}

              <ApplicationSelect
                required
                value={shareAppId}
                onChange={(id) => {
                  setShareAppId(id);
                  setShareError(null);
                }}
                testId="sharing.share.application"
              />

              {hasNoUploadedDocs && (
                <Alert severity="warning">
                  No documents have been uploaded on this application yet. Upload at least one document on the
                  application checklist before creating a share package.
                </Alert>
              )}

              {shareAppId && shareUploadedCount > 0 && (
                <Typography variant="caption" color="text.secondary">
                  {shareUploadedCount} uploaded document{shareUploadedCount === 1 ? '' : 's'} ready to share.
                </Typography>
              )}

              <Stack direction="row" spacing={2}>
                <FormControl fullWidth>
                  <InputLabel id="document-sharing-recipient-type">Recipient Type</InputLabel>
                  <Select
                    labelId="document-sharing-recipient-type"
                    value={shareRecipientType}
                    label="Recipient Type"
                    onChange={(e) => {
                      const next = e.target.value;
                      setShareRecipientType(next);
                      setShareRecipientId('');
                      setSelectedContactId('');
                      setShareRecipientName('');
                      setShareRecipientEmail('');
                      setSharePurpose(defaultSharePurpose(next));
                      setShareError(null);
                    }}
                  >
                    <MenuItem value="LENDER">Banking partner</MenuItem>
                    <MenuItem value="CO_LENDER">Co-lending partner</MenuItem>
                    {moduleEnabled(me, 'MOD-CON') && <MenuItem value="PARTNER">Partner</MenuItem>}
                    <MenuItem value="AUDITOR">Auditor</MenuItem>
                  </Select>
                </FormControl>

                {isBankRecipient ? (
                  <TextField
                    select
                    label="Banking partner"
                    fullWidth
                    required
                    value={shareRecipientId}
                    onChange={(e) => {
                      setShareRecipientId(e.target.value);
                      setSelectedContactId('');
                      setShareRecipientName('');
                      setShareRecipientEmail('');
                      setShareError(null);
                    }}
                    disabled={lenders.isPending}
                    helperText={lenders.isError ? errorText(lenders.error) : undefined}
                  >
                    {(lenders.data ?? []).map((l) => (
                      <MenuItem key={l.id} value={l.id}>
                        {l.name}
                      </MenuItem>
                    ))}
                  </TextField>
                ) : shareRecipientType === 'PARTNER' ? (
                  <ConnectorSelect
                    label="Sourcing Partner / Connector"
                    placeholder="Select partner or enter ID..."
                    value={shareRecipientId || null}
                    onChange={(id) => setShareRecipientId(id ?? '')}
                    required
                  />
                ) : (
                  <TextField
                    label="Recipient ID"
                    fullWidth
                    required
                    value={shareRecipientId}
                    onChange={(e) => setShareRecipientId(e.target.value)}
                  />
                )}
              </Stack>

              {isBankRecipient && shareRecipientId && (lenderContacts.data?.length ?? 0) > 1 && (
                <TextField
                  select
                  label="Saved Contact"
                  fullWidth
                  value={selectedContactId || '__custom'}
                  onChange={(e) => {
                    const id = e.target.value;
                    if (id === '__custom') {
                      setSelectedContactId('');
                      setShareRecipientName('');
                      setShareRecipientEmail('');
                      return;
                    }
                    const chosen = (lenderContacts.data ?? []).find((c) => c.id === id);
                    setSelectedContactId(id);
                    if (chosen) {
                      setShareRecipientName(chosen.name);
                      setShareRecipientEmail(chosen.email ?? '');
                    }
                  }}
                >
                  {(lenderContacts.data ?? []).map((c) => (
                    <MenuItem key={c.id} value={c.id}>
                      {c.name}
                      {c.role ? ` (${c.role})` : ''} — {c.email}
                    </MenuItem>
                  ))}
                  <MenuItem value="__custom">Other / enter manually</MenuItem>
                </TextField>
              )}

              {isBankRecipient && shareRecipientId && lenderContacts.isError && (
                <Alert severity="warning">
                  Could not load saved contacts for this banking partner ({errorText(lenderContacts.error)}). Enter
                  contact details below.
                </Alert>
              )}

              {isBankRecipient && shareRecipientId && lenderContacts.isFetched && !lenderContacts.isError && (lenderContacts.data?.length ?? 0) === 0 && (
                <Typography variant="caption" color="text.secondary">
                  No contacts saved on this banking partner yet — enter contact details below.
                </Typography>
              )}

              <Stack direction="row" spacing={2}>
                <TextField
                  label="Contact Name"
                  fullWidth
                  required
                  value={shareRecipientName}
                  disabled={isBankRecipient && lenderContacts.isPending}
                  onChange={(e) => {
                    setSelectedContactId('');
                    setShareRecipientName(e.target.value);
                  }}
                />
                <TextField
                  label="Contact Email"
                  type="email"
                  fullWidth
                  required
                  placeholder="name@example.com"
                  value={shareRecipientEmail}
                  disabled={isBankRecipient && lenderContacts.isPending}
                  onChange={(e) => {
                    setSelectedContactId('');
                    setShareRecipientEmail(e.target.value);
                  }}
                />
              </Stack>

              <Box>
                <Button
                  size="small"
                  variant="text"
                  onClick={() => setShowShareOptions((prev) => !prev)}
                  sx={{ px: 0, textTransform: 'none' }}
                >
                  {showShareOptions
                    ? 'Hide optional settings'
                    : `Optional settings (Purpose & Validity: ${shareDays} days)`}
                </Button>
              </Box>

              {showShareOptions && (
                <Stack direction="row" spacing={2}>
                  <FormControl fullWidth>
                    <InputLabel id="document-sharing-purpose">Purpose</InputLabel>
                    <Select
                      labelId="document-sharing-purpose"
                      value={sharePurpose}
                      label="Purpose"
                      onChange={(e) => setSharePurpose(e.target.value)}
                    >
                      <MenuItem value="LENDER_SUBMISSION">Banking Partner Submission</MenuItem>
                      <MenuItem value="PORTFOLIO_REVIEW">Portfolio Review</MenuItem>
                      <MenuItem value="AUDIT_INSPECTION">Audit Inspection</MenuItem>
                    </Select>
                  </FormControl>

                  <TextField
                    label="Validity (Days)"
                    type="number"
                    fullWidth
                    inputProps={{ min: 1, max: 30 }}
                    value={shareDays}
                    onChange={(e) => setShareDays(Number(e.target.value))}
                  />
                </Stack>
              )}
            </Stack>
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setIsShareModalOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            onClick={handleCreateShare}
            disabled={createShareMutation.isPending || hasNoUploadedDocs}
          >
            {createShareMutation.isPending ? 'Verifying Consent & Creating...' : 'Create Share Package'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
