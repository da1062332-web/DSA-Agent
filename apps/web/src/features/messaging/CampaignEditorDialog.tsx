// apps/web/src/features/messaging/CampaignEditorDialog.tsx — P4-08. Creates a drip campaign (as a draft) or changes one. A change sends the version the
// person was looking at, so a campaign somebody else changed meanwhile is refused instead of overwritten. What the server refuses is shown in words.
import { useState } from 'react';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import type { DripCampaign, MessageTemplate } from '@dsa/contracts';
import { apiFetch, errorText } from '../../api/client';
import { CampaignFormFields } from './CampaignForm';
import {
  canChangeSteps,
  emptyForm,
  formFromCampaign,
  formProblems,
  toCreateInput,
  toUpdateInput,
  type CampaignForm,
} from './campaigns';

export interface CampaignEditorDialogProps {
  open: boolean;
  /** The campaign to change, or null to make a new one. */
  campaign: DripCampaign | null;
  templates: Pick<MessageTemplate, 'code' | 'channel' | 'language' | 'status'>[];
  onClose: () => void;
  onSaved: (campaign: DripCampaign) => void;
}

export function CampaignEditorDialog({
  open,
  campaign,
  templates,
  onClose,
  onSaved,
}: CampaignEditorDialogProps) {
  const [form, setForm] = useState<CampaignForm>(() => (campaign ? formFromCampaign(campaign) : emptyForm()));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showProblems, setShowProblems] = useState(false);
  const creating = campaign === null;
  const status = campaign?.status ?? 'DRAFT';
  const problems = formProblems(form, templates, { creating, stepsEditable: canChangeSteps(status) });

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (problems.length > 0) {
      setShowProblems(true);
      return;
    }
    setSaving(true);
    try {
      const saved = campaign
        ? await apiFetch<DripCampaign>(`/v1/drip-campaigns/${campaign.id}`, {
            method: 'PATCH',
            version: campaign.lockVersion,
            body: toUpdateInput(form, campaign.status),
          })
        : await apiFetch<DripCampaign>('/v1/drip-campaigns', { method: 'POST', body: toCreateInput(form) });
      onSaved(saved);
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="md" fullWidth>
      <form onSubmit={save}>
        <DialogTitle sx={{ fontWeight: 700 }}>
          {creating ? 'New drip campaign' : `Edit ${campaign.name}`}
        </DialogTitle>
        <DialogContent dividers>
          {error && (
            <Alert severity="error" sx={{ mb: 2 }} data-testid="messaging.campaign.error">
              {error}
            </Alert>
          )}
          {showProblems && problems.length > 0 && (
            <Alert severity="warning" sx={{ mb: 2 }} data-testid="messaging.campaign.problems">
              {problems.map((p) => (
                <div key={p}>{p}</div>
              ))}
            </Alert>
          )}
          <CampaignFormFields
            form={form}
            onChange={setForm}
            templates={templates}
            creating={creating}
            status={status}
            disabled={saving}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={saving} data-testid="messaging.campaign.save">
            {saving ? 'Saving...' : creating ? 'Save as draft' : 'Save changes'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
