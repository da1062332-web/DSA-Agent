// apps/web/src/features/platform-admin/UsersTab.tsx — the "Users" tab of a tenant's page in the Platform Console (M-184, super admin only).
// A read-only list of that tenant's active users: name, a MASKED email (the database function masks it, so a full email never reaches
// this screen), the user type and the roles in force. It shows no mobile number and has no action that changes a user.
// Given a `tenants` list it also shows a tenant picker and column (all tenants); the tenant page leaves it out. A failed read is said as a
// failed read and is never drawn as an empty list.
import React from 'react';
import type { PlatformActiveUser, PlatformTenantSummary } from '@dsa/contracts';
import {
  Alert,
  Box,
  Button,
  Chip,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  TextField,
  Typography,
} from '@mui/material';
import { DataTable } from '../../ui';
import type { PlatformUsersPage } from './api';

export const USERS_READ_FAILED_TEXT = 'The users could not be read. Your role may not include this list.';
export const NO_USERS_TEXT = 'No active users match.';
export const USERS_PAGE_SIZE = 50;

export interface UsersTabProps {
  /** The answer of GET /platform/v1/users, or undefined while it is loading or after it failed. */
  page: PlatformUsersPage | undefined;
  loading: boolean;
  failed: boolean;
  onRetry?: () => void;
  /** All tenants, to show a picker and a tenant column. Leave out on a tenant's own page. */
  tenants?: PlatformTenantSummary[];
  tenantId?: string;
  search: string;
  offset: number;
  onTenantChange?: (tenantId: string) => void;
  onSearch: (search: string) => void;
  onOffsetChange: (offset: number) => void;
}

/** "Showing 51 to 100 of 212", or the empty text when nothing matches. */
export function rangeText(offset: number, returned: number, total: number): string {
  if (total === 0 || returned === 0) return NO_USERS_TEXT;
  return `Showing ${offset + 1} to ${offset + returned} of ${total.toLocaleString('en-IN')}`;
}

export function UsersTab({
  page,
  loading,
  failed,
  onRetry,
  tenants,
  tenantId = '',
  search,
  offset,
  onTenantChange,
  onSearch,
  onOffsetChange,
}: UsersTabProps) {
  const [draft, setDraft] = React.useState(search);
  const rows = page?.data ?? [];
  const total = page?.meta.total ?? 0;
  return (
    <Box>
      <Typography variant="h6" fontWeight={600} gutterBottom>
        {tenants ? 'Active users across tenants' : 'Active users'}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Read-only. Emails are masked and mobile numbers are not shown.
      </Typography>
      <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', mb: 2, alignItems: 'center' }}>
        {tenants && (
          <FormControl size="small" sx={{ minWidth: 240 }}>
            <InputLabel id="platform-users-tenant">Tenant</InputLabel>
            <Select
              labelId="platform-users-tenant"
              label="Tenant"
              value={tenantId}
              onChange={(e) => onTenantChange?.(String(e.target.value))}
              data-testid="platform.users.tenant"
            >
              <MenuItem value="">All tenants</MenuItem>
              {tenants.map((t) => (
                <MenuItem key={t.id} value={t.id}>
                  {t.legalName}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        )}
        <TextField
          size="small"
          label="Search name or email"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onSearch(draft.trim());
          }}
          inputProps={{ 'data-testid': 'platform.users.search', maxLength: 100 }}
        />
        <Button
          variant="outlined"
          onClick={() => onSearch(draft.trim())}
          data-testid="platform.users.searchButton"
        >
          Search
        </Button>
      </Box>
      {failed ? (
        <Alert
          severity="error"
          action={
            onRetry ? (
              <Button color="inherit" size="small" onClick={onRetry}>
                Retry
              </Button>
            ) : undefined
          }
        >
          {USERS_READ_FAILED_TEXT}
        </Alert>
      ) : (
        <>
          <DataTable<PlatformActiveUser>
            dataTestId="platform.users.table"
            data={rows}
            loading={loading}
            keyExtractor={(u) => u.id}
            emptyTitle={NO_USERS_TEXT}
            columns={[
              ...(tenants
                ? [{ id: 'tenant', header: 'Tenant', render: (u: PlatformActiveUser) => u.tenantName }]
                : []),
              { id: 'name', header: 'Name', render: (u) => u.displayName },
              { id: 'email', header: 'Email (masked)', render: (u) => <code>{u.emailMasked}</code> },
              { id: 'type', header: 'Type', render: (u) => u.userType },
              {
                id: 'roles',
                header: 'Roles',
                render: (u) =>
                  u.roles.length === 0 ? (
                    '—'
                  ) : (
                    <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                      {u.roles.map((r) => (
                        <Chip key={r} label={r.replace(/^ROLE-/, '')} size="small" variant="outlined" />
                      ))}
                    </Box>
                  ),
              },
            ]}
          />
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mt: 2 }}>
            <Typography variant="body2" color="text.secondary" data-testid="platform.users.range">
              {loading ? 'Loading…' : rangeText(offset, rows.length, total)}
            </Typography>
            <Box sx={{ display: 'flex', gap: 1 }}>
              <Button
                size="small"
                disabled={offset === 0 || loading}
                onClick={() => onOffsetChange(Math.max(0, offset - USERS_PAGE_SIZE))}
                data-testid="platform.users.prev"
              >
                Previous
              </Button>
              <Button
                size="small"
                disabled={offset + rows.length >= total || loading}
                onClick={() => onOffsetChange(offset + USERS_PAGE_SIZE)}
                data-testid="platform.users.next"
              >
                Next
              </Button>
            </Box>
          </Box>
        </>
      )}
    </Box>
  );
}
