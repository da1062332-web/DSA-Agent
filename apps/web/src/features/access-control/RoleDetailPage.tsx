import { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CardHeader,
  Checkbox,
  Chip,
  CircularProgress,
  Divider,
  FormControlLabel,
  Grid,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { Link as RouterLink, useNavigate, useParams } from 'react-router-dom';
import { deleteRole, fetchPermissions, fetchRoleById, updateRole } from './api';
import { Can } from '../../shell/Can';
import { RowAction } from '../../shell/RowAction';
import { ConfirmDialog, PageHeader, PageContainer, SearchInput } from '../../ui';
import { filterPermissionGroups, groupPermissionsForEditor } from './permission-grouping';
import type { Permission, Role } from './types';

export function RoleDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const [role, setRole] = useState<Role | null>(null);
  const [etag, setEtag] = useState<string | null>(null);
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState<boolean>(false);

  // Form State
  const [name, setName] = useState<string>('');
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>([]);
  const [permSearchInput, setPermSearchInput] = useState<string>('');
  const [permSearchQuery, setPermSearchQuery] = useState<string>('');

  useEffect(() => {
    if (id) {
      loadRole(id);
    }
  }, [id]);

  async function loadRole(roleId: string) {
    setLoading(true);
    setError(null);
    try {
      const [roleRes, permsRes] = await Promise.all([fetchRoleById(roleId), fetchPermissions()]);
      setRole(roleRes.data);
      setEtag(roleRes.etag);
      setName(roleRes.data.name);
      setSelectedPermissions(roleRes.data.permissions);
      setPermissions(permsRes.data);
    } catch (err: any) {
      setError(err?.message || 'Failed to load role details.');
    } finally {
      setLoading(false);
    }
  }

  function handleTogglePermission(code: string) {
    if (selectedPermissions.includes(code)) {
      setSelectedPermissions(selectedPermissions.filter((p) => p !== code));
    } else {
      setSelectedPermissions([...selectedPermissions, code]);
    }
  }

  function handleSelectAllGroup(codes: string[]) {
    const allSelected = codes.every((c) => selectedPermissions.includes(c));
    if (allSelected) {
      setSelectedPermissions(selectedPermissions.filter((c) => !codes.includes(c)));
    } else {
      setSelectedPermissions(Array.from(new Set([...selectedPermissions, ...codes])));
    }
  }

  async function handleSave() {
    if (!id || !role) return;
    setSaving(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const updated = await updateRole(
        id,
        {
          name: name.trim(),
          permissions: selectedPermissions,
        },
        etag || undefined,
      );
      setRole(updated);
      setSuccessMsg(`Role ${updated.name} updated successfully! (Version ${updated.version})`);
      // Reload role to get fresh ETag
      await loadRole(id);
    } catch (err: any) {
      setError(err?.message || 'Failed to update role.');
    } finally {
      setSaving(false);
    }
  }

  function handleDelete() {
    if (!id || !role || role.isTemplate) return;
    setConfirmDeleteOpen(true);
  }

  async function executeDelete() {
    if (!id || !role || role.isTemplate) return;

    setSaving(true);
    setError(null);
    try {
      await deleteRole(id);
      setConfirmDeleteOpen(false);
      navigate('/roles', { replace: true });
    } catch (err: any) {
      setError(err?.message || 'Failed to delete role.');
      setSaving(false);
      setConfirmDeleteOpen(false);
    }
  }

  // Group permissions by module and feature (PERMISSION_GROUPS), so a sub-permission sits with the ones it was split from.
  const groups = groupPermissionsForEditor(permissions);
  const activeQuery = permSearchInput.trim() || permSearchQuery.trim();
  const visibleGroups = filterPermissionGroups(groups, activeQuery);
  const visiblePermissionCount = visibleGroups.reduce((sum, g) => sum + g.permissions.length, 0);

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
        <CircularProgress />
      </Box>
    );
  }

  if (!role) {
    return (
      <PageContainer>
        <Alert severity="error">Role not found.</Alert>
        <Button sx={{ mt: 2 }} variant="outlined" component={RouterLink} to="/roles">
          &larr; Back to Roles
        </Button>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <PageHeader
        title={role.name}
        backTo="/roles"
        badge={
          <Stack direction="row" spacing={1} alignItems="center">
            {role.isTemplate ? (
              <Chip label="System Template" color="primary" variant="outlined" size="small" />
            ) : (
              <Chip label="Custom Role" color="secondary" variant="filled" size="small" />
            )}
            <Chip label={`v${role.version}`} size="small" variant="outlined" />
          </Stack>
        }
        subtitle={
          <Typography variant="body2" sx={{ fontFamily: 'monospace', color: 'text.secondary' }}>
            {role.code} &bull; ID: {role.id}
          </Typography>
        }
        actions={
          <Stack direction="row" spacing={1}>
            {!role.isTemplate && (
              <Can action="role.manage">
                <RowAction allowed={!role.deleteBlocker} reason={role.deleteBlocker ?? undefined}>
                  <Button variant="outlined" color="error" onClick={handleDelete} disabled={saving}>
                    Delete Role
                  </Button>
                </RowAction>
              </Can>
            )}
            {(role.permissionsEditable ?? !role.isTemplate) && (
              <Can action="role.manage">
                <Button variant="contained" onClick={handleSave} disabled={saving}>
                  {saving ? 'Saving...' : 'Save Changes'}
                </Button>
              </Can>
            )}
          </Stack>
        }
      />

      {error && (
        <Alert severity="error" sx={{ mb: 3 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {successMsg && (
        <Alert severity="success" sx={{ mb: 3 }} onClose={() => setSuccessMsg(null)}>
          {successMsg}
        </Alert>
      )}

      {role.permissionsEditable === false && (
        <Alert severity="info" sx={{ mb: 3 }}>
          This role is read-only.
        </Alert>
      )}

      <Grid container spacing={3}>
        {/* Role Metadata Form */}
        <Grid item xs={12} md={4}>
          <Card sx={{ borderRadius: 2, boxShadow: 1, height: '100%' }}>
            <CardHeader title="Role Profile" subheader="Enter the basic details" />
            <Divider />
            <CardContent>
              <Stack spacing={2.5}>
                <TextField
                  label="Role Code"
                  value={role.code}
                  disabled
                  fullWidth
                  helperText="Unique role code (made by the system, cannot be changed)"
                />
                <TextField
                  label="Role Display Name"
                  disabled={role.isTemplate}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  fullWidth
                  required
                />
                <TextField
                  label="Concurrency Version"
                  value={role.version}
                  disabled
                  fullWidth
                  helperText="Optimistic lock version (ETag guarded)"
                />
                <Box sx={{ p: 2, bgcolor: 'action.hover', borderRadius: 1.5 }}>
                  <Typography variant="caption" color="text.secondary" display="block">
                    Permissions Assigned: <strong>{selectedPermissions.length}</strong> of{' '}
                    {permissions.length}
                  </Typography>
                </Box>
              </Stack>
            </CardContent>
          </Card>
        </Grid>

        {/* Permissions Matrix */}
        <Grid item xs={12} md={8}>
          <Card sx={{ borderRadius: 2, boxShadow: 1 }}>
            <CardHeader
              title="Permissions Matrix"
              subheader="Toggle platform capabilities granted by this role"
              action={
                <Button
                  size="small"
                  onClick={() =>
                    setSelectedPermissions(
                      selectedPermissions.length === permissions.length ? [] : permissions.map((p) => p.code),
                    )
                  }
                >
                  {selectedPermissions.length === permissions.length ? 'Deselect All' : 'Select All'}
                </Button>
              }
            />
            <Divider />
            <Box
              component="form"
              onSubmit={(e) => {
                e.preventDefault();
                setPermSearchQuery(permSearchInput);
              }}
              sx={{
                px: 2.5,
                py: 1.5,
                bgcolor: 'grey.50',
                borderBottom: '1px solid',
                borderColor: 'divider',
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: 1.5,
              }}
            >
              <SearchInput
                value={permSearchInput}
                onSearchChange={(val) => {
                  setPermSearchInput(val);
                  if (!val.trim()) setPermSearchQuery('');
                }}
                placeholder="Search permissions by code, description, or module..."
                dataTestId="access-control.permission-search"
                sx={{ flex: 1, minWidth: { xs: '100%', sm: 260 } }}
              />
              <Button
                type="submit"
                variant="outlined"
                size="small"
                data-testid="access-control.permission-search-btn"
                sx={{ height: 40, px: 2.5, whiteSpace: 'nowrap' }}
              >
                Search
              </Button>
              {activeQuery && (
                <Typography variant="caption" color="text.secondary" sx={{ ml: 'auto' }}>
                  Showing {visiblePermissionCount} of {permissions.length} permissions
                </Typography>
              )}
            </Box>
            <CardContent>
              <Stack spacing={3}>
                {visibleGroups.length === 0 ? (
                  <Box sx={{ textAlign: 'center', py: 5 }}>
                    <Typography variant="body2" color="text.secondary" gutterBottom>
                      No permissions match &ldquo;{activeQuery}&rdquo;.
                    </Typography>
                    <Button
                      size="small"
                      variant="outlined"
                      onClick={() => {
                        setPermSearchInput('');
                        setPermSearchQuery('');
                      }}
                    >
                      Clear search
                    </Button>
                  </Box>
                ) : (
                  visibleGroups.map((group) => {
                    const domPerms = group.permissions;
                    const countSelected = domPerms.filter((p) => selectedPermissions.includes(p.code)).length;
                    return (
                      <Box
                        key={group.key}
                        data-testid={`access-control.group.${group.key}`}
                        sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 2 }}
                      >
                        <Stack
                          direction="row"
                          justifyContent="space-between"
                          alignItems="center"
                          sx={{ mb: 1.5 }}
                        >
                          <Stack direction="row" spacing={1} alignItems="center">
                            <Box>
                              <Typography variant="caption" color="text.secondary">
                                {group.moduleLabel}
                              </Typography>
                              <Typography variant="subtitle1" fontWeight={700}>
                                {group.featureLabel}
                              </Typography>
                            </Box>
                            <Chip
                              label={`${countSelected}/${domPerms.length}`}
                              size="small"
                              color={countSelected > 0 ? 'primary' : 'default'}
                              variant="outlined"
                            />
                          </Stack>
                          <Button
                            size="small"
                            variant="text"
                            onClick={() => handleSelectAllGroup(domPerms.map((p) => p.code))}
                          >
                            {countSelected === domPerms.length ? 'Deselect feature' : 'Select all'}
                          </Button>
                        </Stack>
                        <Grid container spacing={1}>
                          {domPerms.map((p) => (
                            <Grid item xs={12} sm={6} key={p.code}>
                              <FormControlLabel
                                control={
                                  <Checkbox
                                    checked={selectedPermissions.includes(p.code)}
                                    onChange={() => handleTogglePermission(p.code)}
                                    size="small"
                                  />
                                }
                                label={
                                  <Box>
                                    <Typography
                                      variant="body2"
                                      fontWeight={600}
                                      sx={{ fontFamily: 'monospace' }}
                                    >
                                      {p.code}
                                    </Typography>
                                    <Typography variant="caption" color="text.secondary">
                                      {p.description}
                                    </Typography>
                                  </Box>
                                }
                              />
                            </Grid>
                          ))}
                        </Grid>
                      </Box>
                    );
                  })
                )}
              </Stack>
            </CardContent>
          </Card>
        </Grid>
      </Grid>

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Delete Role"
        description={`Are you sure you want to delete role "${role.name}"? This action cannot be undone.`}
        severity="error"
        confirmLabel="Delete"
        isLoading={saving}
        onConfirm={executeDelete}
        onClose={() => setConfirmDeleteOpen(false)}
      />
    </PageContainer>
  );
}
