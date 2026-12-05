// Shared admin UI pieces (owner: Dev 1).
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  CircularProgress,
  MenuItem,
  TextField,
  Typography,
} from '@mui/material';
import type { ReactNode } from 'react';
import { errorText } from '../../api/client';
import { useLookup, type Branch, type UserSummary } from './api';
import {
  ConfirmDialog as UiConfirmDialog,
  PageHeader as UiPageHeader,
  StatusBadge,
} from '../../ui';

export function PageHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
}) {
  return (
    <UiPageHeader
      title={title}
      subtitle={subtitle}
      actions={action}
    />
  );
}

export function ErrorAlert({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <Alert severity="error" sx={{ mb: 2 }}>
      {errorText(error)}
    </Alert>
  );
}

export function Loading() {
  return (
    <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
      <CircularProgress />
    </Box>
  );
}

export function StatusChip({ active, label }: { active: boolean; label?: string }) {
  return (
    <StatusBadge
      status={label ?? (active ? 'ACTIVE' : 'INACTIVE')}
    />
  );
}

export function LoadMore({
  hasNext,
  loading,
  onClick,
}: {
  hasNext: boolean;
  loading: boolean;
  onClick: () => void;
}) {
  if (!hasNext) return null;
  return (
    <Box sx={{ display: 'flex', justifyContent: 'center', mt: 2 }}>
      <Button onClick={onClick} disabled={loading}>
        {loading ? <CircularProgress size={20} /> : 'Load more'}
      </Button>
    </Box>
  );
}

export function ConfirmDialog(props: {
  open: boolean;
  title: string;
  text: string;
  confirmLabel: string;
  busy?: boolean;
  error?: unknown;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <UiConfirmDialog
      open={props.open}
      title={props.title}
      confirmLabel={props.confirmLabel}
      severity="error"
      isLoading={props.busy}
      onConfirm={props.onConfirm}
      onClose={props.onClose}
    >
      {/* Children, not `description`: the description is a <p>, and an alert's <div> cannot sit inside one. */}
      <Box>
        <ErrorAlert error={props.error} />
        <Typography variant="body2" color="text.secondary">
          {props.text}
        </Typography>
      </Box>
    </UiConfirmDialog>
  );
}

/** Active branches from GET /v1/branches. `allowNone` adds an empty option. */
export function BranchSelect(props: {
  value: string | null;
  onChange: (id: string | null) => void;
  label?: string;
  allowNone?: boolean;
  required?: boolean;
  disabled?: boolean;
  testId?: string;
}) {
  const branches = useLookup<Branch>('/v1/branches', { status: 'ACTIVE' });
  const known = !props.value || (branches.data ?? []).some((b) => b.id === props.value);
  return (
    <TextField
      select
      fullWidth
      label={props.label ?? 'Branch'}
      value={props.value ?? ''}
      required={props.required}
      disabled={props.disabled || branches.isPending}
      onChange={(e) => props.onChange(e.target.value || null)}
      helperText={branches.isError ? errorText(branches.error) : undefined}
      error={branches.isError}
      inputProps={props.testId ? { 'data-testid': props.testId } : undefined}
    >
      {!known && props.value && (
        <MenuItem key={props.value} value={props.value}>
          {props.value}
        </MenuItem>
      )}
      {props.allowNone && (
        <MenuItem value="">
          <em>None</em>
        </MenuItem>
      )}
      {(branches.data ?? []).map((b) => (
        <MenuItem key={b.id} value={b.id}>
          {b.code} — {b.name}
        </MenuItem>
      ))}
    </TextField>
  );
}

/** Active users from GET /v1/users. Single or multiple selection. */
export function UserPicker<M extends boolean>(props: {
  multiple: M;
  value: M extends true ? string[] : string | null;
  onChange: (value: M extends true ? string[] : string | null) => void;
  label: string;
  exclude?: string[];
  disabled?: boolean;
  size?: 'small' | 'medium';
  placeholder?: string;
  freeSolo?: boolean;
  testId?: string;
  fullWidth?: boolean;
  showId?: boolean;
  showRoles?: boolean;
  filter?: (u: UserSummary) => boolean;
}) {
  const users = useLookup<UserSummary>('/v1/users', { status: 'ACTIVE' });
  const options = (users.data ?? [])
    .filter((u) => !props.exclude?.includes(u.id))
    .filter((u) => (props.filter ? props.filter(u) : true));
  const byId = new Map((users.data ?? []).map((u) => [u.id, u]));
  const label = (id: string) => {
    const u = byId.get(id);
    if (!u) return id;
    const name = u.displayName || id;
    const roles = u.assignedRoles?.length ? ` (${u.assignedRoles.join(', ')})` : '';
    const idTag = props.showId ? ` [${u.id}]` : '';
    return props.showRoles !== false && roles ? `${name}${roles}${idTag}` : `${name}${idTag}`;
  };

  if (props.multiple) {
    const value = (props.value as string[]) ?? [];
    return (
      <Autocomplete
        multiple
        fullWidth={props.fullWidth ?? true}
        options={options.map((u) => u.id)}
        value={value}
        getOptionLabel={label}
        loading={users.isPending}
        disabled={props.disabled}
        onChange={(_e, v) => (props.onChange as (v: string[]) => void)(v)}
        renderInput={(params) => (
          <TextField
            {...params}
            size={props.size}
            placeholder={props.placeholder}
            label={props.label}
            inputProps={{
              ...params.inputProps,
              ...(props.testId ? { 'data-testid': props.testId } : {}),
            }}
          />
        )}
      />
    );
  }
  return (
    <Autocomplete
      freeSolo={props.freeSolo}
      fullWidth={props.fullWidth ?? true}
      options={options.map((u) => u.id)}
      value={(props.value as string | null) ?? null}
      getOptionLabel={label}
      loading={users.isPending}
      disabled={props.disabled}
      onChange={(_e, v) => {
        if (!v) {
          (props.onChange as (v: string | null) => void)(null);
        } else if (typeof v === 'string') {
          (props.onChange as (v: string | null) => void)(v.trim() || null);
        } else {
          (props.onChange as (v: string | null) => void)(v);
        }
      }}
      onInputChange={(_e, newInputValue, reason) => {
        if (reason === 'input' && props.freeSolo) {
          (props.onChange as (v: string | null) => void)(newInputValue.trim() || null);
        }
      }}
      renderInput={(params) => (
        <TextField
          {...params}
          size={props.size}
          placeholder={props.placeholder}
          label={props.label}
          inputProps={{
            ...params.inputProps,
            ...(props.testId ? { 'data-testid': props.testId } : {}),
          }}
        />
      )}
    />
  );
}

export { ConnectorSelect } from '../connectors/ConnectorSelect';
// Indian day-first dates (26/11/2026), as the rest of the app shows them; the browser's own locale may be en-US.
export const formatDate = (iso: string) => new Date(iso).toLocaleDateString('en-IN');
