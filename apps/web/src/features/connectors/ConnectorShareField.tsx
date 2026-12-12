// The connector's commission share, shared by the create form and the edit dialog (P2-03). Typed as a percentage ("60") and sent as a
// fraction (0.6) by sharePayload. The DSA keeps the rest of the lender's commission.
import React from 'react';
import { TextField } from '@mui/material';
import { shareError } from './connector-share-model';

export function ConnectorShareField({
  value,
  onChange,
  idPrefix = 'connector-form',
}: {
  value: string;
  onChange: (next: string) => void;
  idPrefix?: string;
}) {
  const error = shareError(value);
  return (
    <TextField
      size="small"
      label="Commission share (%)"
      placeholder="e.g. 60"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      error={!!error}
      helperText={
        error ??
        "What this connector earns of the banking partner's commission. The DSA keeps the rest. Empty: the standard 70%."
      }
      inputProps={{ inputMode: 'decimal', 'data-testid': `${idPrefix}.share` }}
    />
  );
}
