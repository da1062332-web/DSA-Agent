import React, { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CardHeader,
  Chip,
  CircularProgress,
  Container,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControl,
  Grid,
  IconButton,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { DataTable, PageHeader } from '../../ui';
import { Link as RouterLink, useParams } from 'react-router-dom';
import { errorText } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import {
  createEmpanelment,
  fetchLenderWithDetails,
  setLenderContacts,
  updateEmpanelment,
  updateLender,
} from './api';
import type {
  CreateEmpanelmentInput,
  Empanelment,
  EmpanelmentStatus,
  Lender,
  LenderContact,
  LenderStatus,
  LenderType,
  UpdateLenderInput,
} from './types';
import { NotSet } from '../../ui/NotSet';
import { PRODUCT_CATEGORY_OPTIONS, categoryLabel } from '../products/types';
import { RowAction } from '../../shell/RowAction';
import { LenderPoliciesCard } from './LenderPoliciesCard';
import { LenderPackProfileCard } from './LenderPackProfileCard';
import { LenderApiConnectionCard } from './LenderApiConnectionCard'; // P4-11 (Prathamesh)
import { LenderStatementMappingCard } from './LenderStatementMappingCard'; // P2-02 (Devyani)
import { LenderEmailRuleCard } from './LenderEmailRuleCard'; // F-05 (Prathamesh's lane, built by Dipanshu)
import { ReportProblemButton } from '../support/ReportProblemButton'; // P4-12 (Dipanshu)
import { dayAfter, expiryBadge, indiaToday } from './agreement-expiry'; // F-03 (Dipanshu)

export function LenderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const canManage = hasPermission(me.data, 'lender.manage') || hasPermission(me.data, 'config.manage');
  const today = indiaToday(); // F-03: the India date the expiry badges count from

  const [lender, setLender] = useState<Lender | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Edit Profile Dialog
  const [editProfileOpen, setEditProfileOpen] = useState<boolean>(false);
  const [editName, setEditName] = useState<string>('');
  const [editType, setEditType] = useState<LenderType>('BANK');
  const [editRegulatorRef, setEditRegulatorRef] = useState<string>('');
  const [editStatus, setEditStatus] = useState<LenderStatus>('ACTIVE');
  const [editStatusReason, setEditStatusReason] = useState<string>('');
  const [savingProfile, setSavingProfile] = useState<boolean>(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Add Empanelment Dialog
  const [addEmpDialogOpen, setAddEmpDialogOpen] = useState<boolean>(false);
  const [empDsaCode, setEmpDsaCode] = useState<string>('');
  const [empValidFrom, setEmpValidFrom] = useState<string>('');
  const [empValidTo, setEmpValidTo] = useState<string>('');
  const [empCategories, setEmpCategories] = useState<string[]>(['HL']);
  const [empAgreementDocId, setEmpAgreementDocId] = useState<string>('');
  const [savingEmpanelment, setSavingEmpanelment] = useState<boolean>(false);
  const [empError, setEmpError] = useState<string | null>(null);

  // F-03: renew an agreement (a new end date). Renewing is what makes new expiry reminders possible.
  const [renewEmp, setRenewEmp] = useState<Empanelment | null>(null);
  const [renewTo, setRenewTo] = useState<string>('');
  const [renewing, setRenewing] = useState<boolean>(false);
  const [renewError, setRenewError] = useState<string | null>(null);

  // Contacts Management Dialog
  const [contactsDialogOpen, setContactsDialogOpen] = useState<boolean>(false);
  const [contactRows, setContactRows] = useState<
    Array<{
      name: string;
      role: string;
      email: string;
      phone: string;
      channel: string;
      escalationLevel: number;
    }>
  >([]);
  const [savingContacts, setSavingContacts] = useState<boolean>(false);
  const [contactsError, setContactsError] = useState<string | null>(null);

  const loadLender = async () => {
    if (!id) return;
    try {
      setLoading(true);
      setError(null);
      const data = await fetchLenderWithDetails(id);
      setLender(data);
      setEditName(data.name);
      setEditType(data.lenderType);
      setEditRegulatorRef(data.regulatorRef || '');
      setEditStatus(data.status);
      setEditStatusReason('');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLender();
  }, [id]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lender) return;
    if ((editStatus === 'PAUSED' || editStatus === 'TERMINATED') && !editStatusReason.trim()) {
      setEditError('A reason is required to pause or end a banking partner.');
      return;
    }
    try {
      setSavingProfile(true);
      setEditError(null);
      const input: UpdateLenderInput = {
        name: editName.trim(),
        lenderType: editType,
        regulatorRef: editRegulatorRef.trim() || undefined,
        status: editStatus,
        statusReason: editStatus !== 'ACTIVE' ? editStatusReason.trim() : undefined,
      };
      const updated = await updateLender(lender.id, lender.version, input);
      // The PATCH answer is the lender alone: keep the empanelments and contacts already on screen.
      setLender({ ...updated, empanelments: lender.empanelments, contacts: lender.contacts });
      setSuccessMsg('Banking partner profile updated successfully.');
      setEditProfileOpen(false);
    } catch (err) {
      setEditError(errorText(err));
    } finally {
      setSavingProfile(false);
    }
  };

  const handleAddEmpanelment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lender) return;
    if (!empDsaCode.trim()) {
      setEmpError('DSA Code is mandatory.');
      return;
    }
    try {
      setSavingEmpanelment(true);
      setEmpError(null);
      const input: CreateEmpanelmentInput = {
        dsaCode: empDsaCode.trim(),
        validFrom: empValidFrom || undefined,
        validTo: empValidTo || undefined,
        permittedCategories: empCategories,
        agreementDocumentId: empAgreementDocId.trim() || undefined,
      };
      await createEmpanelment(lender.id, input);
      setSuccessMsg(`DSA code "${empDsaCode.trim()}" added.`);
      setAddEmpDialogOpen(false);
      setEmpDsaCode('');
      setEmpAgreementDocId('');
      await loadLender();
    } catch (err) {
      setEmpError(errorText(err));
    } finally {
      setSavingEmpanelment(false);
    }
  };

  const handleToggleEmpanelmentStatus = async (emp: Empanelment, nextStatus: EmpanelmentStatus) => {
    try {
      setError(null);
      await updateEmpanelment(emp.id, emp.version, { status: nextStatus });
      setSuccessMsg(`DSA code ${emp.dsaCode} updated to ${nextStatus}.`);
      await loadLender();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const handleRenew = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renewEmp) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(renewTo)) {
      setRenewError('Choose the new end date.');
      return;
    }
    if (renewEmp.lapsed && renewTo <= today) {
      setRenewError('A lapsed agreement needs an end date after today.');
      return;
    }
    try {
      setRenewing(true);
      setRenewError(null);
      await updateEmpanelment(renewEmp.id, renewEmp.version, { validTo: renewTo });
      setSuccessMsg(`Agreement ${renewEmp.dsaCode} now runs until ${renewTo}.`);
      setRenewEmp(null);
      await loadLender();
    } catch (err) {
      setRenewError(errorText(err));
    } finally {
      setRenewing(false);
    }
  };

  const handleOpenContactsDialog = () => {
    if (!lender) return;
    const existing = lender.contacts ?? [];
    if (existing.length > 0) {
      setContactRows(
        existing.map((c) => ({
          name: c.name,
          role: c.role,
          email: c.email,
          phone: c.phone,
          channel: c.channel,
          escalationLevel: c.escalationLevel,
        })),
      );
    } else {
      setContactRows([
        {
          name: '',
          role: 'Relationship Manager',
          email: '',
          phone: '',
          channel: 'EMAIL',
          escalationLevel: 1,
        },
      ]);
    }
    setContactsError(null);
    setContactsDialogOpen(true);
  };

  const handleSaveContacts = async () => {
    if (!lender) return;
    try {
      setSavingContacts(true);
      setContactsError(null);
      await setLenderContacts(lender.id, lender.version, {
        contacts: contactRows,
      });
      setSuccessMsg('Banking partner contacts and escalation hierarchy updated.');
      setContactsDialogOpen(false);
      await loadLender();
    } catch (err) {
      setContactsError(errorText(err));
    } finally {
      setSavingContacts(false);
    }
  };

  const addContactRow = () => {
    setContactRows([
      ...contactRows,
      {
        name: '',
        role: 'Escalation Officer',
        email: '',
        phone: '',
        channel: 'EMAIL',
        escalationLevel: Math.min(contactRows.length + 1, 5),
      },
    ]);
  };

  const updateContactRow = (
    index: number,
    patch: Partial<{
      name: string;
      role: string;
      email: string;
      phone: string;
      channel: string;
      escalationLevel: number;
    }>,
  ) => {
    setContactRows((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  const removeContactRow = (index: number) => {
    setContactRows(contactRows.filter((_, i) => i !== index));
  };

  if (loading) {
    return (
      <Container maxWidth={false} disableGutters sx={{ py: 6, display: 'flex', justifyContent: 'center' }}>
        <CircularProgress />
      </Container>
    );
  }

  if (!lender) {
    return (
      <Container maxWidth={false} disableGutters>
        <Alert severity="error">Banking partner not found.</Alert>
        <Button component={RouterLink} to="/lenders" sx={{ mt: 2 }}>
          Back to Banking partners
        </Button>
      </Container>
    );
  }

  return (
    <Container maxWidth={false} disableGutters>
      <Button component={RouterLink} to="/lenders" sx={{ mb: 2 }}>
        ← Back to Banking Partner Directory
      </Button>

      {successMsg && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSuccessMsg(null)}>
          {successMsg}
        </Alert>
      )}

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      <PageHeader
        title={lender.name}
        badge={
          <Stack direction="row" spacing={1} alignItems="center">
            <Chip label={lender.lenderType} size="small" variant="outlined" />
            <Chip
              label={lender.status}
              size="small"
              color={
                lender.status === 'ACTIVE' ? 'success' : lender.status === 'PAUSED' ? 'warning' : 'error'
              }
            />
          </Stack>
        }
        subtitle={`Version ${lender.version}`}
        actions={
          <Stack direction="row" spacing={1}>
            {/* P4-12 (Dipanshu): report a system problem against this lender. */}
            <ReportProblemButton referenceType="LENDER" referenceId={lender.id} stage={lender.status} />
            {canManage && (
              <Button variant="outlined" size="small" onClick={() => setEditProfileOpen(true)}>
                Edit Profile
              </Button>
            )}
          </Stack>
        }
      />

      {/* Profile Card */}
      <Card sx={{ mb: 4 }}>
        <CardContent>
          <Grid container spacing={3}>
            <Grid item xs={12} sm={4}>
              <Typography variant="caption" color="text.secondary">
                Regulator Reference
              </Typography>
              <Typography variant="body1" fontWeight={500}>
                {lender.regulatorRef || 'Not Specified'}
              </Typography>
            </Grid>
            <Grid item xs={12} sm={4}>
              <Typography variant="caption" color="text.secondary">
                Global Reference
              </Typography>
              <Typography variant="body1" fontWeight={500}>
                {lender.globalLenderRef || <NotSet />}
              </Typography>
            </Grid>
            <Grid item xs={12} sm={4}>
              <Typography variant="caption" color="text.secondary">
                Created At
              </Typography>
              <Typography variant="body1" fontWeight={500}>
                {new Date(lender.createdAt).toLocaleDateString()}
              </Typography>
            </Grid>
          </Grid>
        </CardContent>
      </Card>

      {/* Credit policies (P1-04, Dipanshu) */}
      <LenderPoliciesCard lenderId={lender.id} lenderOpen={lender.status !== 'TERMINATED'} />

      {/* Document pack profile (P2-04, Dipanshu) */}
      <LenderPackProfileCard lenderId={lender.id} />

      {/* Lender API connection: push on submit and signed status updates (P4-11, Prathamesh) */}
      <LenderApiConnectionCard lenderId={lender.id} />

      {/* How this lender's remittance statement is read (P2-02, Devyani) */}
      <LenderStatementMappingCard lenderId={lender.id} />

      {/* How this lender's status emails are read (F-05) */}
      <LenderEmailRuleCard lenderId={lender.id} />

      {/* Your DSA codes */}
      <Card sx={{ mb: 4 }}>
        <CardHeader
          title={
            <Typography variant="h6" fontWeight={700}>
              Your DSA codes
            </Typography>
          }
          subheader="The code each banking partner gave your firm, the loan types it covers and how long it is valid"
          action={
            canManage && (
              <Button
                variant="contained"
                size="small"
                onClick={() => {
                  setEmpError(null);
                  setAddEmpDialogOpen(true);
                }}
              >
                Add DSA code
              </Button>
            )
          }
        />
        <Divider />
        <DataTable<NonNullable<typeof lender.empanelments>[number]>
          dataTestId="lender.table.empanelments"
          data={lender.empanelments ?? []}
          keyExtractor={(emp) => emp.id}
          emptyMessage="No DSA code added yet. Add one before you send loan files to this banking partner."
          columns={[
            { id: 'code', header: 'DSA Code', render: (emp) => <strong>{emp.dsaCode}</strong> },
            {
              id: 'range',
              header: 'Valid Range',
              render: (emp) => (
                <Stack spacing={0.5} alignItems="flex-start">
                  <span>
                    {new Date(emp.validFrom).toLocaleDateString()} —{' '}
                    {emp.validTo ? new Date(emp.validTo).toLocaleDateString() : 'Indefinite'}
                  </span>
                  {/* F-03: how long the agreement has left; cases stop the day after the end date. */}
                  {(() => {
                    const badge = expiryBadge(emp, today);
                    return badge ? (
                      <Chip
                        size="small"
                        variant="outlined"
                        color={badge.color}
                        label={badge.label}
                        data-testid={`lender.empanelment.expiry.${emp.id}`}
                      />
                    ) : null;
                  })()}
                </Stack>
              ),
            },
            {
              id: 'categories',
              header: 'Permitted Categories',
              render: (emp) => (
                <Stack direction="row" spacing={0.5} flexWrap="wrap">
                  {emp.permittedCategories?.map((c: string) => (
                    <Chip key={c} label={c} size="small" />
                  ))}
                </Stack>
              ),
            },
            {
              id: 'agreement',
              header: 'Agreement Ref',
              render: (emp) => emp.agreementDocumentId || <NotSet />,
            },
            {
              id: 'status',
              header: 'Status',
              render: (emp) => (
                <Chip
                  label={emp.status}
                  size="small"
                  color={emp.status === 'ACTIVE' ? 'success' : 'warning'}
                />
              ),
            },
            {
              id: 'actions',
              header: 'Actions',
              align: 'right',
              render: (emp) => (
                <>
                  <RowAction allowed={canManage && emp.status === 'ACTIVE'}>
                    <Button
                      size="small"
                      color="warning"
                      onClick={() => handleToggleEmpanelmentStatus(emp, 'SUSPENDED')}
                    >
                      Suspend
                    </Button>
                  </RowAction>
                  {/* F-03: a lapsed agreement (expired by its end date, not terminated by a person) can be renewed too. */}
                  <RowAction allowed={canManage && (emp.status !== 'EXPIRED' || !!emp.lapsed)}>
                    <Button
                      size="small"
                      data-testid={`lender.empanelment.renew.${emp.id}`}
                      onClick={() => {
                        setRenewError(null);
                        setRenewTo(emp.validTo ?? '');
                        setRenewEmp(emp);
                      }}
                    >
                      Renew
                    </Button>
                  </RowAction>
                  <RowAction allowed={canManage && emp.status === 'SUSPENDED'}>
                    <Button
                      size="small"
                      color="success"
                      onClick={() => handleToggleEmpanelmentStatus(emp, 'ACTIVE')}
                    >
                      Reactivate
                    </Button>
                  </RowAction>
                </>
              ),
            },
          ]}
        />
      </Card>

      {/* Contacts & Escalation Matrix */}
      <Card>
        <CardHeader
          title={
            <Typography variant="h6" fontWeight={700}>
              Contacts & Escalation Matrix
            </Typography>
          }
          subheader="Relationship managers and escalation hierarchy levels 1 to 5"
          action={
            canManage && (
              <Button variant="outlined" size="small" onClick={handleOpenContactsDialog}>
                Manage Contacts
              </Button>
            )
          }
        />
        <Divider />
        <DataTable<NonNullable<typeof lender.contacts>[number]>
          dataTestId="lender.table.contacts"
          data={lender.contacts ?? []}
          keyExtractor={(c) => c.id}
          emptyMessage="No contacts registered for this banking partner."
          columns={[
            {
              id: 'level',
              header: 'Escalation Level',
              render: (c) => <Chip label={`Level ${c.escalationLevel}`} size="small" color="primary" />,
            },
            { id: 'name', header: 'Contact Name', render: (c) => <strong>{c.name}</strong> },
            { id: 'role', header: 'Role', render: (c) => c.role },
            { id: 'channel', header: 'Channel', render: (c) => c.channel },
            { id: 'email', header: 'Email', render: (c) => c.email },
            { id: 'phone', header: 'Phone', render: (c) => c.phone },
          ]}
        />
      </Card>

      {/* Edit Profile Modal */}
      <Dialog open={editProfileOpen} onClose={() => setEditProfileOpen(false)} maxWidth="sm" fullWidth>
        <form onSubmit={handleSaveProfile}>
          <DialogTitle>Edit Banking Partner Profile</DialogTitle>
          <DialogContent>
            {editError && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {editError}
              </Alert>
            )}
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField
                required
                fullWidth
                label="Banking Partner Legal Name"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
              />
              <FormControl fullWidth>
                <InputLabel id="lender-detail-banking-partner-type">Banking Partner Type</InputLabel>
                <Select
                  labelId="lender-detail-banking-partner-type"
                  value={editType}
                  label="Banking Partner Type"
                  onChange={(e) => setEditType(e.target.value as LenderType)}
                >
                  <MenuItem value="BANK">Commercial Bank</MenuItem>
                  <MenuItem value="NBFC">NBFC</MenuItem>
                  <MenuItem value="HFC">Housing Finance Company (HFC)</MenuItem>
                </Select>
              </FormControl>
              <TextField
                fullWidth
                label="RBI / Regulator Reference"
                value={editRegulatorRef}
                onChange={(e) => setEditRegulatorRef(e.target.value)}
              />
              <FormControl fullWidth>
                <InputLabel id="lender-detail-standing-status">Standing Status</InputLabel>
                <Select
                  labelId="lender-detail-standing-status"
                  value={editStatus}
                  label="Standing Status"
                  onChange={(e) => setEditStatus(e.target.value as LenderStatus)}
                >
                  <MenuItem value="ACTIVE">Active</MenuItem>
                  <MenuItem value="PAUSED">Paused</MenuItem>
                  <MenuItem value="TERMINATED">Ended</MenuItem>
                </Select>
              </FormControl>
              {(editStatus === 'PAUSED' || editStatus === 'TERMINATED') && (
                <TextField
                  fullWidth
                  required
                  label="Status Change Reason"
                  value={editStatusReason}
                  onChange={(e) => setEditStatusReason(e.target.value)}
                  placeholder="Explain why this banking partner is paused or ended"
                  helperText="Required when setting status to Paused or Ended"
                />
              )}
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setEditProfileOpen(false)}>Cancel</Button>
            <Button type="submit" variant="contained" disabled={savingProfile}>
              {savingProfile ? <CircularProgress size={24} /> : 'Save Changes'}
            </Button>
          </DialogActions>
        </form>
      </Dialog>

      {/* Add Empanelment Modal */}
      <Dialog open={addEmpDialogOpen} onClose={() => setAddEmpDialogOpen(false)} maxWidth="sm" fullWidth>
        <form onSubmit={handleAddEmpanelment}>
          <DialogTitle>Add DSA code</DialogTitle>
          <DialogContent>
            {empError && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {empError}
              </Alert>
            )}
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField
                required
                fullWidth
                label="DSA Code"
                placeholder="e.g. HDFC-DSA-9874"
                value={empDsaCode}
                onChange={(e) => setEmpDsaCode(e.target.value)}
              />
              <TextField
                fullWidth
                type="date"
                label="Valid From"
                InputLabelProps={{ shrink: true }}
                value={empValidFrom}
                onChange={(e) => setEmpValidFrom(e.target.value)}
              />
              <TextField
                fullWidth
                type="date"
                label="Valid To (Optional)"
                InputLabelProps={{ shrink: true }}
                value={empValidTo}
                onChange={(e) => setEmpValidTo(e.target.value)}
              />
              <FormControl fullWidth>
                <InputLabel id="lender-detail-permitted-product-categories">
                  Permitted Product Categories
                </InputLabel>
                <Select
                  labelId="lender-detail-permitted-product-categories"
                  multiple
                  value={empCategories}
                  label="Permitted Product Categories"
                  onChange={(e) =>
                    setEmpCategories(typeof e.target.value === 'string' ? [e.target.value] : e.target.value)
                  }
                  renderValue={(selected) => selected.map(categoryLabel).join(', ')}
                >
                  {PRODUCT_CATEGORY_OPTIONS.map((option) => (
                    <MenuItem key={option.value} value={option.value}>
                      {option.label}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
              <TextField
                fullWidth
                label="Agreement Document ID / Storage Ref"
                placeholder="e.g. doc_empanelment_agreement_2026.pdf"
                value={empAgreementDocId}
                onChange={(e) => setEmpAgreementDocId(e.target.value)}
              />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setAddEmpDialogOpen(false)}>Cancel</Button>
            <Button type="submit" variant="contained" disabled={savingEmpanelment}>
              {savingEmpanelment ? <CircularProgress size={24} /> : 'Add DSA code'}
            </Button>
          </DialogActions>
        </form>
      </Dialog>

      {/* F-03: renew an agreement (a new end date) */}
      <Dialog open={!!renewEmp} onClose={() => setRenewEmp(null)} maxWidth="xs" fullWidth>
        <form onSubmit={handleRenew}>
          <DialogTitle>Renew agreement {renewEmp?.dsaCode}</DialogTitle>
          <DialogContent>
            {renewError && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {renewError}
              </Alert>
            )}
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Cases can be sent to this banking partner through the end date, inclusive. Reminders come 60, 30 and 7
              days before it.
            </Typography>
            <TextField
              fullWidth
              required
              type="date"
              label="New end date"
              InputLabelProps={{ shrink: true }}
              inputProps={{
                min: renewEmp?.lapsed ? dayAfter(today) : renewEmp?.validFrom,
                'data-testid': 'lender.empanelment.renew.validTo',
              }}
              value={renewTo}
              onChange={(e) => setRenewTo(e.target.value)}
            />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setRenewEmp(null)}>Cancel</Button>
            <Button
              type="submit"
              variant="contained"
              disabled={renewing}
              data-testid="lender.empanelment.renew.save"
            >
              {renewing ? <CircularProgress size={24} /> : 'Renew'}
            </Button>
          </DialogActions>
        </form>
      </Dialog>

      {/* Contacts Management Dialog */}
      <Dialog open={contactsDialogOpen} onClose={() => setContactsDialogOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle>Manage Banking Partner Contacts & Escalation Matrix</DialogTitle>
        <DialogContent>
          {contactsError && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {contactsError}
            </Alert>
          )}
          <Stack spacing={2} sx={{ mt: 1 }}>
            {contactRows.map((row, index) => (
              <Paper
                key={`contact-row-${index}-${row.email || row.name || index}`}
                sx={{ p: 2, bgcolor: 'grey.50' }}
                variant="outlined"
              >
                <Grid container spacing={2} alignItems="center">
                  <Grid item xs={12} sm={3}>
                    <TextField
                      required
                      fullWidth
                      size="small"
                      label="Contact Name"
                      value={row.name}
                      onChange={(e) => updateContactRow(index, { name: e.target.value })}
                    />
                  </Grid>
                  <Grid item xs={12} sm={3}>
                    <TextField
                      required
                      fullWidth
                      size="small"
                      label="Role"
                      value={row.role}
                      onChange={(e) => updateContactRow(index, { role: e.target.value })}
                    />
                  </Grid>
                  <Grid item xs={12} sm={2}>
                    <FormControl fullWidth size="small">
                      <InputLabel id={`lender-detail-level-${index}`}>Level</InputLabel>
                      <Select
                        labelId={`lender-detail-level-${index}`}
                        value={row.escalationLevel}
                        label="Level"
                        onChange={(e) => updateContactRow(index, { escalationLevel: Number(e.target.value) })}
                      >
                        {[1, 2, 3, 4, 5].map((lvl) => (
                          <MenuItem key={lvl} value={lvl}>
                            Level {lvl}
                          </MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                  </Grid>
                  <Grid item xs={12} sm={2}>
                    <FormControl fullWidth size="small">
                      <InputLabel id={`lender-detail-channel-${index}`}>Channel</InputLabel>
                      <Select
                        labelId={`lender-detail-channel-${index}`}
                        value={row.channel}
                        label="Channel"
                        onChange={(e) => updateContactRow(index, { channel: String(e.target.value) })}
                      >
                        <MenuItem value="EMAIL">Email</MenuItem>
                        <MenuItem value="PHONE">Phone</MenuItem>
                        <MenuItem value="PORTAL">Portal</MenuItem>
                        <MenuItem value="IN_PERSON">In Person</MenuItem>
                      </Select>
                    </FormControl>
                  </Grid>
                  <Grid item xs={12} sm={3}>
                    <TextField
                      required
                      fullWidth
                      size="small"
                      label="Email"
                      value={row.email}
                      onChange={(e) => updateContactRow(index, { email: e.target.value })}
                    />
                  </Grid>
                  <Grid item xs={12} sm={3}>
                    <TextField
                      required
                      fullWidth
                      size="small"
                      label="Phone"
                      value={row.phone}
                      onChange={(e) => updateContactRow(index, { phone: e.target.value })}
                    />
                  </Grid>
                  <Grid item xs={12} sm={1}>
                    <Button
                      color="error"
                      size="small"
                      onClick={() => removeContactRow(index)}
                      disabled={contactRows.length === 1}
                    >
                      Remove
                    </Button>
                  </Grid>
                </Grid>
              </Paper>
            ))}
            <Button variant="outlined" onClick={addContactRow} sx={{ alignSelf: 'flex-start' }}>
              + Add Contact
            </Button>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setContactsDialogOpen(false)}>Cancel</Button>
          <Button onClick={handleSaveContacts} variant="contained" disabled={savingContacts}>
            {savingContacts ? <CircularProgress size={24} /> : 'Save Contacts Matrix'}
          </Button>
        </DialogActions>
      </Dialog>
    </Container>
  );
}
