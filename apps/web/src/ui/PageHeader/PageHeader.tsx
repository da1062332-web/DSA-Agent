import React from 'react';
import { Box, Breadcrumbs, Button, Link, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import { ArrowBackIcon } from '../../shell/icons';

export interface BreadcrumbItem {
  label: string;
  to?: string;
}

export interface PageHeaderProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  breadcrumbs?: BreadcrumbItem[];
  badge?: React.ReactNode;
  actions?: React.ReactNode;
  backTo?: string;
  dataTestId?: string;
}

export function PageHeader({
  title,
  subtitle,
  breadcrumbs,
  badge,
  actions,
  backTo,
  dataTestId,
}: PageHeaderProps) {
  return (
    <Box sx={{ mb: 2.5 }} data-testid={dataTestId}>
      {breadcrumbs && breadcrumbs.length > 0 && (
        <Breadcrumbs aria-label="breadcrumb" sx={{ mb: 1.5, fontSize: '0.8125rem' }}>
          {breadcrumbs.map((crumb, idx) => {
            const isLast = idx === breadcrumbs.length - 1;
            return isLast || !crumb.to ? (
              <Typography key={idx} color="text.primary" sx={{ fontSize: 'inherit', fontWeight: 600 }}>
                {crumb.label}
              </Typography>
            ) : (
              <Link
                key={idx}
                component={RouterLink}
                to={crumb.to}
                color="inherit"
                underline="hover"
                sx={{ fontSize: 'inherit', color: 'text.secondary', '&:hover': { color: 'info.main' } }}
              >
                {crumb.label}
              </Link>
            );
          })}
        </Breadcrumbs>
      )}

      {/* Title and actions share a row while both fit. The title keeps at least 280px; when the actions need more room they
          wrap onto their own line under the title instead of squeezing it (which used to stack the title one word per line
          and paint the buttons over it). Gaps, not margins, so wrapped buttons line up. */}
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          columnGap: 3,
          rowGap: 1.5,
        }}
      >
        <Box sx={{ flex: '1 1 280px', minWidth: 0 }}>
          <Stack direction="row" spacing={1.5} useFlexGap alignItems="center" flexWrap="wrap">
            {backTo && (
              <Button
                component={RouterLink}
                to={backTo}
                size="small"
                variant="outlined"
                color="inherit"
                startIcon={<ArrowBackIcon fontSize="small" />}
                sx={{
                  minWidth: 'auto',
                  px: 1.25,
                  py: 0.4,
                  fontSize: '0.75rem',
                  borderRadius: 1.5,
                  borderColor: 'divider',
                }}
              >
                Back
              </Button>
            )}
            {typeof title === 'string' ? (
              <Typography
                variant="h4"
                component="h1"
                fontWeight={600}
                sx={{
                  letterSpacing: '-0.015em',
                  color: 'text.primary',
                  lineHeight: 1.25,
                  fontSize: { xs: '1.5rem', md: '2rem' },
                  overflowWrap: 'anywhere',
                }}
              >
                {title}
              </Typography>
            ) : (
              title
            )}
            {badge}
          </Stack>

          {subtitle && (
            <Typography
              component="div"
              variant="body2"
              color="text.secondary"
              sx={{ mt: 0.75, maxWidth: 840 }}
            >
              {subtitle}
            </Typography>
          )}
        </Box>

        {actions && (
          <Stack
            direction="row"
            spacing={1.5}
            useFlexGap
            alignItems="center"
            flexWrap="wrap"
            sx={{ flex: '0 1 auto', maxWidth: '100%', justifyContent: 'flex-start' }}
          >
            {actions}
          </Stack>
        )}
      </Box>
    </Box>
  );
}
