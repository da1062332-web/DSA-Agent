// Settings > Partner portal (task F-09, owner Bhushan): the DSA owner's switch for the partner portal and one switch per section. Reading is
// open to people who run partners (connector.manage); changing is for the owner (partner_portal.manage). The API refuses anyone else.
import {
  Alert,
  Box,
  Button,
  Chip,
  FormControlLabel,
  List,
  ListItem,
  ListItemText,
  Stack,
  Switch,
  Typography,
} from '@mui/material';
import { PARTNER_PORTAL_SECTIONS, PARTNER_PORTAL_SECTION_INFO } from '@dsa/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { errorText } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { DetailCard, PageHeader } from '../../ui';
import { getPartnerPortalSettings, savePartnerPortalSettings } from './api';
import { draftOf, isDirty, offConsequences, saveBlock, type Draft } from './settings-model';

const QUERY_KEY = ['partner-portal', 'settings'];

export function PartnerPortalSettingsPage() {
  const qc = useQueryClient();
  const { data: me } = useMe();
  const canManage = hasPermission(me, 'partner_portal.manage');
  const settings = useQuery({ queryKey: QUERY_KEY, queryFn: getPartnerPortalSettings });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  // A fresh read replaces the draft, so a save, or someone else's change, is what the screen shows.
  useEffect(() => {
    if (settings.data) setDraft(draftOf(settings.data));
  }, [settings.data]);

  const save = useMutation({
    mutationFn: () => savePartnerPortalSettings(settings.data!.lockVersion, draft!),
    onSuccess: (next) => {
      qc.setQueryData(QUERY_KEY, next);
      setSaved(
        next.enabled
          ? 'Saved. The partner portal is on for the sections ticked below.'
          : 'Saved. The partner portal is off.',
      );
    },
    onError: () => {
      // A version conflict means someone else changed it: read it again so the owner sees what is there now.
      void qc.invalidateQueries({ queryKey: QUERY_KEY });
    },
  });

  if (settings.isLoading || !draft) return <Typography>Loading…</Typography>;
  if (settings.isError || !settings.data) {
    return (
      <Box data-testid="partner-portal.page">
        <PageHeader title="Partner portal" />
        <Alert severity="error">{errorText(settings.error)}</Alert>
      </Box>
    );
  }
  const s = settings.data;
  const savedDraft = draftOf(s);
  const block = saveBlock(s, savedDraft, draft, canManage);
  const consequences = offConsequences(s);

  return (
    <Box data-testid="partner-portal.page">
      <PageHeader
        title="Partner portal"
        subtitle="Let your partners (connectors and agents) refer customers and follow their cases and earnings themselves, or keep them off the system."
      />
      {!canManage && (
        <Alert severity="info" sx={{ mb: 2 }} data-testid="partner-portal.read-only">
          You can see these settings. Only the DSA owner can change them.
        </Alert>
      )}
      {!s.platformEnabled && (
        <Alert severity="warning" sx={{ mb: 2 }} data-testid="partner-portal.platform-off">
          The partner portal is not part of your plan, so it stays off whatever is set here. Ask your account
          manager to add it.
        </Alert>
      )}
      {saved && (
        <Alert
          severity="success"
          onClose={() => setSaved(null)}
          sx={{ mb: 2 }}
          data-testid="partner-portal.saved"
        >
          {saved}
        </Alert>
      )}
      {save.isError && (
        <Alert severity="error" sx={{ mb: 2 }} data-testid="partner-portal.error">
          {errorText(save.error)}
        </Alert>
      )}

      <DetailCard title="Partner portal" subtitle="One switch for the whole portal.">
        <Stack direction="row" alignItems="center" spacing={2} sx={{ mb: 1 }}>
          <FormControlLabel
            control={
              <Switch
                checked={draft.enabled}
                disabled={!canManage || (!s.platformEnabled && !draft.enabled)}
                onChange={(e) => {
                  setSaved(null);
                  setDraft({ ...draft, enabled: e.target.checked });
                }}
                inputProps={
                  {
                    'aria-label': 'Partner portal',
                    'data-testid': 'partner-portal.enabled',
                  } as React.InputHTMLAttributes<HTMLInputElement>
                }
              />
            }
            label={draft.enabled ? 'On' : 'Off'}
          />
          <Chip
            size="small"
            label={s.activePartners === 1 ? '1 active partner' : `${s.activePartners} active partners`}
            data-testid="partner-portal.active-partners"
          />
          <Chip
            size="small"
            variant="outlined"
            label={`${s.portalLogins} with a portal login`}
            data-testid="partner-portal.logins"
          />
        </Stack>
        {draft.enabled ? (
          <Typography variant="body2" color="text.secondary">
            Partners sign in to the portal and see only the sections ticked below, and only their own data.
          </Typography>
        ) : (
          <Box data-testid="partner-portal.off-consequences">
            <Typography variant="subtitle2" sx={{ mt: 1 }}>
              With the portal off, this stops:
            </Typography>
            <List dense disablePadding>
              {consequences.stops.map((t) => (
                <ListItem key={t} disableGutters>
                  <ListItemText primary={t} />
                </ListItem>
              ))}
            </List>
            <Typography variant="subtitle2" sx={{ mt: 1 }}>
              And this keeps working:
            </Typography>
            <List dense disablePadding>
              {consequences.keeps.map((t) => (
                <ListItem key={t} disableGutters>
                  <ListItemText primary={t} />
                </ListItem>
              ))}
            </List>
          </Box>
        )}
      </DetailCard>

      <DetailCard
        title="What partners see"
        subtitle="Each part can be switched on or off. They apply only while the portal is on."
      >
        <Stack spacing={1}>
          {PARTNER_PORTAL_SECTIONS.map((key) => (
            <FormControlLabel
              key={key}
              control={
                <Switch
                  checked={draft.sections[key]}
                  disabled={!canManage}
                  onChange={(e) => {
                    setSaved(null);
                    setDraft({ ...draft, sections: { ...draft.sections, [key]: e.target.checked } });
                  }}
                  inputProps={
                    {
                      'aria-label': PARTNER_PORTAL_SECTION_INFO[key].label,
                      'data-testid': `partner-portal.section.${key}`,
                    } as React.InputHTMLAttributes<HTMLInputElement>
                  }
                />
              }
              label={
                <Box>
                  <Typography variant="body2" fontWeight={600}>
                    {PARTNER_PORTAL_SECTION_INFO[key].label}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {PARTNER_PORTAL_SECTION_INFO[key].description}
                  </Typography>
                </Box>
              }
            />
          ))}
        </Stack>
      </DetailCard>

      <Stack direction="row" spacing={2} alignItems="center" sx={{ mt: 2 }}>
        <Button
          variant="contained"
          disabled={block !== null || save.isPending}
          onClick={() => save.mutate()}
          data-testid="partner-portal.save"
        >
          Save
        </Button>
        <Button
          disabled={!isDirty(savedDraft, draft)}
          onClick={() => setDraft(savedDraft)}
          data-testid="partner-portal.reset"
        >
          Undo changes
        </Button>
        {block && isDirty(savedDraft, draft) && (
          <Typography variant="caption" color="text.secondary">
            {block}
          </Typography>
        )}
      </Stack>
    </Box>
  );
}
