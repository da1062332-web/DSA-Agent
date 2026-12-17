// The dot at the right of a menu item (or a section) that has an unread notification.
import { Box } from '@mui/material';
import type { SxProps, Theme } from '@mui/material';

export function NavDot({ testId, sx }: { testId: string; sx?: SxProps<Theme> }) {
  return (
    <Box
      component="span"
      role="img"
      aria-label="New notification"
      data-testid={testId}
      sx={[
        {
          display: 'inline-block',
          width: 8,
          height: 8,
          ml: 1,
          flexShrink: 0,
          borderRadius: '50%',
          bgcolor: '#DC2626',
          boxShadow: '0 0 0 2px #ffffff',
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    />
  );
}
