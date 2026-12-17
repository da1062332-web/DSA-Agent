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
  Grid,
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
import { LenderName } from '../../shell/display';
import { Link as RouterLink, useParams } from 'react-router-dom';
import { errorText } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { createProductVersion, fetchProductById, fetchProductVersions } from './api';
import type { CreateProductVersionInput, LoanProduct, ProductVersion } from './types';
import { NotSet } from '../../ui/NotSet';
import {
  STANDING_COLOR,
  STANDING_LABEL,
  effectiveFromFor,
  localDate,
  versionErrorText,
  versionInForce,
  versionSavedMessage,
  versionStanding,
} from './version-standing';

export function ProductDetailPage() {
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const canManage = hasPermission(me.data, 'product.manage') || hasPermission(me.data, 'config.manage');

  const [product, setProduct] = useState<LoanProduct | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Add Version Dialog
  const [addVersionOpen, setAddVersionOpen] = useState<boolean>(false);
  const [verEffectiveFrom, setVerEffectiveFrom] = useState<string>(localDate(new Date()));
  const [verAmountMin, setVerAmountMin] = useState<number>(500000);
  const [verAmountMax, setVerAmountMax] = useState<number>(50000000);
  const [verTenureMin, setVerTenureMin] = useState<number>(12);
  const [verTenureMax, setVerTenureMax] = useState<number>(240);
  // DEF-21: no made-up rate or fee is pre-filled; the form takes the version in force's terms when there is one, else stays empty.
  const [verRateText, setVerRateText] = useState<string>('');
  const [verFeeText, setVerFeeText] = useState<string>('');
  const [verDocProfileId, setVerDocProfileId] = useState<string>('');
  const [savingVersion, setSavingVersion] = useState<boolean>(false);
  const [versionError, setVersionError] = useState<string | null>(null);

  const loadProduct = async () => {
    if (!id) return;
    try {
      setLoading(true);
      setError(null);
      const [found, versionsRes] = await Promise.all([
        fetchProductById(id),
        fetchProductVersions(id).catch(() => ({ data: [] })),
      ]);
      const rawVersions = versionsRes.data ?? [];
      const normalizedVersions: ProductVersion[] = rawVersions.map((v: any) => ({
        ...v,
        tenureMin: v.tenureMin ?? v.tenureMinMonths ?? 12,
        tenureMax: v.tenureMax ?? v.tenureMaxMonths ?? 60,
      }));
      // The version in force, as the API says; never the newest by default (a scheduled one is not in force yet: DEF-21).
      const activeVer = versionInForce(normalizedVersions);

      const fullProduct: LoanProduct = {
        ...found,
        activeVersion: activeVer ?? undefined,
        activeVersionNo: activeVer ? activeVer.versionNo : undefined,
        versions: normalizedVersions,
      };

      setProduct(fullProduct);
      if (activeVer) {
        setVerAmountMin(Number(activeVer.amountMin));
        setVerAmountMax(Number(activeVer.amountMax));
        setVerTenureMin(activeVer.tenureMin);
        setVerTenureMax(activeVer.tenureMax);
        setVerRateText(activeVer.illustrativeRateText || '');
        setVerFeeText(activeVer.feeText || '');
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadProduct();
  }, [id]);

  const handleCreateVersion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!product) return;
    if (verAmountMin > verAmountMax) {
      setVersionError('Min amount cannot exceed max amount.');
      return;
    }
    try {
      setSavingVersion(true);
      setVersionError(null);
      const input: CreateProductVersionInput = {
        effectiveFrom: effectiveFromFor(verEffectiveFrom, new Date()),
        amountMin: verAmountMin,
        amountMax: verAmountMax,
        tenureMin: verTenureMin,
        tenureMax: verTenureMax,
        illustrativeRateText: verRateText.trim() || undefined,
        feeText: verFeeText.trim() || undefined,
        documentProfileId: verDocProfileId.trim() || undefined,
      };
      const createdVer = await createProductVersion(product.id, input);
      setSuccessMsg(versionSavedMessage(createdVer, new Date(), versionInForce(product.versions ?? [])));
      setAddVersionOpen(false);
      await loadProduct();
    } catch (err) {
      setVersionError(versionErrorText(err, product.versions ?? []));
    } finally {
      setSavingVersion(false);
    }
  };

  if (loading) {
    return (
      <Container maxWidth={false} disableGutters sx={{ py: 6, display: 'flex', justifyContent: 'center' }}>
        <CircularProgress />
      </Container>
    );
  }

  if (!product) {
    return (
      <Container maxWidth={false} disableGutters>
        <Alert severity="error">Loan product not found.</Alert>
        <Button component={RouterLink} to="/products" sx={{ mt: 2 }}>
          Back to list
        </Button>
      </Container>
    );
  }

  const versionsList = product.versions ?? (product.activeVersion ? [product.activeVersion] : []);

  return (
    <Container maxWidth={false} disableGutters>
      <Button component={RouterLink} to="/products" sx={{ mb: 2 }}>
        ← Back to products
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
        title={product.name}
        badge={
          <Stack direction="row" spacing={1} alignItems="center">
            <Chip label={product.category} size="small" variant="outlined" />
            <Chip
              label={product.secured ? 'Secured' : 'Unsecured'}
              size="small"
              color={product.secured ? 'primary' : 'default'}
            />
            <Chip
              label={product.status}
              size="small"
              color={product.status === 'ACTIVE' ? 'success' : 'default'}
            />
          </Stack>
        }
        subtitle={
          <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
            <span>Banking partner: </span>
            <LenderName id={product.lenderId} fallback={product.lenderName || product.lenderId} />
            <span>
              {' '}
              | In force: {product.activeVersionNo ? `v${product.activeVersionNo}` : 'no version yet'}
            </span>
          </Box>
        }
      />

      {/* Product Overview Card */}
      <Card sx={{ mb: 4 }}>
        <CardContent>
          <Grid container spacing={3}>
            <Grid item xs={12} sm={3}>
              <Typography variant="caption" color="text.secondary">
                Loan Amount Limits
              </Typography>
              <Typography variant="body1" fontWeight={600}>
                {product.activeVersion ? (
                  `₹${Number(product.activeVersion.amountMin).toLocaleString('en-IN')} – ₹${Number(product.activeVersion.amountMax).toLocaleString('en-IN')}`
                ) : (
                  <NotSet />
                )}
              </Typography>
            </Grid>
            <Grid item xs={12} sm={3}>
              <Typography variant="caption" color="text.secondary">
                Tenure Limits
              </Typography>
              <Typography variant="body1" fontWeight={600}>
                {product.activeVersion ? (
                  `${product.activeVersion.tenureMin} – ${product.activeVersion.tenureMax} Months`
                ) : (
                  <NotSet />
                )}
              </Typography>
            </Grid>
            <Grid item xs={12} sm={3}>
              <Typography variant="caption" color="text.secondary">
                Illustrative Rate
              </Typography>
              <Typography variant="body1" fontWeight={600}>
                {/* Re-test 2 2026-12-03, LND-04: no made-up terms here either; the version table says Not set too. */}
                {product.activeVersion?.illustrativeRateText || <NotSet />}
              </Typography>
            </Grid>
            <Grid item xs={12} sm={3}>
              <Typography variant="caption" color="text.secondary">
                Processing Fee
              </Typography>
              <Typography variant="body1" fontWeight={600}>
                {product.activeVersion?.feeText || <NotSet />}
              </Typography>
            </Grid>
          </Grid>
        </CardContent>
      </Card>

      {/* Version Management Section */}
      <Card>
        <CardHeader
          title={
            <Typography variant="h6" fontWeight={700}>
              Product Version Governance
            </Typography>
          }
          subheader="Dated versions that do not change once applications and cases use them"
          action={
            canManage && (
              <Button
                variant="contained"
                size="small"
                onClick={() => {
                  setVersionError(null);
                  setAddVersionOpen(true);
                }}
              >
                Create New Version
              </Button>
            )
          }
        />
        <Divider />
        <DataTable<(typeof versionsList)[number]>
          dataTestId="products.table.versions"
          data={versionsList}
          keyExtractor={(ver) => ver.id || String(ver.versionNo)}
          columns={[
            {
              id: 'version',
              header: 'Version',
              render: (ver) => (
                <Chip
                  label={`v${ver.versionNo}`}
                  size="small"
                  color={ver.versionNo === product.activeVersionNo ? 'primary' : 'default'}
                />
              ),
            },
            {
              id: 'effective',
              header: 'Effective From',
              render: (ver) => new Date(ver.effectiveFrom).toLocaleDateString(),
            },
            {
              id: 'amount',
              header: 'Amount Range (₹)',
              render: (ver) =>
                `₹${Number(ver.amountMin).toLocaleString('en-IN')} – ₹${Number(ver.amountMax).toLocaleString('en-IN')}`,
            },
            {
              id: 'tenure',
              header: 'Tenure Range',
              render: (ver) => `${ver.tenureMin} – ${ver.tenureMax} mos`,
            },
            { id: 'rate', header: 'Rate Terms', render: (ver) => ver.illustrativeRateText || <NotSet /> },
            { id: 'fee', header: 'Fee Terms', render: (ver) => ver.feeText || <NotSet /> },
            {
              id: 'doc',
              header: 'Document Profile',
              render: (ver) => ver.documentProfileId || 'Default Master',
            },
            {
              id: 'status',
              header: 'Status',
              render: (ver) => (
                <Chip
                  label={STANDING_LABEL[versionStanding(ver, new Date())]}
                  size="small"
                  variant="outlined"
                  color={STANDING_COLOR[versionStanding(ver, new Date())]}
                />
              ),
            },
          ]}
        />
      </Card>

      {/* Create Version Modal */}
      <Dialog open={addVersionOpen} onClose={() => setAddVersionOpen(false)} maxWidth="md" fullWidth>
        <form onSubmit={handleCreateVersion}>
          <DialogTitle>Create product version</DialogTitle>
          <DialogContent>
            {versionError && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {versionError}
              </Alert>
            )}
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2, mt: 1 }}>
              Product versions are append-only and cannot be altered once created. Applications currently
              referencing previous versions will remain pinned to their historical version.
            </Typography>

            <Grid container spacing={2}>
              <Grid item xs={12} sm={6}>
                <TextField
                  required
                  fullWidth
                  type="date"
                  label="Effective From Date"
                  InputLabelProps={{ shrink: true }}
                  value={verEffectiveFrom}
                  onChange={(e) => setVerEffectiveFrom(e.target.value)}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField
                  fullWidth
                  label="Document Master Profile ID"
                  placeholder="e.g. doc_profile_hl_standard"
                  value={verDocProfileId}
                  onChange={(e) => setVerDocProfileId(e.target.value)}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField
                  required
                  fullWidth
                  type="number"
                  label="Min Loan Amount (₹)"
                  value={verAmountMin}
                  onChange={(e) => setVerAmountMin(Math.max(0, Number(e.target.value)))}
                  inputProps={{ min: 0 }}
                  onKeyDown={(e) => {
                    if (e.key === '-' || e.key === 'e' || e.key === 'E') e.preventDefault();
                  }}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField
                  required
                  fullWidth
                  type="number"
                  label="Max Loan Amount (₹)"
                  value={verAmountMax}
                  onChange={(e) => setVerAmountMax(Math.max(0, Number(e.target.value)))}
                  inputProps={{ min: 0 }}
                  onKeyDown={(e) => {
                    if (e.key === '-' || e.key === 'e' || e.key === 'E') e.preventDefault();
                  }}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField
                  required
                  fullWidth
                  type="number"
                  label="Min Tenure (Months)"
                  value={verTenureMin}
                  onChange={(e) => setVerTenureMin(Math.max(1, Number(e.target.value)))}
                  inputProps={{ min: 1 }}
                  onKeyDown={(e) => {
                    if (e.key === '-' || e.key === 'e' || e.key === 'E') e.preventDefault();
                  }}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField
                  required
                  fullWidth
                  type="number"
                  label="Max Tenure (Months)"
                  value={verTenureMax}
                  onChange={(e) => setVerTenureMax(Math.max(1, Number(e.target.value)))}
                  inputProps={{ min: 1 }}
                  onKeyDown={(e) => {
                    if (e.key === '-' || e.key === 'e' || e.key === 'E') e.preventDefault();
                  }}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField
                  fullWidth
                  label="Illustrative Rate Text"
                  placeholder="e.g. 8.50% - 11.00% p.a. or 20"
                  helperText="Optional. Enter a number (e.g. 20 → 20% p.a.) or full text; leave empty if not given."
                  value={verRateText}
                  onChange={(e) => setVerRateText(e.target.value)}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField
                  fullWidth
                  label="Fee Text"
                  placeholder="e.g. 0.5% + GST or 2"
                  helperText="Optional. Enter a number (e.g. 2 → 2%) or full text; leave empty if not given."
                  value={verFeeText}
                  onChange={(e) => setVerFeeText(e.target.value)}
                />
              </Grid>
            </Grid>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setAddVersionOpen(false)}>Cancel</Button>
            <Button type="submit" variant="contained" disabled={savingVersion}>
              {savingVersion ? <CircularProgress size={24} /> : 'Publish New Version'}
            </Button>
          </DialogActions>
        </form>
      </Dialog>
    </Container>
  );
}
