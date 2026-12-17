import { Alert, Box, Button, Chip, Paper, Stack, Typography } from '@mui/material';
import type { ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { hasPermission, useMe } from '../../api/useMe';
import { CustomerName } from '../../shell/display';
import { StatusBadge } from '../../ui';
import { useResource } from '../admin/api';
import { CUSTOMER_UPLOAD_LINKS_OPEN } from '../document-sharing/upload-links-state';
import type { Application } from './ApplicationsPage';
import { applicationNumber, formatInr, PRODUCT_LABELS, type StageKey } from './loan-file';
import { incompletePriorStages, useApplicationReadiness } from './readiness';
import { STATUS_LABELS } from './rules';

export type ContextPageKey = 'overview' | 'steps' | 'documents' | 'sharing' | 'lender-cases';

export interface ApplicationContextBarProps {
  applicationId: string;
  current: ContextPageKey;
  /** Optional stage hint when on steps or jumping to steps. */
  activeStage?: StageKey;
  trailing?: ReactNode;
}

/**
 * Shared cross-page navigation strip connecting Application Overview, Steps, Documents, Document Sharing,
 * and Banking Partner Cases for the active application.
 */
export function ApplicationContextBar({
  applicationId,
  current,
  activeStage,
  trailing,
}: ApplicationContextBarProps) {
  const me = useMe();
  const app = useResource<Application>(applicationId ? `/v1/applications/${applicationId}` : null);
  const readiness = useApplicationReadiness(applicationId);

  const stageTarget = activeStage ?? readiness.data?.activeStage ?? 'draft';
  const canReadApp = hasPermission(me.data, 'application.read');
  const canDocs =
    hasPermission(me.data, 'document.view') ||
    hasPermission(me.data, 'document.download') ||
    hasPermission(me.data, 'document.review') ||
    hasPermission(me.data, 'document.waive');
  const canUploadLink = hasPermission(me.data, 'document.upload') && CUSTOMER_UPLOAD_LINKS_OPEN;
  const canCases = hasPermission(me.data, 'lender_case.read');
  const productChosen = Boolean(app.data?.productVersionId ?? readiness.data?.summary.productChosen);
  const casesStage: StageKey = ['SUBMITTED', 'SANCTIONED', 'PARTIALLY_DISBURSED', 'DISBURSED', 'CLOSED'].includes(
    app.data?.status ?? '',
  )
    ? 'lender'
    : 'ready';

  return (
    <Paper
      variant="outlined"
      data-testid="application.context-bar"
      sx={{
        px: 2,
        py: 1.25,
        mb: 2,
        borderRadius: 2,
        bgcolor: '#F8FAFC',
      }}
    >
      <Stack
        direction={{ xs: 'column', lg: 'row' }}
        spacing={1.5}
        alignItems={{ xs: 'flex-start', lg: 'center' }}
        justifyContent="space-between"
      >
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Chip
            size="small"
            label={applicationNumber(applicationId)}
            sx={{ fontFamily: 'monospace', fontWeight: 700 }}
          />
          {app.data && (
            <>
              <Typography variant="body2" fontWeight={700} component="span">
                <CustomerName id={app.data.customerId} fallback="Customer" />
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {PRODUCT_LABELS[app.data.productCategory] ?? app.data.productCategory} ·{' '}
                {formatInr(app.data.requestedAmount)}
              </Typography>
              <StatusBadge
                status={app.data.status}
                label={STATUS_LABELS[app.data.status] ?? app.data.status}
              />
            </>
          )}
        </Stack>

        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
          {canReadApp && (
            <Button
              size="small"
              component={RouterLink}
              to={`/applications/${encodeURIComponent(applicationId)}`}
              variant={current === 'overview' ? 'contained' : 'outlined'}
              data-testid="context-nav.overview"
            >
              Overview
            </Button>
          )}
          {canReadApp && (
            <Button
              size="small"
              component={RouterLink}
              to={`/applications/${encodeURIComponent(applicationId)}?step=${stageTarget}`}
              variant={current === 'steps' ? 'contained' : 'outlined'}
              data-testid="context-nav.steps"
            >
              Workflow steps
            </Button>
          )}
          {canDocs && (
            <Button
              size="small"
              component={RouterLink}
              to={`/documents?application=${encodeURIComponent(applicationId)}`}
              variant={current === 'documents' ? 'contained' : 'outlined'}
              data-testid="context-nav.documents"
            >
              Documents
            </Button>
          )}
          {canUploadLink && productChosen && (
            <Button
              size="small"
              component={RouterLink}
              to={`/document-sharing?applicationId=${encodeURIComponent(applicationId)}&action=upload-link`}
              variant={current === 'sharing' ? 'contained' : 'outlined'}
              data-testid="context-nav.sharing"
            >
              Send upload link
            </Button>
          )}
          {canCases && (
            <Button
              size="small"
              component={RouterLink}
              to={`/applications/${encodeURIComponent(applicationId)}?step=${casesStage}`}
              variant={current === 'lender-cases' ? 'contained' : 'outlined'}
              data-testid="context-nav.lender-cases"
            >
              Lender cases
            </Button>
          )}
          {trailing}
        </Stack>
      </Stack>
    </Paper>
  );
}

/**
 * Displays authoritative backend prerequisite blockers from any earlier workflow stages before `targetStage`,
 * with one-click deep-links to fix each missing item.
 */
export function PriorStepsBanner({
  applicationId,
  targetStage,
}: {
  applicationId: string;
  targetStage: StageKey;
}) {
  const readiness = useApplicationReadiness(applicationId);
  const incomplete = incompletePriorStages(readiness.data, targetStage);
  if (incomplete.length === 0) return null;

  return (
    <Alert severity="warning" sx={{ mb: 2 }} data-testid="application.prior-steps-banner">
      <Typography variant="subtitle2" fontWeight={700} gutterBottom>
        Complete earlier step requirements first
      </Typography>
      <Stack spacing={1}>
        {incomplete.map((stage) => (
          <Box key={stage.key}>
            <Typography variant="body2" fontWeight={600} sx={{ mb: 0.25 }}>
              {stage.label} ({stage.blockers.length} pending):
            </Typography>
            <Stack spacing={0.5} sx={{ pl: 1.5 }}>
              {stage.blockers.map((blocker) => (
                <Stack
                  key={blocker.code}
                  direction={{ xs: 'column', sm: 'row' }}
                  spacing={1}
                  alignItems={{ sm: 'center' }}
                  justifyContent="space-between"
                >
                  <Typography variant="body2">• {blocker.message}</Typography>
                  <Button
                    size="small"
                    variant="outlined"
                    color="warning"
                    component={RouterLink}
                    to={blocker.fixPath}
                    sx={{ flexShrink: 0, alignSelf: { xs: 'flex-start', sm: 'center' } }}
                  >
                    Fix now
                  </Button>
                </Stack>
              ))}
            </Stack>
          </Box>
        ))}
      </Stack>
    </Alert>
  );
}
