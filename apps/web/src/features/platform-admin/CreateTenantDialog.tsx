// apps/web/src/features/platform-admin/CreateTenantDialog.tsx
// API-TEN-001 (permission platform.tenant.create): the super admin creates a customer tenant here. The server answers with the new
// tenant and its first owner as INVITED; the sign-in account for that owner is created by the operator provisioning tool, so the
// confirmation says so instead of implying the owner can sign in at once.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import React, { useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import { newIdempotencyKey } from '../../api/client';
import { TemporaryPasswordNotice } from '../../auth/TemporaryPasswordNotice';
import { createPlatformTenant, type ProvisionedTenant } from './api';
import {
  EMPTY_TENANT_FORM,
  ROLE_PRESETS,
  TENANT_TYPES,
  suggestSlug,
  toProvisionBody,
  validateTenantForm,
  type CreateTenantForm,
} from './create-tenant-model';

export interface CreateTenantDialogProps {
  open: boolean;
  onClose: () => void;
}

export function CreateTenantDialog({ open, onClose }: CreateTenantDialogProps) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<CreateTenantForm>(EMPTY_TENANT_FORM);
  const [slugEdited, setSlugEdited] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [created, setCreated] = useState<ProvisionedTenant | null>(null);
  // One key per form fill: a retry after a dropped connection is the same request, so it cannot create the tenant twice.
  const keyRef = useRef(newIdempotencyKey());

  const errors = validateTenantForm(form);
  const set = (patch: Partial<CreateTenantForm>) => setForm((f) => ({ ...f, ...patch }));

  const mutation = useMutation({
    mutationFn: () => createPlatformTenant(toProvisionBody(form), keyRef.current),
    onSuccess: (tenant) => {
      setCreated(tenant);
      queryClient.invalidateQueries({ queryKey: ['platform-tenants'] });
      queryClient.invalidateQueries({ queryKey: ['platform-tenants-summary'] });
    },
  });

  const reset = () => {
    setForm(EMPTY_TENANT_FORM);
    setSlugEdited(false);
    setShowErrors(false);
    setCreated(null);
    mutation.reset();
    keyRef.current = newIdempotencyKey();
  };
  const close = () => {
    onClose();
    // Clear after the close animation so the form does not flash empty.
    setTimeout(reset, 200);
  };
  const submit = () => {
    setShowErrors(true);
    if (Object.keys(errors).length > 0) return;
    mutation.mutate();
  };
  const shown = (key: keyof CreateTenantForm) => (showErrors ? errors[key] : undefined);

  return (
    <Dialog open={open} onClose={mutation.isPending ? undefined : close} fullWidth maxWidth="sm">
      <DialogTitle>{created ? 'Tenant created' : 'Create tenant'}</DialogTitle>
      <DialogContent>
        {created ? (
          <Stack spacing={2} sx={{ pt: 1 }}>
            <Alert severity="success" data-testid="platform.createTenant.created">
              <strong>{created.legalName}</strong> ({created.slug}) is set up with a head office branch and{' '}
              {created.rolePreset === 'SMALL_DSA'
                ? 'an Owner role plus Relationship manager, Telecaller, Loan operations and Finance executive roles'
                : 'an Owner role'}
              .
            </Alert>
            {created.temporaryPassword ? (
              <TemporaryPasswordNotice
                email={form.ownerEmail.trim().toLowerCase()}
                password={created.temporaryPassword}
              />
            ) : (
              <Typography variant="body2">
                The first owner, {form.ownerName.trim()}, is listed as <strong>Invited</strong>. They can sign
                in once their sign-in account for {form.ownerEmail.trim().toLowerCase()} has been created with
                the provisioning tool; until then they cannot reach the app.
              </Typography>
            )}
          </Stack>
        ) : (
          <Stack spacing={2} sx={{ pt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              Sets up a customer tenant with its head office branch and an Owner role, and optionally the
              roles a small DSA starts with. You will be asked for your authenticator code.
            </Typography>
            {mutation.isError && (
              <Alert severity="error" data-testid="platform.createTenant.error">
                {mutation.error instanceof Error
                  ? mutation.error.message
                  : 'The tenant could not be created.'}
              </Alert>
            )}
            <TextField
              label="Legal name"
              value={form.legalName}
              onChange={(e) =>
                set({
                  legalName: e.target.value,
                  ...(slugEdited ? {} : { slug: suggestSlug(e.target.value) }),
                })
              }
              error={Boolean(shown('legalName'))}
              helperText={shown('legalName')}
              inputProps={{ 'data-testid': 'platform.createTenant.legalName' }}
              autoFocus
              required
            />
            <TextField
              label="Tenant slug"
              value={form.slug}
              onChange={(e) => {
                setSlugEdited(true);
                set({ slug: e.target.value.toLowerCase() });
              }}
              error={Boolean(shown('slug'))}
              helperText={
                shown('slug') ?? 'Short unique name, used in the tenant list. Cannot be changed later.'
              }
              inputProps={{ 'data-testid': 'platform.createTenant.slug' }}
              required
            />
            <TextField
              select
              label="Type"
              value={form.tenantType}
              onChange={(e) => set({ tenantType: e.target.value as CreateTenantForm['tenantType'] })}
              inputProps={{ 'data-testid': 'platform.createTenant.type' }}
            >
              {TENANT_TYPES.map((t) => (
                <MenuItem key={t.value} value={t.value}>
                  {t.label}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              label="Starting roles"
              value={form.rolePreset}
              onChange={(e) => set({ rolePreset: e.target.value as CreateTenantForm['rolePreset'] })}
              helperText={ROLE_PRESETS.find((p) => p.value === form.rolePreset)?.hint}
              inputProps={{ 'data-testid': 'platform.createTenant.rolePreset' }}
            >
              {ROLE_PRESETS.map((p) => (
                <MenuItem key={p.value} value={p.value}>
                  {p.label}
                </MenuItem>
              ))}
            </TextField>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
              <TextField
                label="Owner name"
                value={form.ownerName}
                onChange={(e) => set({ ownerName: e.target.value })}
                error={Boolean(shown('ownerName'))}
                helperText={shown('ownerName')}
                inputProps={{ 'data-testid': 'platform.createTenant.ownerName' }}
                required
              />
              <TextField
                label="Owner e-mail"
                type="email"
                value={form.ownerEmail}
                onChange={(e) => set({ ownerEmail: e.target.value })}
                error={Boolean(shown('ownerEmail'))}
                helperText={shown('ownerEmail')}
                inputProps={{ 'data-testid': 'platform.createTenant.ownerEmail' }}
                required
              />
            </Box>
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        {created ? (
          <>
            <Button onClick={close}>Close</Button>
            <Button
              variant="contained"
              component={RouterLink}
              to={`/platform-admin/tenants/${encodeURIComponent(created.id)}`}
              onClick={close}
            >
              Open tenant
            </Button>
          </>
        ) : (
          <>
            <Button onClick={close} disabled={mutation.isPending}>
              Cancel
            </Button>
            <Button
              variant="contained"
              onClick={submit}
              disabled={mutation.isPending}
              data-testid="platform.createTenant.submit"
            >
              {mutation.isPending ? 'Creating…' : 'Create tenant'}
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
