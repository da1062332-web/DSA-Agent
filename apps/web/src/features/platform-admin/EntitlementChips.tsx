import React from 'react';
import { Box, Chip, Tooltip, Typography } from '@mui/material';

/** Renders a tenant's enabled module badges and falls back to a visible label when none are enabled. */
export function EntitlementChips({ entitlements }: { entitlements?: readonly string[] | null }) {
  const list = entitlements ?? [];
  if (list.length === 0) {
    return (
      <Typography variant="caption" color="text.secondary">
        None enabled
      </Typography>
    );
  }

  const visible = list.slice(0, 3);
  const hidden = list.slice(3);

  return (
    <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', maxWidth: 220 }}>
      {visible.map((mod) => (
        <Chip
          key={mod}
          label={mod}
          size="small"
          sx={{ height: 20, fontSize: '0.65rem', fontWeight: 600 }}
        />
      ))}
      {hidden.length > 0 && (
        <Tooltip title={hidden.join(', ')}>
          <Chip
            label={`+${hidden.length}`}
            size="small"
            variant="outlined"
            sx={{ height: 20, fontSize: '0.65rem' }}
          />
        </Tooltip>
      )}
    </Box>
  );
}
