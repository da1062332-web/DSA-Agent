// "Partner tax" on Configuration (owner: Bhushan; project owner's request 2026-12-17). The four tenant settings that tax a partner payout:
// until all four are saved, a payout request is refused (409 INVALID_STATE, PARTNER_TAX_SETTINGS_MISSING). Anyone who opens Configuration
// sees them; saving needs settings.manage (or config.manage), PUT /v1/settings/TENANT/<key> (API-CFG-002), one call per changed value.
import { useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CardHeader,
  Chip,
  Divider,
  Grid,
  InputAdornment,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { withLegacy } from '@dsa/contracts';
import { apiFetch, ApiError, plainErrorMessage } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { useToast } from '../../shell/toast';
import {
  PARTNER_TAX_FIELDS,
  partnerTaxChanges,
  partnerTaxFieldError,
  partnerTaxReady,
  savedPartnerTax,
  type EffectiveTaxSetting,
  type PartnerTaxChange,
  type PartnerTaxField,
} from './partner-tax-model';

export function PartnerTaxPanel() {
  const me = useMe();
  const toast = useToast();
  const qc = useQueryClient();
  const canEdit = withLegacy('settings.manage').some((code) => hasPermission(me.data, code));
  const settings = useQuery({
    queryKey: ['settings', 'effective'],
    queryFn: () => apiFetch<{ data: EffectiveTaxSetting[] }>('/v1/settings/effective').then((r) => r.data),
    staleTime: 30_000,
  });
  const saved = savedPartnerTax(settings.data);
  // What was typed since the last save; a field not typed in shows what is saved.
  const [draft, setDraft] = useState<Partial<Record<PartnerTaxField, string>>>({});
  const [touched, setTouched] = useState<Partial<Record<PartnerTaxField, boolean>>>({});
  // How many values the last save set out to write, and how many it wrote before a refusal stopped it.
  const attempted = useRef(0);
  const savedBeforeError = useRef(0);

  const changes = partnerTaxChanges(saved, draft);
  const ready = partnerTaxReady(saved, draft);

  const save = useMutation({
    meta: { handled: true },
    mutationFn: async (list: PartnerTaxChange[]) => {
      attempted.current = list.length;
      savedBeforeError.current = 0;
      // One value at a time: each is its own setting row with its own version. A refusal stops the rest.
      for (const c of list) {
        await apiFetch(`/v1/settings/TENANT/${c.key}`, {
          method: 'PUT',
          body: { value: c.value, locked: false },
          version: c.version,
        });
        savedBeforeError.current += 1;
      }
    },
    onSuccess: () => {
      toast.success('Partner tax settings saved.');
      setDraft({});
      setTouched({});
      void qc.invalidateQueries({ queryKey: ['settings'] });
    },
    // A stale version or any refusal: read the settings again so the next try starts from what is saved. What was typed stays.
    onError: () => void qc.invalidateQueries({ queryKey: ['settings'] }),
  });

  const errorText = !save.isError
    ? null
    : save.error instanceof ApiError
      ? plainErrorMessage(save.error.code, save.error.message)
      : 'The settings could not be saved. Try again.';

  return (
    <Card sx={{ borderRadius: 2 }} data-testid="config.partner-tax">
      <CardHeader
        title="Partner tax"
        subheader="The tax taken from a partner’s commission when it is paid out."
        action={
          settings.isSuccess ? (
            saved.complete ? (
              <Chip size="small" color="success" label="Saved" data-testid="config.partner-tax.status" />
            ) : (
              <Chip size="small" color="warning" label="Not set" data-testid="config.partner-tax.status" />
            )
          ) : undefined
        }
      />
      <Divider />
      <CardContent sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
        {settings.isSuccess && !saved.complete && (
          <Alert severity="warning" data-testid="config.partner-tax.blocked">
            Until all four values are saved, no payout request can be created. Ask your accountant to confirm
            them before you save.
          </Alert>
        )}
        {settings.isError && (
          <Alert severity="error" data-testid="config.partner-tax.load-error">
            The current values could not be read. Reload the page and try again.
          </Alert>
        )}
        {!canEdit && (
          <Typography variant="caption" color="text.secondary" data-testid="config.partner-tax.read-only">
            Only an administrator can change these.
          </Typography>
        )}
        <Grid container spacing={2.5}>
          {PARTNER_TAX_FIELDS.map((f) => {
            const shown = draft[f.field] ?? saved.text[f.field];
            const problem =
              touched[f.field] || saved.text[f.field] !== '' ? partnerTaxFieldError(f.unit, shown) : null;
            return (
              <Grid item xs={12} md={6} key={f.field}>
                <TextField
                  id={`partner-tax-${f.field}`}
                  label={f.label}
                  value={shown}
                  fullWidth
                  disabled={!canEdit || settings.isPending || save.isPending}
                  onChange={(e) => setDraft((d) => ({ ...d, [f.field]: e.target.value }))}
                  onBlur={() => setTouched((t) => ({ ...t, [f.field]: true }))}
                  error={Boolean(problem)}
                  helperText={problem ?? f.help}
                  InputProps={{
                    startAdornment:
                      f.unit === 'rupees' ? <InputAdornment position="start">₹</InputAdornment> : undefined,
                    endAdornment:
                      f.unit === 'percent' ? <InputAdornment position="end">%</InputAdornment> : undefined,
                  }}
                  inputProps={
                    {
                      inputMode: f.unit === 'percent' ? 'decimal' : 'numeric',
                      'data-testid': `config.partner-tax.${f.field}`,
                    } as never
                  }
                />
              </Grid>
            );
          })}
        </Grid>
        {errorText && (
          <Alert severity="error" data-testid="config.partner-tax.error">
            {errorText}
            {savedBeforeError.current > 0 &&
              ` ${savedBeforeError.current} of ${attempted.current} values were saved before this; check the fields and save again.`}
          </Alert>
        )}
        <Box>
          <Button
            variant="contained"
            disabled={!canEdit || save.isPending || changes.length === 0 || !ready}
            onClick={() => save.mutate(changes)}
            data-testid="config.partner-tax.save"
          >
            {save.isPending ? 'Saving…' : 'Save partner tax settings'}
          </Button>
        </Box>
      </CardContent>
    </Card>
  );
}
