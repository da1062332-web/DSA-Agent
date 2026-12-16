import React, { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  CircularProgress,
  Divider,
  FormControl,
  FormControlLabel,
  FormGroup,
  FormHelperText,
  Grid,
  InputLabel,
  MenuItem,
  Select,
  TextField,
  Typography,
} from '@mui/material';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { PageHeader, PageContainer } from '../../ui';
import { createInvitation, fetchBranches, fetchRoles } from './api';
import type { Branch, Role } from './types';
import { useMe } from '../../api/useMe';
import { TemporaryPasswordNotice } from '../../auth/TemporaryPasswordNotice';

/**
 * The staff roles a branch-scoped manager may give, mirroring BRANCH_ASSIGNABLE_ROLE_CODES in
 * apps/api/src/modules/platform/role-guards.ts (role audit 2026-12-09, RA-01). The API is the check; this only keeps the form from
 * offering roles or branches the API will refuse.
 */
const BRANCH_ASSIGNABLE_ROLE_CODES = ['ROLE-RM', 'ROLE-SALES-EXEC', 'ROLE-LOAN-OPS', 'ROLE-TEAM-MGR'];

export function UserCreatePage() {
  const navigate = useNavigate();
  const me = useMe().data;
  const userManageGrants = (me?.grants ?? []).filter((g) => g.code === 'user.manage' || g.code === 'user.invite');
  const tenantAdmin = (me?.grants ?? []).some((g) => g.code === 'user.manage' && g.scope === 'TENANT');
  const myBranchIds = new Set(userManageGrants.filter((g) => g.scope === 'BRANCH').flatMap((g) => g.branchIds));

  const [allBranches, setAllBranches] = useState<Branch[]>([]);
  const [allRoles, setAllRoles] = useState<Role[]>([]);
  // A branch-scoped manager invites into their own branches, with the staff roles they may give (fails closed until /v1/me loads).
  const branches = tenantAdmin ? allBranches : allBranches.filter((b) => myBranchIds.has(b.id));
  const roles = tenantAdmin ? allRoles : allRoles.filter((r) => BRANCH_ASSIGNABLE_ROLE_CODES.includes(r.code));
  const [loadingLookups, setLoadingLookups] = useState<boolean>(true);

  // Form Fields
  const [displayName, setDisplayName] = useState<string>('');
  const [email, setEmail] = useState<string>('');
  const [mobileE164, setMobileE164] = useState<string>('');
  const [primaryBranchId, setPrimaryBranchId] = useState<string>('');
  const [selectedRoleIds, setSelectedRoleIds] = useState<string[]>([]);

  // Errors & Loading
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  // Set when temporary passwords are on: the page stays to show the password once, then the administrator opens the user.
  const [issued, setIssued] = useState<{ userId: string; email: string; password: string } | null>(null);

  useEffect(() => {
    async function loadLookups() {
      try {
        const [branchesList, rolesList] = await Promise.all([
          fetchBranches().catch(() => []),
          fetchRoles().catch(() => []),
        ]);
        setAllBranches(branchesList);
        setAllRoles(rolesList);
      } catch (_err) {
        setErrorMessage('Failed to load branches and roles options.');
      } finally {
        setLoadingLookups(false);
      }
    }
    void loadLookups();
  }, []);

  // Default the branch to the first one this user may invite into, once both the lists and the user's permissions are in.
  const firstBranchId = branches[0]?.id ?? '';
  useEffect(() => {
    if (!primaryBranchId && firstBranchId) setPrimaryBranchId(firstBranchId);
  }, [firstBranchId, primaryBranchId]);

  const handleRoleToggle = (roleId: string) => {
    setSelectedRoleIds((prev) =>
      prev.includes(roleId) ? prev.filter((id) => id !== roleId) : [...prev, roleId],
    );
  };

  const validate = (): boolean => {
    const errors: Record<string, string> = {};

    if (!displayName.trim()) {
      errors.displayName = 'Full name is required.';
    } else if (displayName.trim().length > 100) {
      errors.displayName = 'Full name cannot exceed 100 characters.';
    }

    if (!email.trim()) {
      errors.email = 'Email address is required.';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      errors.email = 'Please enter a valid email address.';
    }

    if (mobileE164.trim() && !/^\+[1-9][0-9]{7,14}$/.test(mobileE164.trim())) {
      errors.mobileE164 = 'Must be in E.164 international format (e.g. +919876543210).';
    }

    if (!primaryBranchId) {
      errors.primaryBranchId = 'Please select a primary branch.';
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (!validate()) return;

    setIsSubmitting(true);
    try {
      // New staff are always invited: the server records the invitation and the provisioning worker creates their sign-in account and
      // sends the e-mail. They become active when they set a password and sign in with it.
      const created = await createInvitation({
        displayName: displayName.trim(),
        email: email.trim().toLowerCase(),
        mobileE164: mobileE164.trim() || null,
        primaryBranchId,
        roleIds: selectedRoleIds,
      });

      if (created.temporaryPassword) {
        setIssued({ userId: created.id, email: created.email, password: created.temporaryPassword });
      } else {
        navigate(`/users/${created.id}`, { state: { invitationSent: true } });
      }
    } catch (err) {
      setErrorMessage((err as Error).message || 'Failed to create user.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <PageContainer>
      {/* Navigation */}
      <Button component={RouterLink} to="/users" variant="text" sx={{ mb: 2, fontWeight: 500 }}>
        &larr; Back to Staff Directory
      </Button>

      <PageHeader
        title="Create New Staff User"
        subtitle="Create a new user account with branch association, contact details, and role assignments."
      />

      <Card sx={{ borderRadius: 3, boxShadow: 2 }}>
        <CardContent sx={{ p: 4 }}>
          {errorMessage && (
            <Alert severity="error" sx={{ mb: 3 }} onClose={() => setErrorMessage(null)}>
              {errorMessage}
            </Alert>
          )}

          {issued ? (
            <Box data-testid="users.create.issued">
              <Alert severity="success" sx={{ mb: 2 }}>
                The account for {issued.email} is created.
              </Alert>
              <TemporaryPasswordNotice email={issued.email} password={issued.password} />
              <Button
                variant="contained"
                sx={{ mt: 3 }}
                onClick={() => navigate(`/users/${issued.userId}`)}
                data-testid="users.create.openUser"
              >
                Open user
              </Button>
            </Box>
          ) : loadingLookups ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
              <CircularProgress />
            </Box>
          ) : (
            <Box component="form" onSubmit={handleSubmit} noValidate>
              <Grid container spacing={3}>
                {/* Full Name */}
                <Grid item xs={12} sm={6}>
                  <TextField
                    required
                    fullWidth
                    label="Full Name"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    error={Boolean(fieldErrors.displayName)}
                    helperText={fieldErrors.displayName || 'e.g. Rahul Sharma'}
                    data-testid="users.create.displayName"
                  />
                </Grid>

                {/* Email Address */}
                <Grid item xs={12} sm={6}>
                  <TextField
                    required
                    fullWidth
                    type="email"
                    label="Work Email Address"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    error={Boolean(fieldErrors.email)}
                    helperText={fieldErrors.email || 'Unique email within this organization'}
                    data-testid="users.create.email"
                  />
                </Grid>

                {/* Mobile Number */}
                <Grid item xs={12} sm={6}>
                  <TextField
                    fullWidth
                    label="Mobile Number (E.164 format)"
                    value={mobileE164}
                    onChange={(e) => setMobileE164(e.target.value)}
                    error={Boolean(fieldErrors.mobileE164)}
                    helperText={fieldErrors.mobileE164 || 'e.g. +919876543210'}
                    data-testid="users.create.mobile"
                  />
                </Grid>

                {/* Primary Branch */}
                <Grid item xs={12} sm={6}>
                  <FormControl fullWidth required error={Boolean(fieldErrors.primaryBranchId)}>
                    <InputLabel id="user-create-primary-branch">Primary Branch</InputLabel>
                    <Select
                      labelId="user-create-primary-branch"
                      value={primaryBranchId}
                      label="Primary Branch"
                      onChange={(e) => setPrimaryBranchId(e.target.value)}
                      data-testid="users.create.branch"
                    >
                      {branches.map((b) => (
                        <MenuItem key={b.id} value={b.id}>
                          {b.name} ({b.code})
                        </MenuItem>
                      ))}
                    </Select>
                    {fieldErrors.primaryBranchId && (
                      <FormHelperText>{fieldErrors.primaryBranchId}</FormHelperText>
                    )}
                  </FormControl>
                </Grid>

                {/* Role Assignments Section */}
                <Grid item xs={12}>
                  <Divider sx={{ my: 1 }} />
                  <Typography variant="subtitle1" fontWeight={600} sx={{ mt: 1, mb: 1 }}>
                    Role Assignments
                  </Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                    Assign roles to grant permissions for lead assignment, credit checks and loans.
                  </Typography>

                  {roles.length === 0 ? (
                    <Typography variant="body2" color="text.secondary">
                      No roles configured in your company yet.
                    </Typography>
                  ) : (
                    <FormGroup row>
                      <Grid container spacing={1}>
                        {roles.map((role) => (
                          <Grid item xs={12} sm={6} key={role.id}>
                            <FormControlLabel
                              control={
                                <Checkbox
                                  checked={selectedRoleIds.includes(role.id)}
                                  onChange={() => handleRoleToggle(role.id)}
                                  data-testid={`users.create.role.${role.code}`}
                                />
                              }
                              label={
                                <Box>
                                  <Typography variant="body2" fontWeight={600}>
                                    {role.name}
                                  </Typography>
                                  <Typography variant="caption" color="text.secondary">
                                    {role.code} &bull; {role.permissions.length} permissions
                                  </Typography>
                                </Box>
                              }
                            />
                          </Grid>
                        ))}
                      </Grid>
                    </FormGroup>
                  )}
                </Grid>
              </Grid>

              {/* Form Actions */}
              <Box sx={{ mt: 4, display: 'flex', justifyContent: 'flex-end', gap: 2 }}>
                <Button variant="outlined" component={RouterLink} to="/users" disabled={isSubmitting}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="contained"
                  size="large"
                  disabled={isSubmitting}
                  data-testid="users.create.submit"
                >
                  {isSubmitting ? <CircularProgress size={24} /> : 'Create Staff User'}
                </Button>
              </Box>
            </Box>
          )}
        </CardContent>
      </Card>
    </PageContainer>
  );
}
