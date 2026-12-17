import React, { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Container,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  Grid,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  Switch,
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
import { Link as RouterLink } from 'react-router-dom';
import { errorText } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { fetchLenders } from '../lenders/api';
import type { Lender } from '../lenders/types';
import { createProduct, fetchProductVersions, fetchProducts, updateProductStatus } from './api';
import { PRODUCT_CATEGORY_OPTIONS, categoryLabel } from './types';
import type { CreateProductInput, LoanProduct, ProductCategory, ProductStatus } from './types';
import { NotSet } from '../../ui/NotSet';
import { RowAction } from '../../shell/RowAction';

export function ProductCataloguePage() {
  const me = useMe();
  const canManage = hasPermission(me.data, 'product.manage') || hasPermission(me.data, 'config.manage');

  const [products, setProducts] = useState<LoanProduct[]>([]);
  const [lenders, setLenders] = useState<Lender[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [lenderFilter, setLenderFilter] = useState<string>('');

  // Create Product Dialog
  const [createDialogOpen, setCreateDialogOpen] = useState<boolean>(false);
  const [formLenderId, setFormLenderId] = useState<string>('');
  const [formName, setFormName] = useState<string>('');
  const [formCategory, setFormCategory] = useState<ProductCategory>('HL');
  const [formApplicantTypes] = useState<string[]>(['SALARIED', 'SELF_EMPLOYED']);
  const [formSecured, setFormSecured] = useState<boolean>(true);
  const [formAmountMin, setFormAmountMin] = useState<number>(500000);
  const [formAmountMax, setFormAmountMax] = useState<number>(50000000);
  const [formTenureMin, setFormTenureMin] = useState<number>(12);
  const [formTenureMax, setFormTenureMax] = useState<number>(240);
  // DEF-21 (re-test 2026-12-02): no made-up rate or fee is pre-filled, or it is saved as the lender's terms when nobody changes it.
  const [formRateText, setFormRateText] = useState<string>('');
  const [formFeeText, setFormFeeText] = useState<string>('');
  const [creating, setCreating] = useState<boolean>(false);
  const [createError, setCreateError] = useState<string | null>(null);
  // Deactivating needs a reason (API-PRD-005); the dialog asks for it.
  const [deactivating, setDeactivating] = useState<LoanProduct | null>(null);
  const [deactivateReason, setDeactivateReason] = useState<string>('');
  const [deactivateError, setDeactivateError] = useState<string | null>(null);

  const loadData = async () => {
    try {
      setLoading(true);
      setError(null);
      const [prodRes, lendRes] = await Promise.all([
        fetchProducts({
          category: categoryFilter || undefined,
          status: statusFilter || undefined,
          lenderId: lenderFilter || undefined,
          limit: 100,
        }),
        fetchLenders({ limit: 100 }),
      ]);
      const enrichedProducts = await Promise.all(
        prodRes.data.map(async (p) => {
          try {
            const vRes = await fetchProductVersions(p.id);
            const vers = vRes.data ?? [];
            const active = vers.find((v: any) => v.isCurrent) || vers[0];
            if (active) {
              return {
                ...p,
                activeVersion: {
                  ...active,
                  tenureMin: active.tenureMin ?? (active as any).tenureMinMonths ?? 12,
                  tenureMax: active.tenureMax ?? (active as any).tenureMaxMonths ?? 60,
                },
                activeVersionNo: active.versionNo,
              };
            }
          } catch {
            // fallback without version
          }
          return p;
        }),
      );
      setProducts(enrichedProducts);
      setLenders(lendRes.data);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [categoryFilter, statusFilter, lenderFilter]);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formLenderId) {
      setCreateError('Please select a banking partner.');
      return;
    }
    if (!formName.trim()) {
      setCreateError('Product name is required.');
      return;
    }
    if (formAmountMin > formAmountMax) {
      setCreateError('Minimum amount cannot exceed maximum amount.');
      return;
    }
    if (formTenureMin > formTenureMax) {
      setCreateError('Minimum tenure cannot exceed maximum tenure.');
      return;
    }

    try {
      setCreating(true);
      setCreateError(null);
      const input: CreateProductInput = {
        lenderId: formLenderId,
        name: formName.trim(),
        category: formCategory,
        applicantTypes: formApplicantTypes,
        secured: formSecured,
        amountMin: formAmountMin,
        amountMax: formAmountMax,
        tenureMin: formTenureMin,
        tenureMax: formTenureMax,
        illustrativeRateText: formRateText.trim() || undefined,
        feeText: formFeeText.trim() || undefined,
      };
      await createProduct(input);
      setSuccessMsg(`Loan product "${formName.trim()}" created with initial version 1.`);
      setCreateDialogOpen(false);
      setFormName('');
      await loadData();
    } catch (err) {
      setCreateError(errorText(err));
    } finally {
      setCreating(false);
    }
  };

  const changeStatus = async (product: LoanProduct, nextStatus: ProductStatus, reason?: string) => {
    await updateProductStatus(product.id, nextStatus, product.version, reason);
    setSuccessMsg(`Product "${product.name}" status updated to ${nextStatus}.`);
    await loadData();
  };

  const handleToggleStatus = async (product: LoanProduct) => {
    if (product.status === 'ACTIVE') {
      setDeactivating(product);
      setDeactivateReason('');
      setDeactivateError(null);
      return;
    }
    try {
      setError(null);
      await changeStatus(product, 'ACTIVE');
    } catch (err) {
      setError(errorText(err));
    }
  };

  const handleConfirmDeactivate = async () => {
    if (!deactivating) return;
    if (deactivateReason.trim().length < 2) {
      setDeactivateError('Give a reason to deactivate the product.');
      return;
    }
    try {
      await changeStatus(deactivating, 'INACTIVE', deactivateReason.trim());
      setDeactivating(null);
    } catch (err) {
      setDeactivateError(errorText(err));
    }
  };

  const selectedLenderObj = lenders.find((l) => l.id === formLenderId);

  const filteredProducts = products.filter((p) => {
    if (!search.trim()) return true;
    const term = search.toLowerCase();
    return p.name.toLowerCase().includes(term) || (p.lenderName && p.lenderName.toLowerCase().includes(term));
  });

  return (
    <Container maxWidth={false} disableGutters>
      <PageHeader
        title="Loan products"
        subtitle="Banking partner loan products, their limits and versions"
        actions={
          canManage && (
            <Button
              variant="contained"
              color="primary"
              onClick={() => {
                setCreateError(null);
                setCreateDialogOpen(true);
              }}
            >
              Add Loan Product
            </Button>
          )
        }
      />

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

      <Card sx={{ mb: 3 }}>
        <CardContent>
          <Grid container spacing={2} alignItems="center">
            <Grid item xs={12} sm={3}>
              <TextField
                fullWidth
                size="small"
                label="Search Products"
                placeholder="Product or banking partner name..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </Grid>
            <Grid item xs={6} sm={3}>
              <FormControl fullWidth size="small">
                <InputLabel id="product-catalogue-category">Category</InputLabel>
                <Select
                  labelId="product-catalogue-category"
                  value={categoryFilter}
                  label="Category"
                  onChange={(e) => setCategoryFilter(e.target.value)}
                >
                  <MenuItem value="">All Categories</MenuItem>
                  {PRODUCT_CATEGORY_OPTIONS.map((option) => (
                    <MenuItem key={option.value} value={option.value}>
                      {option.label}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={6} sm={3}>
              <FormControl fullWidth size="small">
                <InputLabel id="product-catalogue-banking-partner">Banking partner</InputLabel>
                <Select
                  labelId="product-catalogue-banking-partner"
                  value={lenderFilter}
                  label="Banking partner"
                  onChange={(e) => setLenderFilter(e.target.value)}
                >
                  <MenuItem value="">All Banking partners</MenuItem>
                  {lenders.map((l) => (
                    <MenuItem key={l.id} value={l.id}>
                      {l.name}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={6} sm={2}>
              <FormControl fullWidth size="small">
                <InputLabel id="product-catalogue-status">Status</InputLabel>
                <Select
                  labelId="product-catalogue-status"
                  value={statusFilter}
                  label="Status"
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <MenuItem value="">All Statuses</MenuItem>
                  <MenuItem value="ACTIVE">Active</MenuItem>
                  <MenuItem value="INACTIVE">Inactive</MenuItem>
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={6} sm={1}>
              <Button fullWidth variant="outlined" onClick={loadData} disabled={loading}>
                ↻
              </Button>
            </Grid>
          </Grid>
        </CardContent>
      </Card>

      <DataTable<(typeof filteredProducts)[number]>
        dataTestId="products.table"
        loading={loading}
        data={filteredProducts}
        keyExtractor={(p) => p.id}
        emptyMessage="No products found matching the search criteria."
        columns={[
          // Related facts share a column (partner under the name, security beside the category, tenure under the amount, version
          // under the status), so the table fits its card without a sideways scroll.
          {
            id: 'name',
            header: 'Product',
            render: (p) => (
              <Box>
                <Typography sx={{ fontWeight: 600 }}>{p.name}</Typography>
                <LenderName
                  id={p.lenderId}
                  fallback={p.lenderName || undefined}
                  typographyProps={{ variant: 'caption', color: 'text.secondary' }}
                />
              </Box>
            ),
          },
          {
            id: 'type',
            header: 'Type',
            render: (p) => (
              <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap">
                <Chip label={categoryLabel(p.category)} size="small" variant="outlined" />
                <Chip
                  label={p.secured ? 'Secured' : 'Unsecured'}
                  size="small"
                  color={p.secured ? 'primary' : 'default'}
                />
              </Stack>
            ),
          },
          {
            id: 'limits',
            header: 'Limits',
            render: (p) =>
              p.activeVersion ? (
                <Box>
                  <Typography variant="body2" sx={{ whiteSpace: 'nowrap' }}>
                    ₹{Number(p.activeVersion.amountMin).toLocaleString('en-IN')} – ₹
                    {Number(p.activeVersion.amountMax).toLocaleString('en-IN')}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
                    {p.activeVersion.tenureMin} – {p.activeVersion.tenureMax} months
                  </Typography>
                </Box>
              ) : (
                <NotSet />
              ),
          },
          {
            id: 'status',
            header: 'Status',
            render: (p) => (
              <Box>
                <Chip label={p.status} size="small" color={p.status === 'ACTIVE' ? 'success' : 'default'} />
                <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                  Version v{p.activeVersionNo ?? 1}
                </Typography>
              </Box>
            ),
          },
          {
            id: 'actions',
            header: 'Actions',
            align: 'right',
            render: (p) => (
              <Stack spacing={0.5} alignItems="flex-end">
                <Button
                  size="small"
                  component={RouterLink}
                  to={`/products/${p.id}`}
                  variant="outlined"
                  data-testid={`products.view.${p.id}`}
                >
                  View
                </Button>
                <RowAction allowed={canManage}>
                  <Button
                    size="small"
                    color={p.status === 'ACTIVE' ? 'warning' : 'success'}
                    onClick={() => handleToggleStatus(p)}
                  >
                    {p.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                  </Button>
                </RowAction>
              </Stack>
            ),
          },
        ]}
      />

      {/* Create Product Modal */}
      <Dialog open={createDialogOpen} onClose={() => setCreateDialogOpen(false)} maxWidth="md" fullWidth>
        <form onSubmit={handleCreateSubmit}>
          <DialogTitle>Add New Loan Product</DialogTitle>
          <DialogContent>
            {createError && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {createError}
              </Alert>
            )}

            {selectedLenderObj && selectedLenderObj.status === 'PAUSED' && (
              <Alert severity="warning" sx={{ mb: 2 }}>
                Notice: The selected banking partner is currently <strong>PAUSED</strong>. Product creation is
                blocked by gate rule <code>LENDER_PAUSED</code>.
              </Alert>
            )}

            <Grid container spacing={2} sx={{ mt: 0.5 }}>
              <Grid item xs={12} sm={6}>
                <FormControl fullWidth required>
                  <InputLabel id="product-catalogue-select-banking-partner">
                    Select Banking partner
                  </InputLabel>
                  <Select
                    labelId="product-catalogue-select-banking-partner"
                    value={formLenderId}
                    label="Select Banking partner"
                    onChange={(e) => setFormLenderId(e.target.value)}
                  >
                    {lenders.map((l) => (
                      <MenuItem key={l.id} value={l.id}>
                        {l.name} ({l.status})
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField
                  required
                  fullWidth
                  label="Product Name"
                  placeholder="e.g. Premium Home Loan, Standard LAP"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <FormControl fullWidth>
                  <InputLabel id="product-catalogue-product-category">Product Category</InputLabel>
                  <Select
                    labelId="product-catalogue-product-category"
                    value={formCategory}
                    label="Product Category"
                    onChange={(e) => setFormCategory(e.target.value as ProductCategory)}
                  >
                    {PRODUCT_CATEGORY_OPTIONS.map((option) => (
                      <MenuItem key={option.value} value={option.value}>
                        {option.label}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={12} sm={6}>
                <FormControlLabel
                  control={
                    <Switch checked={formSecured} onChange={(e) => setFormSecured(e.target.checked)} />
                  }
                  label="Secured Facility"
                  sx={{ mt: 1 }}
                />
              </Grid>

              <Grid item xs={12} sm={6}>
                <TextField
                  required
                  fullWidth
                  type="number"
                  label="Min Loan Amount (₹)"
                  value={formAmountMin}
                  onChange={(e) => setFormAmountMin(Math.max(0, Number(e.target.value)))}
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
                  value={formAmountMax}
                  onChange={(e) => setFormAmountMax(Math.max(0, Number(e.target.value)))}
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
                  value={formTenureMin}
                  onChange={(e) => setFormTenureMin(Math.max(1, Number(e.target.value)))}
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
                  value={formTenureMax}
                  onChange={(e) => setFormTenureMax(Math.max(1, Number(e.target.value)))}
                  inputProps={{ min: 1 }}
                  onKeyDown={(e) => {
                    if (e.key === '-' || e.key === 'e' || e.key === 'E') e.preventDefault();
                  }}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField
                  fullWidth
                  label="Illustrative Interest Rate"
                  placeholder="e.g. 8.50% - 11.00% p.a. or 20"
                  helperText="Optional. Enter a number (e.g. 20 → 20% p.a.) or full text; leave empty if not given."
                  value={formRateText}
                  onChange={(e) => setFormRateText(e.target.value)}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField
                  fullWidth
                  label="Processing Fee Text"
                  placeholder="e.g. 0.5% + GST or 2"
                  helperText="Optional. Enter a number (e.g. 2 → 2%) or full text; leave empty if not given."
                  value={formFeeText}
                  onChange={(e) => setFormFeeText(e.target.value)}
                />
              </Grid>
            </Grid>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setCreateDialogOpen(false)}>Cancel</Button>
            <Button type="submit" variant="contained" disabled={creating}>
              {creating ? <CircularProgress size={24} /> : 'Create Product'}
            </Button>
          </DialogActions>
        </form>
      </Dialog>

      <Dialog open={!!deactivating} onClose={() => setDeactivating(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Deactivate {deactivating?.name}</DialogTitle>
        <DialogContent>
          {deactivateError && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {deactivateError}
            </Alert>
          )}
          <TextField
            autoFocus
            fullWidth
            required
            multiline
            minRows={2}
            label="Reason"
            value={deactivateReason}
            onChange={(e) => setDeactivateReason(e.target.value)}
            inputProps={{ maxLength: 200, 'data-testid': 'products.deactivate.reason' }}
            sx={{ mt: 1 }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeactivating(null)}>Cancel</Button>
          <Button
            variant="contained"
            color="warning"
            onClick={handleConfirmDeactivate}
            data-testid="products.deactivate.confirm"
          >
            Deactivate
          </Button>
        </DialogActions>
      </Dialog>
    </Container>
  );
}
