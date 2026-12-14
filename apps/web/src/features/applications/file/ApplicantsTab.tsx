// The applicants of a loan file (owner: Bhushan, 2026-11-28 redesign): one profile card per borrower, guarantor and co-applicant (from
// the customer's P1-02 profile), then the card that adds or removes parties. Identity numbers are never shown here: the customer page
// reveals a masked PAN with step-up.
import type { CustomerProfileView } from '@dsa/contracts';
import { Box, Chip, Link, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import { CustomerName } from '../../../shell/display';
import { useLookup, useResource } from '../../admin/api';
import { PartiesCard } from '../ApplicationFileCards';
import type { Application } from '../ApplicationsPage';
import { formatInr, humanize } from '../loan-file';
import { missingProfileFields } from '../stage-checks';
import { Row } from './parts';

interface Party {
  id: string;
  customerId: string;
  role: 'PRIMARY' | 'CO_APPLICANT' | 'GUARANTOR';
  partyType: 'INDIVIDUAL' | 'ENTITY';
  relationshipToPrimary: string | null;
  removedAt: string | null;
}

const ROLE_LABELS: Record<Party['role'], string> = {
  PRIMARY: 'Primary applicant',
  CO_APPLICANT: 'Co-applicant',
  GUARANTOR: 'Guarantor',
};

const ROLE_ORDER: Record<Party['role'], number> = {
  PRIMARY: 0,
  CO_APPLICANT: 1,
  GUARANTOR: 2,
};

const NON_WORKING_EMPLOYMENT = new Set(['RETIRED', 'HOMEMAKER', 'STUDENT']);

function ProfileCard({ party }: { party: Party }) {
  const profile = useResource<CustomerProfileView>(`/v1/customers/${party.customerId}/profile`);
  const p = profile.data;
  const missing = p
    ? missingProfileFields(p, party.partyType, { requireBankAccount: party.role === 'PRIMARY' })
    : [];
  const nonWorking = Boolean(p?.employmentType && NON_WORKING_EMPLOYMENT.has(p.employmentType));
  const net =
    p?.monthlyIncome && p.monthlyObligations
      ? (Number(p.monthlyIncome.amount) - Number(p.monthlyObligations.amount)).toFixed(2)
      : null;
  return (
    <Box
      data-testid={`application.profile.${party.id}`}
      sx={{
        border: 1,
        borderColor: party.role === 'PRIMARY' ? 'primary.light' : 'divider',
        borderRadius: '12px',
        bgcolor: 'background.paper',
        p: 2.5,
        minWidth: 0,
      }}
    >
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="subtitle1" component="div" sx={{ fontWeight: 700 }}>
            <CustomerName id={party.customerId} typographyProps={{ variant: 'subtitle1', fontWeight: 700 }} />
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {party.partyType === 'ENTITY' ? 'Company or firm' : 'Individual'}
            {party.relationshipToPrimary
              ? ` · ${humanize(party.relationshipToPrimary)} of the primary applicant`
              : ''}
          </Typography>
        </Box>
        <Stack direction="row" spacing={0.75} alignItems="center" flexShrink={0}>
          {p && party.role !== 'GUARANTOR' && missing.length > 0 && (
            <Chip size="small" label="Incomplete" color="warning" variant="outlined" />
          )}
          <Chip
            size="small"
            label={ROLE_LABELS[party.role]}
            color={party.role === 'PRIMARY' ? 'primary' : 'default'}
            variant={party.role === 'PRIMARY' ? 'filled' : 'outlined'}
          />
        </Stack>
      </Stack>
      <Box sx={{ mt: 1.5 }}>
        {profile.error ? (
          <Typography variant="body2" color="text.secondary">
            The profile cannot be read with your permissions.
          </Typography>
        ) : (
          <>
            {party.partyType === 'ENTITY' && (
              <Row label="Business type">{p?.constitution ? humanize(p.constitution) : 'Not recorded'}</Row>
            )}
            <Row label="Employment">{p?.employmentType ? humanize(p.employmentType) : 'Not recorded'}</Row>
            <Row label={p?.businessName ? 'Business' : 'Employer'}>
              {p?.employerName ?? p?.businessName ?? (nonWorking ? 'Not applicable' : 'Not recorded')}
            </Row>
            <Row label="Years in work">
              {p?.vintageMonths != null
                ? `${Math.floor(p.vintageMonths / 12)} y ${p.vintageMonths % 12} m`
                : nonWorking
                  ? 'Not applicable'
                  : 'Not recorded'}
            </Row>
            <Row label="Monthly income">
              {p?.monthlyIncome ? formatInr(p.monthlyIncome.amount) : 'Not recorded'}
            </Row>
            <Row label="Monthly EMIs">
              {p?.monthlyObligations ? formatInr(p.monthlyObligations.amount) : 'Not recorded'}
            </Row>
            {party.role === 'PRIMARY' && (
              <Row label="Bank account">{p?.hasBankAccount ? 'Recorded' : 'Not recorded (required)'}</Row>
            )}
            {net && <Row label="Income after EMIs">{formatInr(Number(net) < 0 ? '0.00' : net)}</Row>}
          </>
        )}
      </Box>
      <Link
        component={RouterLink}
        to={`/customers/${party.customerId}`}
        variant="body2"
        underline="hover"
        sx={{ display: 'inline-block', mt: 1.5 }}
      >
        {/* TC-WF3-004: when income is missing, the link says where to enter it. */}
        {!p?.monthlyIncome
          ? 'Enter income and EMIs on the customer profile'
          : party.role !== 'GUARANTOR' && missing.length > 0
            ? 'Complete missing profile fields on the customer profile'
            : 'Open customer profile'}
      </Link>
    </Box>
  );
}

export function ApplicantsTab({ app }: { app: Application }) {
  const parties = useLookup<Party>(`/v1/applications/${app.id}/parties`);
  const live = (parties.data ?? []).filter((p) => p.removedAt === null);
  const ordered = [...live].sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role]);
  return (
    <Box data-testid="application.applicants">
      <Box
        sx={{
          display: 'grid',
          gap: 2.5,
          gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
          mb: 3,
        }}
      >
        {ordered.map((p) => (
          <ProfileCard key={p.id} party={p} />
        ))}
      </Box>
      <PartiesCard app={app} />
    </Box>
  );
}
