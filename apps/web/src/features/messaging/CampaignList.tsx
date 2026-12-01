// apps/web/src/features/messaging/CampaignList.tsx — P4-08. The list of drip campaigns. A failed read is an error with a Retry button, never an
// empty list; the buttons the person may not use are not shown. The data comes from CampaignsTab; this part only draws it.
import { Box, Button, Chip, Typography } from '@mui/material';
import type { DripCampaign } from '@dsa/contracts';
import { AsyncContainer, DataTable } from '../../ui';
import type { ColumnDef } from '../../ui';
import {
  CAMPAIGN_STATUS_LABELS,
  campaignStatusColor,
  canActivate,
  canChangeSettings,
  canPause,
  describeSteps,
} from './campaigns';

export interface CampaignListProps {
  campaigns: DripCampaign[];
  loading: boolean;
  /** The text of why the list could not be read, or null. */
  error: string | null;
  onRetry: () => void;
  /** The person may change campaigns (message_template.manage). */
  canManage: boolean;
  /** The id of the campaign an action is running for. */
  busyId: string | null;
  onEdit: (c: DripCampaign) => void;
  onActivate: (c: DripCampaign) => void;
  onPause: (c: DripCampaign) => void;
  onEnrolments: (c: DripCampaign) => void;
}

export function CampaignList(p: CampaignListProps) {
  const columns: ColumnDef<DripCampaign>[] = [
    {
      id: 'name',
      header: 'Campaign',
      render: (c) => (
        <Box>
          <Box sx={{ fontWeight: 600 }}>{c.name}</Box>
          <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
            {c.code}
          </Typography>
        </Box>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      render: (c) => (
        <Chip
          size="small"
          label={CAMPAIGN_STATUS_LABELS[c.status]}
          color={campaignStatusColor(c.status)}
          data-testid={`messaging.campaign.status.${c.id}`}
        />
      ),
    },
    {
      id: 'steps',
      header: 'Steps',
      render: (c) => (
        <Box sx={{ fontSize: '0.85rem' }} data-testid={`messaging.campaign.steps.${c.id}`}>
          {describeSteps(c.steps).map((line) => (
            <Box key={line}>{line}</Box>
          ))}
        </Box>
      ),
    },
    {
      id: 'stops',
      header: 'Stops when',
      render: (c) => (
        <Box sx={{ fontSize: '0.85rem', color: 'text.secondary' }}>
          The customer opts out or withdraws consent
          {c.stopOnReply ? ', replies on WhatsApp' : ''}
          {c.stopOnStageChange ? ', or the lead moves to another stage' : ''}
        </Box>
      ),
    },
    { id: 'running', header: 'Running now', render: (c) => c.activeEnrolments },
    {
      id: 'actions',
      header: '',
      render: (c) => (
        <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
          <Button
            size="small"
            onClick={() => p.onEnrolments(c)}
            data-testid={`messaging.campaign.enrolments.${c.id}`}
          >
            Who is in it
          </Button>
          {p.canManage && canChangeSettings(c.status) && (
            <Button
              size="small"
              disabled={p.busyId === c.id}
              onClick={() => p.onEdit(c)}
              data-testid={`messaging.campaign.edit.${c.id}`}
            >
              Edit
            </Button>
          )}
          {p.canManage && canActivate(c.status) && (
            <Button
              size="small"
              variant="outlined"
              color="success"
              disabled={p.busyId === c.id}
              onClick={() => p.onActivate(c)}
              data-testid={`messaging.campaign.activate.${c.id}`}
            >
              {c.status === 'PAUSED' ? 'Start again' : 'Activate'}
            </Button>
          )}
          {p.canManage && canPause(c.status) && (
            <Button
              size="small"
              variant="outlined"
              color="warning"
              disabled={p.busyId === c.id}
              onClick={() => p.onPause(c)}
              data-testid={`messaging.campaign.pause.${c.id}`}
            >
              Pause
            </Button>
          )}
        </Box>
      ),
    },
  ];

  return (
    <AsyncContainer
      isLoading={p.loading}
      isError={p.error !== null}
      error={p.error}
      onRetry={p.onRetry}
      isEmpty={p.campaigns.length === 0}
      emptyTitle="No drip campaigns yet"
      emptyDescription={
        p.canManage
          ? 'A drip campaign sends a short run of reminders to a new lead. Click "New campaign" to make one.'
          : 'A drip campaign sends a short run of reminders to a new lead. Someone who manages message templates can make one.'
      }
      dataTestId="messaging.campaigns"
    >
      <DataTable<DripCampaign>
        dataTestId="messaging.campaigns.table"
        data={p.campaigns}
        columns={columns}
        keyExtractor={(c) => c.id}
        emptyMessage="No drip campaigns."
      />
    </AsyncContainer>
  );
}
