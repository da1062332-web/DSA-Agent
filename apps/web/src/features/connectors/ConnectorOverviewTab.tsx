// The connector's overview: identity and contact from the connector record, and summaries from the reads the workspace already makes.
// Each figure is the count of records the API returned; nothing is estimated.
import React from 'react';
import { Box, Chip, Stack, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import type { ConnectorActivityResource, ConnectorReferralResource, ConnectorResource } from '@dsa/contracts';
import { apiFetch, errorText } from '../../api/client';
import { StatCard, StatCardGrid } from '../../ui';
import { BranchName, UserName, displayEmail, displayMobile } from '../../shell/display';
import { connectorPortalUsersQuery } from './ConnectorPortalUsers';
import { activityLabel } from './connector-workspace-model';
import { ConnectorShareSection } from './ConnectorShareSection';
import { ConnectorTaxSection } from './ConnectorTaxSection';

const Field = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <Box>
    <Typography variant="caption" color="text.secondary">
      {label}
    </Typography>
    {/* A div: the value may be a chip, which cannot sit inside a paragraph. */}
    <Typography variant="body2" component="div">
      {value || '—'}
    </Typography>
  </Box>
);

export function ConnectorOverviewTab({
  connector,
  canReadReferrals,
  canReadPortalUsers = true,
  agreementCount,
  bankAccountCount,
  canManage = false,
  onConnectorChanged,
}: {
  connector: ConnectorResource;
  canReadReferrals: boolean;
  /** connector.portal_user_manage: the portal-users list is refused for everyone else, so it is not asked for. */
  canReadPortalUsers?: boolean;
  agreementCount: number;
  bankAccountCount: number | null;
  canManage?: boolean;
  /** The connector after a change made on this tab (the commission share), so the page keeps its lock version current. */
  onConnectorChanged?: (updated: ConnectorResource) => void;
}) {
  const referrals = useQuery<{ items: ConnectorReferralResource[] }>({
    queryKey: ['connector-referrals', connector.id],
    queryFn: () =>
      apiFetch<{ items: ConnectorReferralResource[] }>(`/v1/connectors/${connector.id}/referrals`),
    enabled: canReadReferrals,
  });
  const portalUsers = useQuery({
    ...connectorPortalUsersQuery(connector.id),
    enabled: canReadPortalUsers,
  });
  const recent = useQuery<{ items: ConnectorActivityResource[] }>({
    queryKey: ['connector-activity', connector.id, 'recent'],
    queryFn: () =>
      apiFetch<{ items: ConnectorActivityResource[] }>(`/v1/connectors/${connector.id}/activity?limit=5`),
  });

  const referralItems = referrals.data?.items ?? [];
  const users = portalUsers.data ?? [];

  return (
    <Stack spacing={3}>
      <Box>
        <Typography variant="subtitle2" fontWeight={700} gutterBottom>
          Identity and contact
        </Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={3} useFlexGap flexWrap="wrap">
          <Field label="Legal name" value={connector.legalName} />
          <Field
            label="Connector type"
            value={<Chip size="small" label={connector.connectorType} variant="outlined" />}
          />
          <Field label="Contact person" value={connector.contactPerson} />
          <Field label="Mobile" value={displayMobile(connector.mobileE164)} />
          <Field label="Email" value={displayEmail(connector.email)} />
          <Field
            label="Branch"
            value={<BranchName id={connector.primaryBranchId} fallback="Branch name not available" />}
          />
          <Field
            label="Relationship manager"
            value={
              <UserName
                id={connector.relationshipOwnerUserId}
                fallback={connector.relationshipOwnerUserId ? 'Name not available' : 'Unassigned'}
              />
            }
          />
          <Field label="Created" value={new Date(connector.createdAt).toLocaleDateString('en-IN')} />
        </Stack>
      </Box>

      <StatCardGrid columns={{ xs: 12, sm: 6, md: 3 }}>
        <StatCard
          title="REFERRALS"
          value={canReadReferrals ? referralItems.length : 'Not visible to you'}
          format={canReadReferrals ? 'number' : 'raw'}
          status="primary"
          subtext={
            canReadReferrals
              ? `${referralItems.filter((r) => r.state === 'CONVERTED').length} converted`
              : 'Needs lead read permission'
          }
        />
        <StatCard
          title="PORTAL LOGINS"
          value={canReadPortalUsers ? users.length : 'Not visible to you'}
          format={canReadPortalUsers ? 'number' : 'raw'}
          status="info"
          subtext={
            canReadPortalUsers
              ? `${users.filter((u) => u.status === 'ACTIVE').length} active`
              : 'Needs portal user permission'
          }
        />
        <StatCard
          title="AGREEMENTS"
          value={agreementCount}
          format="number"
          status="default"
          subtext="Agreement versions on file"
        />
        <StatCard
          title="BANK ACCOUNTS"
          value={bankAccountCount ?? 'Not visible to you'}
          format={bankAccountCount === null ? 'raw' : 'number'}
          status="default"
          subtext={bankAccountCount === null ? 'Needs bank or manage permission' : 'Accounts on file'}
        />
      </StatCardGrid>

      <ConnectorShareSection connector={connector} canManage={canManage} onSaved={onConnectorChanged} />

      <ConnectorTaxSection connectorId={connector.id} canManage={canManage} />

      <Box>
        <Typography variant="subtitle2" fontWeight={700} gutterBottom>
          Recent activity
        </Typography>
        {recent.isError && <Typography color="error">{errorText(recent.error)}</Typography>}
        {(recent.data?.items ?? []).length === 0 && !recent.isLoading && (
          <Typography variant="body2" color="text.secondary">
            No activity recorded yet.
          </Typography>
        )}
        {(recent.data?.items ?? []).map((a) => (
          <Typography key={a.id} variant="body2" sx={{ mb: 0.5 }}>
            {new Date(a.occurredAt).toLocaleDateString('en-IN')} · {activityLabel(a.action)}
            {a.actorName ? ` · ${a.actorName}` : ''}
          </Typography>
        ))}
      </Box>
    </Stack>
  );
}
