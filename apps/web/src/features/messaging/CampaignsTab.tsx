// apps/web/src/features/messaging/CampaignsTab.tsx — P4-08. The Campaigns tab of the Messaging page: the list of drip campaigns, creating and changing
// one, activating and pausing it, and who is in it. This part reads and writes through the API; the drawing is in CampaignList, CampaignForm and
// EnrolmentList. A list that cannot be read is an error with Retry, never an empty list.
import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
} from '@mui/material';
import type { DripCampaign, DripEnrolment, MessageTemplate } from '@dsa/contracts';
import { apiFetch, errorText } from '../../api/client';
import { DetailCard } from '../../ui';
import { CampaignEditorDialog } from './CampaignEditorDialog';
import { CampaignList } from './CampaignList';
import { EnrolmentList } from './EnrolmentList';

export interface CampaignsTabProps {
  templates: MessageTemplate[];
  /** The person may change campaigns (message_template.manage). */
  canManage: boolean;
}

export function CampaignsTab({ templates, canManage }: CampaignsTabProps) {
  const [campaigns, setCampaigns] = useState<DripCampaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ campaign: DripCampaign | null } | null>(null);
  const [viewing, setViewing] = useState<DripCampaign | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ data: DripCampaign[] }>('/v1/drip-campaigns', { query: { limit: 200 } });
      setCampaigns(res.data);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const transition = async (c: DripCampaign, path: 'activation' | 'pause') => {
    setActionError(null);
    setBusyId(c.id);
    try {
      const updated = await apiFetch<DripCampaign>(`/v1/drip-campaigns/${c.id}/${path}`, {
        method: 'POST',
        version: c.lockVersion,
      });
      setCampaigns((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
    } catch (err) {
      setActionError(errorText(err));
      await load(); // the campaign may have changed under us: show what it is now
    } finally {
      setBusyId(null);
    }
  };

  const saved = (c: DripCampaign) => {
    setCampaigns((prev) =>
      prev.some((x) => x.id === c.id) ? prev.map((x) => (x.id === c.id ? c : x)) : [c, ...prev],
    );
  };

  return (
    <>
      <DetailCard
        title="Drip campaigns"
        subtitle="A short run of reminders for a new lead: up to 7 steps within 7 days. Each step goes through the same consent, quiet-hours and template checks as any message."
        actions={
          canManage ? (
            <Button
              variant="contained"
              size="small"
              onClick={() => setEditor({ campaign: null })}
              data-testid="messaging.campaigns.new"
            >
              New campaign
            </Button>
          ) : undefined
        }
      >
        {actionError && (
          <Alert
            severity="error"
            sx={{ mb: 2 }}
            onClose={() => setActionError(null)}
            data-testid="messaging.campaigns.action-error"
          >
            {actionError}
          </Alert>
        )}
        <CampaignList
          campaigns={campaigns}
          loading={loading}
          error={error}
          onRetry={() => void load()}
          canManage={canManage}
          busyId={busyId}
          onEdit={(c) => setEditor({ campaign: c })}
          onActivate={(c) => void transition(c, 'activation')}
          onPause={(c) => void transition(c, 'pause')}
          onEnrolments={setViewing}
        />
      </DetailCard>

      {editor && (
        <CampaignEditorDialog
          key={editor.campaign?.id ?? 'new'}
          open
          campaign={editor.campaign}
          templates={templates}
          onClose={() => setEditor(null)}
          onSaved={saved}
        />
      )}
      {viewing && <EnrolmentsDialog campaign={viewing} onClose={() => setViewing(null)} />}
    </>
  );
}

type StatusFilter = 'ALL' | DripEnrolment['status'];

function EnrolmentsDialog({ campaign, onClose }: { campaign: DripCampaign; onClose: () => void }) {
  const [filter, setFilter] = useState<StatusFilter>('ALL');
  const [rows, setRows] = useState<DripEnrolment[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (after: string | null) => {
      if (after) setLoadingMore(true);
      else {
        setLoading(true);
        setError(null);
      }
      try {
        const res = await apiFetch<{ data: DripEnrolment[]; meta: { nextCursor: string | null } }>(
          `/v1/drip-campaigns/${campaign.id}/enrolments`,
          { query: { limit: 50, status: filter === 'ALL' ? undefined : filter, cursor: after ?? undefined } },
        );
        setRows((prev) => (after ? [...prev, ...res.data] : res.data));
        setCursor(res.meta.nextCursor);
      } catch (err) {
        setError(errorText(err));
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [campaign.id, filter],
  );

  useEffect(() => {
    void load(null);
  }, [load]);

  return (
    <Dialog open onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>Who is in {campaign.name}</DialogTitle>
      <DialogContent dividers>
        <Box sx={{ mb: 2 }}>
          <FormControl size="small" sx={{ minWidth: 200 }}>
            <InputLabel id="enrolment-filter">Show</InputLabel>
            <Select
              labelId="enrolment-filter"
              label="Show"
              value={filter}
              onChange={(e) => setFilter(e.target.value as StatusFilter)}
              data-testid="messaging.enrolments.filter"
            >
              <MenuItem value="ALL">Everyone</MenuItem>
              <MenuItem value="ACTIVE">Running</MenuItem>
              <MenuItem value="STOPPED">Stopped</MenuItem>
              <MenuItem value="COMPLETED">Finished all steps</MenuItem>
            </Select>
          </FormControl>
        </Box>
        <EnrolmentList
          enrolments={rows}
          loading={loading}
          error={error}
          onRetry={() => void load(null)}
          hasMore={cursor !== null}
          loadingMore={loadingMore}
          onMore={() => void load(cursor)}
        />
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
