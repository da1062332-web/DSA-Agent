// The lender, empanelment and product version of a new lender attempt (owner: Dev 4; DSA Notion MODULE 18, API-LCS-001;
// QA plan Module 08 step 3 "verify the configured lender"). Each list comes from the catalogue (MOD-LND, MOD-PRD) and narrows the
// next: only active lenders, that lender's active empanelments, and the versions in force of its products in the application's
// category. Nothing is typed by hand.
import { MenuItem, Stack, TextField } from '@mui/material';
import { useEffect, useMemo, useState } from 'react';
import { errorText } from '../../api/client';
import { useLookup } from '../admin/api';
import { agreementBlockReason } from '../lenders/agreement-expiry'; // F-03 (Dipanshu; guest work, Devyani to review)
import type { Product, ProductVersion } from '../admin/ProductsPage';

interface LenderRow {
  id: string;
  name: string;
  status: string;
}
interface EmpanelmentRow {
  id: string;
  dsaCode: string;
  status: string;
  permittedCategories: string[];
  validFrom?: string;
  validTo?: string | null;
}

export interface LenderAttemptValue {
  lenderId: string;
  empanelmentId: string;
  productVersionId: string;
}

export function LenderAttemptFields({
  value,
  onChange,
  productCategory,
}: {
  value: LenderAttemptValue;
  onChange: (v: LenderAttemptValue) => void;
  /** The application's category: products and empanelments are narrowed to it when known. */
  productCategory?: string;
}) {
  const [productId, setProductId] = useState('');
  const lenders = useLookup<LenderRow>('/v1/lenders', { status: 'ACTIVE' });
  const empanelments = useLookup<EmpanelmentRow>(
    `/v1/lenders/${value.lenderId}/empanelments`,
    {},
    !!value.lenderId,
  );
  const products = useLookup<Product>(
    '/v1/products',
    { lenderId: value.lenderId, status: 'ACTIVE', ...(productCategory ? { category: productCategory } : {}) },
    !!value.lenderId,
  );
  const versions = useLookup<ProductVersion>(`/v1/products/${productId}/versions`, {}, !!productId);
  const forCategory = useMemo(
    () =>
      (empanelments.data ?? []).filter(
        (e) =>
          e.status === 'ACTIVE' &&
          (!productCategory ||
            e.permittedCategories.length === 0 ||
            e.permittedCategories.includes(productCategory)),
      ),
    [empanelments.data, productCategory],
  );
  // F-03: an agreement whose dates do not cover today cannot take a case even while it still says ACTIVE (the API refuses it with
  // EMPANELMENT_INACTIVE). It stays in the list, disabled, with the reason, so the person knows to ask for the renewal.
  const usableEmpanelments = useMemo(
    () => forCategory.filter((e) => agreementBlockReason(e) === null),
    [forCategory],
  );
  const blockedEmpanelments = useMemo(
    () =>
      forCategory
        .map((e) => ({ e, reason: agreementBlockReason(e) }))
        .filter((x): x is { e: EmpanelmentRow; reason: string } => x.reason !== null),
    [forCategory],
  );
  const productsList = useMemo(() => products.data ?? [], [products.data]);
  const inForce = useMemo(() => (versions.data ?? []).filter((v) => v.isCurrent), [versions.data]);

  // Auto-select single valid options so picking a banking partner does not require extra clicks when there is only one choice.
  useEffect(() => {
    if (!value.lenderId) return;
    const nextProductId = !productId && productsList.length === 1 ? productsList[0]!.id : productId;
    if (nextProductId !== productId) {
      setProductId(nextProductId);
    }

    const nextEmpanelmentId =
      !value.empanelmentId && usableEmpanelments.length === 1
        ? usableEmpanelments[0]!.id
        : value.empanelmentId;
    const nextVersionId =
      !value.productVersionId && nextProductId && inForce.length === 1
        ? inForce[0]!.id
        : value.productVersionId;

    if (nextEmpanelmentId !== value.empanelmentId || nextVersionId !== value.productVersionId) {
      onChange({
        lenderId: value.lenderId,
        empanelmentId: nextEmpanelmentId,
        productVersionId: nextVersionId,
      });
    }
  }, [
    value.lenderId,
    value.empanelmentId,
    value.productVersionId,
    productId,
    usableEmpanelments,
    productsList,
    inForce,
    onChange,
  ]);

  return (
    <Stack spacing={2}>
      <TextField
        select
        fullWidth
        required
        label="Banking partner"
        value={value.lenderId}
        onChange={(e) => {
          setProductId('');
          onChange({ lenderId: e.target.value, empanelmentId: '', productVersionId: '' });
        }}
        disabled={lenders.isPending}
        error={lenders.isError}
        helperText={lenders.isError ? errorText(lenders.error) : undefined}
        inputProps={{ 'data-testid': 'lender-case.create.lender' }}
      >
        {(lenders.data ?? []).map((l) => (
          <MenuItem key={l.id} value={l.id}>
            {l.name}
          </MenuItem>
        ))}
      </TextField>
      <TextField
        select
        fullWidth
        required
        label="Your DSA code with this banking partner"
        value={usableEmpanelments.some((e) => e.id === value.empanelmentId) ? value.empanelmentId : ''}
        onChange={(e) => onChange({ ...value, empanelmentId: e.target.value })}
        disabled={!value.lenderId || empanelments.isPending}
        helperText={
          value.lenderId && !empanelments.isPending && usableEmpanelments.length === 0
            ? blockedEmpanelments.length > 0
              ? `Cases cannot be sent to this banking partner now. ${blockedEmpanelments[0]!.reason}.`
              : 'No DSA code for this banking partner and loan type yet. Add it under Banking partners: open the banking partner, then Add DSA code.'
            : 'The code this banking partner gave your firm. It lets you send them loan files.'
        }
        error={
          !!value.lenderId &&
          !empanelments.isPending &&
          usableEmpanelments.length === 0 &&
          blockedEmpanelments.length > 0
        }
        inputProps={{ 'data-testid': 'lender-case.create.empanelment' }}
      >
        {usableEmpanelments.map((e) => (
          <MenuItem key={e.id} value={e.id}>
            DSA code {e.dsaCode}
          </MenuItem>
        ))}
        {blockedEmpanelments.map(({ e, reason }) => (
          <MenuItem
            key={e.id}
            value={e.id}
            disabled
            data-testid={`lender-case.create.empanelment.blocked.${e.id}`}
          >
            DSA code {e.dsaCode} ({reason})
          </MenuItem>
        ))}
      </TextField>
      <TextField
        select
        fullWidth
        required
        label="Product"
        value={(products.data ?? []).some((p) => p.id === productId) ? productId : ''}
        onChange={(e) => {
          setProductId(e.target.value);
          onChange({ ...value, productVersionId: '' });
        }}
        disabled={!value.lenderId || products.isPending}
        helperText={
          value.lenderId && !products.isPending && (products.data ?? []).length === 0
            ? 'This banking partner has no active product in this category.'
            : undefined
        }
        inputProps={{ 'data-testid': 'lender-case.create.product' }}
      >
        {(products.data ?? []).map((p) => (
          <MenuItem key={p.id} value={p.id}>
            {p.name}
          </MenuItem>
        ))}
      </TextField>
      <TextField
        select
        fullWidth
        required
        label="Product version"
        value={inForce.some((v) => v.id === value.productVersionId) ? value.productVersionId : ''}
        onChange={(e) => onChange({ ...value, productVersionId: e.target.value })}
        disabled={!productId || versions.isPending}
        helperText={
          productId && !versions.isPending && inForce.length === 0
            ? 'No version is in force today.'
            : undefined
        }
        inputProps={{ 'data-testid': 'lender-case.create.version' }}
      >
        {inForce.map((v) => (
          <MenuItem key={v.id} value={v.id}>
            Version {v.versionNo} · {v.currency} {v.amountMin}–{v.amountMax} · {v.tenureMinMonths}–
            {v.tenureMaxMonths} months
          </MenuItem>
        ))}
      </TextField>
    </Stack>
  );
}
