// The parent connector picker and the two split rates, shared by the create form and the edit dialog (P2-03).
// Rates are typed as percentages ("60") and sent as fractions (0.6) by splitPayload.
import React from 'react';
import { Stack, TextField, Typography } from '@mui/material';
import { ConnectorSelect } from './ConnectorSelect';
import { splitFormErrors, type SplitFormValue } from './connector-split-model';

export function ConnectorSplitFields({
  value,
  onChange,
  excludeIds,
  idPrefix = 'connector-form',
}: {
  value: SplitFormValue;
  onChange: (next: SplitFormValue) => void;
  excludeIds: string[];
  idPrefix?: string;
}) {
  const errors = splitFormErrors(value);
  return (
    <Stack spacing={2}>
      <Typography variant="subtitle2" fontWeight={700}>
        Sub-agent chain (optional)
      </Typography>
      <ConnectorSelect
        value={value.parentConnectorId}
        onChange={(id) =>
          onChange({ ...value, parentConnectorId: id, overrideText: id ? value.overrideText : '' })
        }
        label="Parent connector"
        placeholder="Leave empty for a top-level connector"
        helperText="The partner this connector reports to. It earns an override on this connector's referrals."
        size="small"
        status=""
        allowFreeText={false}
        excludeIds={excludeIds}
        testId={`${idPrefix}.parent`}
      />
      <TextField
        size="small"
        label="Direct share of the commission (%)"
        placeholder="e.g. 60"
        value={value.shareText}
        onChange={(e) => onChange({ ...value, shareText: e.target.value })}
        error={!!errors.share}
        helperText={
          errors.share ?? 'What this connector earns on its own referrals. Empty: the standard 70%.'
        }
        inputProps={{ inputMode: 'decimal', 'data-testid': `${idPrefix}.share` }}
      />
      <TextField
        size="small"
        label="Parent's override on this connector's referrals (%)"
        placeholder="e.g. 10"
        value={value.overrideText}
        disabled={!value.parentConnectorId}
        onChange={(e) => onChange({ ...value, overrideText: e.target.value })}
        error={!!errors.override}
        helperText={
          errors.override ?? 'What the parent earns. The organization keeps the rest of the commission.'
        }
        inputProps={{ inputMode: 'decimal', 'data-testid': `${idPrefix}.override` }}
      />
    </Stack>
  );
}
