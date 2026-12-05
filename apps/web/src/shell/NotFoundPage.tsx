// The page shown for an address no route matches (owner: Dev 1). DEF-R11-13: replaces the developer stub ("Not implemented yet. Owner:
// Dev 1."), which users saw for any mistyped or old link.
import { Box, Button, Typography } from '@mui/material';
import { Link as RouterLink, useLocation } from 'react-router-dom';

export function NotFoundPage() {
  const { pathname } = useLocation();
  return (
    <Box data-testid="shell.not-found" sx={{ p: 3, maxWidth: 560 }}>
      <Typography variant="h5" gutterBottom>
        Page not found
      </Typography>
      <Typography variant="body1" color="text.secondary" sx={{ mb: 2 }}>
        There is no page at <code>{pathname}</code>. The link may be old or mistyped.
      </Typography>
      <Button component={RouterLink} to="/" variant="contained">
        Go to your home page
      </Button>
    </Box>
  );
}
