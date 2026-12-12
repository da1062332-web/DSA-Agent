// The document checklist of one application (owner: Dev 3; DSA Notion MODULE 20, API-APP-007 and API-APP-008). Each row offers the
// document actions this user may take (upload, view, review, waive: ChecklistItemActions); customers can also upload through
// Document sharing. "Check completeness" asks the API whether every mandatory item is accepted, waived or not applicable.
import { Alert, Box, Button, Card, CardContent, Chip, Stack, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link as RouterLink } from 'react-router-dom';
import { hasPermission, useMe } from '../../api/useMe';
import { CustomerName } from '../../shell/display';
import { DataTable } from '../../ui';
import { NotSet } from '../../ui/NotSet';
import { useLookup } from '../admin/api';
import { ErrorAlert, Loading } from '../admin/components';
import { checkCompleteness, generateChecklist, useChecklist } from './api';
import { ChecklistItemActions } from './ChecklistItemActions';
import { groupByParty, nextAction, progressText, readable, STATUS_LABELS, statusTone } from './model';

interface PartySummary {
  id: string;
  customerId: string;
  role: 'PRIMARY' | 'CO_APPLICANT' | 'GUARANTOR';
  removedAt: string | null;
}

const ROLE_ORDER: Record<PartySummary['role'], number> = {
  PRIMARY: 0,
  CO_APPLICANT: 1,
  GUARANTOR: 2,
};

const ROLE_LABELS: Record<PartySummary['role'], string> = {
  PRIMARY: 'Primary applicant',
  CO_APPLICANT: 'Co-applicant',
  GUARANTOR: 'Guarantor',
};

export function ChecklistCard({ applicationId }: { applicationId: string }) {
  const qc = useQueryClient();
  const me = useMe();
  const q = useChecklist(applicationId);
  const parties = useLookup<PartySummary>(`/v1/applications/${applicationId}/parties`);
  const partyById = new Map((parties.data ?? []).map((p) => [p.id, p]));
  const groups = q.data
    ? [...groupByParty(q.data.data)].sort((a, b) => {
        const ra = partyById.get(a.partyId)?.role;
        const rb = partyById.get(b.partyId)?.role;
        return (ra ? ROLE_ORDER[ra] : 99) - (rb ? ROLE_ORDER[rb] : 99);
      })
    : [];
  const check = useMutation({ meta: { silent: true }, mutationFn: () => checkCompleteness(applicationId) });
  const generate = useMutation({
    mutationFn: () => generateChecklist(applicationId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['application-checklist', applicationId] });
    },
  });
  return (
    <Card sx={{ mt: 3 }} data-testid="checklist-card">
      <CardContent>
        <Typography variant="h6" gutterBottom>
          Documents
        </Typography>
        <ErrorAlert error={q.error} />
        {q.isLoading ? (
          <Loading />
        ) : q.data ? (
          <>
            <Alert
              severity={q.data.summary.complete ? 'success' : q.data.summary.total === 0 ? 'info' : 'warning'}
              sx={{ mb: 2 }}
            >
              {progressText(q.data.summary)}
            </Alert>
            {q.data.summary.total === 0 && (
              <Box sx={{ mb: 2 }}>
                <Button
                  size="small"
                  variant="contained"
                  disabled={generate.isPending}
                  onClick={() => generate.mutate()}
                  data-testid="documents.generate-checklist"
                >
                  {generate.isPending ? 'Generating checklist...' : 'Generate checklist requirements'}
                </Button>
              </Box>
            )}
            {groups.map((g) => {
              const party = partyById.get(g.partyId);
              const roleLabel = party
                ? ROLE_LABELS[party.role]
                : g.partyId.startsWith('pty_')
                  ? 'Applicant'
                  : `Applicant ${g.partyId}`;
              return (
                <Box key={g.partyId} sx={{ mb: 2.5 }}>
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
                    <Chip
                      size="small"
                      label={roleLabel}
                      color={
                        party?.role === 'PRIMARY'
                          ? 'primary'
                          : party?.role === 'CO_APPLICANT'
                            ? 'info'
                            : 'default'
                      }
                      variant={party?.role === 'PRIMARY' ? 'filled' : 'outlined'}
                      sx={{ fontWeight: 600 }}
                    />
                    {party && (
                      <Typography variant="subtitle2" component="span" sx={{ fontWeight: 600 }}>
                        <CustomerName id={party.customerId} linkToProfile />
                      </Typography>
                    )}
                  </Stack>
                  <DataTable<(typeof g.items)[number]>
                  dataTestId={`documents.checklist.${g.partyId}`}
                  data={g.items}
                  keyExtractor={(i) => i.id}
                  columns={[
                    {
                      id: 'document',
                      header: 'Document',
                      render: (i) => {
                        const ordinalLabel =
                          i.requiredCount > 1
                            ? i.periodMonths
                              ? ` (Month ${i.ordinal} of ${i.requiredCount})`
                              : ` (#${i.ordinal} of ${i.requiredCount})`
                            : '';
                        return (
                          <>
                            {readable(i.documentTypeCode)}
                            {ordinalLabel}
                            {i.periodMonths ? `, last ${i.periodMonths} months` : ''}
                          </>
                        );
                      },
                    },
                    { id: 'required', header: 'Required', render: (i) => (i.mandatory ? 'Yes' : 'Optional') },
                    {
                      id: 'status',
                      header: 'Status',
                      render: (i) => (
                        <Stack direction="row" spacing={1} alignItems="center">
                          <Chip size="small" color={statusTone(i.status)} label={STATUS_LABELS[i.status]} />
                          {i.rejectReason && (
                            <Typography variant="caption">{readable(i.rejectReason)}</Typography>
                          )}
                        </Stack>
                      ),
                    },
                    {
                      id: 'next',
                      header: 'Next step',
                      render: (i) => (
                        <Typography variant="caption" color="text.secondary">
                          {nextAction(i) ?? <NotSet />}
                        </Typography>
                      ),
                    },
                    { id: 'actions', header: 'Actions', render: (i) => <ChecklistItemActions item={i} /> },
                  ]}
                />
                </Box>
              );
            })}
            {check.data && (
              <Alert
                severity={check.data.result === 'COMPLETE' ? 'success' : 'warning'}
                sx={{ mb: 2 }}
                data-testid="documents.completeness-result"
              >
                {check.data.result === 'COMPLETE'
                  ? 'Complete: every mandatory document is accepted, waived or not applicable.'
                  : `Incomplete: ${check.data.reasons.map((r) => readable(r.text)).join('; ')}.`}
              </Alert>
            )}
            <ErrorAlert error={check.error} />
            <Stack direction="row" spacing={2} alignItems="center">
              <Button
                size="small"
                variant="outlined"
                disabled={check.isPending}
                onClick={() => check.mutate()}
                data-testid="documents.check-completeness"
              >
                Check completeness
              </Button>
              {(hasPermission(me.data, 'document.upload') || hasPermission(me.data, 'share.create')) && (
                <RouterLink to="/document-sharing">Document sharing</RouterLink>
              )}
              {(hasPermission(me.data, 'verification.read') ||
                hasPermission(me.data, 'verification.perform')) && (
                <RouterLink to="/verifications">Verification</RouterLink>
              )}
            </Stack>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
