// Panel used by the password and invitation screens (owner: Dev 1): the sign-in backdrop with a white panel on the right, so every
// screen before sign-in looks the same.
import { Box, Typography } from '@mui/material';
import type { ReactNode } from 'react';
import { AuthBackdrop, AuthPanel } from './AuthBackdrop';

export function AuthCard({
  title,
  subtitle,
  icon,
  children,
}: {
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <AuthBackdrop>
      <AuthPanel>
        {icon && <Box sx={{ display: 'flex', mb: 2 }}>{icon}</Box>}
        <Typography
          component="h1"
          sx={{
            color: 'text.primary',
            fontSize: { xs: '1.5rem', sm: '1.75rem' },
            fontWeight: 700,
            letterSpacing: '-0.02em',
            lineHeight: 1.2,
          }}
        >
          {title}
        </Typography>
        {subtitle && (
          <Typography sx={{ color: 'text.secondary', fontSize: '0.875rem', mt: 0.75 }}>{subtitle}</Typography>
        )}
        <Box sx={{ mt: 3.5 }}>{children}</Box>
      </AuthPanel>
    </AuthBackdrop>
  );
}
