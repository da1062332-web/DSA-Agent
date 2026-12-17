// The Banking card on the loan file (task P4-15, checklist 7.5; owner Vaibhav). Shows the latest bank-statement analysis: a status
// chip, the summary (average balance, salary, EMI debits, bounces, cash-deposit share, account ending), and a link to the provider
// report when one is stored. Staff with bank_analysis.run choose clean bank statements on the file and start an analysis; the customer
// must have given bank-statement analysis consent, which the API checks. Results arrive in the background, so the card refreshes
// while an analysis is in progress.
import { useState } from 'react';
import { Box, Button, Checkbox, Chip, FormControlLabel, Link, Stack, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link as RouterLink } from 'react-router-dom';
import { errorText, newIdempotencyKey } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { useLookup } from '../admin/api';
import { getCustomerConsents } from '../customers/api';
import { useToast } from '../../shell/toast';
import { AppCard } from '../../ui';
import { currentVersion, getDocument, getDocumentViewUrl } from '../documents/api';
import { DocumentViewerDialog } from '../documents/DocumentViewerDialog';
import { AaRequestPanel } from './AaRequestPanel';
import {
  STATUS_LABEL,
  bankConsentState,
  failureText,
  fetchLatestBankAnalysis,
  fetchStatementChoices,
  headline,
  rupees,
  startBankAnalysis,
  type BankAnalysis,
} from './bank-analysis';

const CHIP_COLOR: Record<BankAnalysis['status'], 'default' | 'info' | 'success' | 'error'> = {
  REQUESTED: 'default',
  SUBMITTED: 'info',
  COMPLETED: 'success',
  FAILED: 'error',
};

export function BankingSummary({ analysis }: { analysis: BankAnalysis }) {
  const s = analysis.summary;
  const [reportViewerOpen, setReportViewerOpen] = useState(false);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [reportMeta, setReportMeta] = useState<{
    url: string;
    fileName: string;
    mimeType: string;
    versionId: string;
  } | null>(null);

  const openReport = async () => {
    if (!analysis.reportDocumentId) return;
    setReportViewerOpen(true);
    setReportLoading(true);
    setReportError(null);
    setReportMeta(null);
    try {
      const doc = await getDocument(analysis.reportDocumentId);
      const v = currentVersion(doc);
      if (!v) throw new Error('This report document has no version to view.');
      const link = await getDocumentViewUrl(v.id, 'Bank analysis report');
      setReportMeta({
        url: link.url,
        fileName: v.fileName,
        mimeType: v.detectedMime,
        versionId: v.id,
      });
    } catch (err) {
      setReportError(errorText(err));
    } finally {
      setReportLoading(false);
    }
  };

  return (
    <Stack spacing={1} data-testid="application.banking.summary">
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Chip
          size="small"
          variant="outlined"
          color={CHIP_COLOR[analysis.status]}
          label={STATUS_LABEL[analysis.status]}
          data-testid="application.banking.status"
        />
        {analysis.reportDocumentId && (
          <Link
            href={`/documents/${encodeURIComponent(analysis.reportDocumentId)}`}
            onClick={(e) => {
              e.preventDefault();
              void openReport();
            }}
            variant="body2"
            data-testid="application.banking.report"
          >
            Provider report
          </Link>
        )}
      </Box>
      <DocumentViewerDialog
        open={reportViewerOpen}
        title="Bank analysis report"
        fileName={reportMeta?.fileName}
        mimeType={reportMeta?.mimeType}
        url={reportMeta?.url ?? null}
        versionId={reportMeta?.versionId}
        loading={reportLoading}
        error={reportError}
        onClose={() => {
          setReportViewerOpen(false);
          setReportMeta(null);
        }}
      />
      {analysis.status === 'FAILED' && (
        <Typography variant="body2" color="error" data-testid="application.banking.failure">
          {failureText(analysis.failureCode)}
        </Typography>
      )}
      {analysis.status === 'SUBMITTED' && (
        <Typography variant="body2" color="text.secondary" data-testid="application.banking.progress">
          {analysis.documentVersionIds.length === 0
            ? 'The provider is analysing the statements fetched through the Account Aggregator.'
            : `The provider is analysing ${analysis.documentVersionIds.length} statement${analysis.documentVersionIds.length === 1 ? '' : 's'}.`}{' '}
          This card updates when the result arrives.
        </Typography>
      )}
      {s && (
        <>
          <Typography variant="subtitle2" data-testid="application.banking.headline">
            {headline(analysis)}
          </Typography>
          <Box
            component="dl"
            sx={{ m: 0, display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 2, rowGap: 0.5 }}
          >
            <Typography component="dt" variant="body2" color="text.secondary">
              Period
            </Typography>
            <Typography component="dd" variant="body2" sx={{ m: 0 }}>
              {s.periodFrom} to {s.periodTo}
            </Typography>
            <Typography component="dt" variant="body2" color="text.secondary">
              Average salary
            </Typography>
            <Typography component="dd" variant="body2" sx={{ m: 0 }}>
              {rupees(s.averageSalary) ?? 'Not detected'}
            </Typography>
            <Typography component="dt" variant="body2" color="text.secondary">
              EMI debits
            </Typography>
            <Typography component="dd" variant="body2" sx={{ m: 0 }}>
              {rupees(s.emiDebits)}
            </Typography>
            <Typography component="dt" variant="body2" color="text.secondary">
              Cash deposits
            </Typography>
            <Typography component="dd" variant="body2" sx={{ m: 0 }}>
              {s.cashDepositShare}%
            </Typography>
            <Typography component="dt" variant="body2" color="text.secondary">
              Account
            </Typography>
            <Typography
              component="dd"
              variant="body2"
              sx={{ m: 0 }}
              data-testid="application.banking.account"
            >
              ending {s.accountLast4}
            </Typography>
          </Box>
        </>
      )}
    </Stack>
  );
}

export function BankingCard({ applicationId }: { applicationId: string }) {
  const me = useMe();
  const canRun = hasPermission(me.data, 'bank_analysis.run');
  const canRead = hasPermission(me.data, 'bank_analysis.read');
  const toast = useToast();
  const qc = useQueryClient();
  const [choosing, setChoosing] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  // One key per attempt, so a double click or a retry after a network drop never starts two analyses.
  const [attemptKey, setAttemptKey] = useState(newIdempotencyKey);

  const latest = useQuery({
    queryKey: ['bank-analysis', applicationId],
    queryFn: () => fetchLatestBankAnalysis(applicationId),
    enabled: canRead,
    refetchInterval: (q) => (q.state.data?.status === 'SUBMITTED' ? 30_000 : false),
  });
  // TC-WF3-011 / TC-WF3-024: the analysis needs the primary customer's live BANK_STATEMENT_ANALYSIS consent (the API checks the same).
  const canReadCustomer = hasPermission(me.data, 'customer.read');
  const parties = useLookup<{ customerId: string; role: string; removedAt: string | null }>(
    `/v1/applications/${applicationId}/parties`,
    {},
    canRun || canRead,
  );
  const primaryCustomerId =
    parties.data?.find((p) => p.role === 'PRIMARY' && p.removedAt === null)?.customerId ?? null;
  const consents = useQuery({
    queryKey: ['customer-consents', primaryCustomerId],
    queryFn: () => getCustomerConsents(primaryCustomerId as string),
    enabled: Boolean(primaryCustomerId) && canReadCustomer,
  });
  // "unknown" when the consent cannot be read here (no customer.read, or still loading): the server still decides on Start.
  const consentState = primaryCustomerId ? bankConsentState(consents.data) : 'unknown';
  // F-08: an Account Aggregator request needs the BANK_STATEMENT_AA consent instead.
  const aaConsentState = primaryCustomerId
    ? bankConsentState(consents.data, Date.now(), 'BANK_STATEMENT_AA')
    : 'unknown';
  const choices = useQuery({
    queryKey: ['bank-statements', applicationId],
    queryFn: () => fetchStatementChoices(applicationId),
    enabled: canRun && choosing,
  });
  const start = useMutation({
    mutationFn: () => startBankAnalysis(applicationId, picked, attemptKey),
    onSuccess: (a) => {
      qc.setQueryData(['bank-analysis', applicationId], a);
      setChoosing(false);
      setPicked([]);
      setAttemptKey(newIdempotencyKey());
      toast.success('Statements sent for analysis.');
    },
    onError: (err) => toast.error(errorText(err)),
  });

  if (!canRun && !canRead) return null;
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <AppCard
      title="Banking"
      subtitle={
        consentState === 'present'
          ? "Bank-statement analysis by the provider. The customer's bank-statement analysis consent is on file."
          : consentState === 'missing'
            ? 'The customer has not given bank-statement analysis consent yet. Record it, then start the analysis.'
            : "Bank-statement analysis by the provider. Needs the customer's bank-statement analysis consent."
      }
      dataTestId="application.banking"
      actions={
        (canRun && !choosing && consentState !== 'missing') ||
        (consentState === 'missing' && primaryCustomerId) ? (
          <Stack direction="row" spacing={1}>
            {consentState === 'missing' && primaryCustomerId && (
              <Button
                size="small"
                variant="outlined"
                component={RouterLink}
                to={`/customers/${primaryCustomerId}/consents?record=BANK_STATEMENT_ANALYSIS`}
                data-testid="application.banking.record-consent"
              >
                Record consent
              </Button>
            )}
            {canRun && !choosing && consentState !== 'missing' && (
              <Button
                size="small"
                variant="outlined"
                onClick={() => setChoosing(true)}
                data-testid="application.banking.choose"
              >
                Analyse statements
              </Button>
            )}
          </Stack>
        ) : undefined
      }
    >
      {consentState === 'present' && (
        <Chip
          size="small"
          color="success"
          variant="outlined"
          label="Consent on file"
          sx={{ mb: 1.5 }}
          data-testid="application.banking.consent"
        />
      )}
      {choosing && (
        <Stack spacing={1} sx={{ mb: 2 }} data-testid="application.banking.picker">
          {choices.isLoading && <Typography variant="body2">Loading statements…</Typography>}
          {choices.isError && (
            <Typography variant="body2" color="error">
              {errorText(choices.error)}
            </Typography>
          )}
          {choices.data?.length === 0 && (
            <Typography variant="body2" color="text.secondary" data-testid="application.banking.none">
              No clean bank statements on this file yet. Upload them in Documents first.
            </Typography>
          )}
          {choices.data?.map((c) => (
            <FormControlLabel
              key={c.versionId}
              control={
                <Checkbox
                  size="small"
                  checked={picked.includes(c.versionId)}
                  onChange={() => toggle(c.versionId)}
                  inputProps={{ 'aria-label': c.fileName }}
                  data-testid={`application.banking.statement-${c.versionId}`}
                />
              }
              label={<Typography variant="body2">{c.fileName}</Typography>}
            />
          ))}
          <Box sx={{ display: 'flex', gap: 1 }}>
            <Button
              size="small"
              variant="contained"
              disabled={picked.length === 0 || picked.length > 24 || start.isPending}
              onClick={() => start.mutate()}
              data-testid="application.banking.start"
            >
              Start analysis
            </Button>
            <Button size="small" onClick={() => setChoosing(false)} data-testid="application.banking.cancel">
              Cancel
            </Button>
          </Box>
        </Stack>
      )}
      {canRead && latest.isError && (
        <Typography variant="body2" color="error">
          {errorText(latest.error)}
        </Typography>
      )}
      {canRead && latest.data && <BankingSummary analysis={latest.data} />}
      {canRead && latest.data === null && !choosing && (
        <Typography variant="body2" color="text.secondary" data-testid="application.banking.empty">
          No analysis yet.
        </Typography>
      )}
      <AaRequestPanel
        applicationId={applicationId}
        canRun={canRun}
        canRead={canRead}
        consentState={aaConsentState}
        primaryCustomerId={primaryCustomerId}
      />
    </AppCard>
  );
}
