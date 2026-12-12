// P4-04 variant fields (owner: Dipanshu): fresh loan, balance transfer (the loan being moved) or top-up (picked from the customer's
// disbursed loans). Controlled; used by the New application dialog and the Product variant card. There is deliberately no loan
// account number field: account numbers are not stored (S3 rule).
import { MenuItem, Stack, TextField, Typography } from '@mui/material';
import { PRODUCT_VARIANTS, type TopUpCandidate } from '@dsa/contracts';
import { useLookup } from '../admin/api';
import { useTypingGuard } from '../lenders/typing-guard';
import { VARIANT_LABELS, inr, type VariantForm, type VariantProblem } from './variants';

export function VariantFields({
  value,
  onChange,
  customerId,
  excludeApplicationId,
  problems = [],
  disabled = false,
}: {
  value: VariantForm;
  onChange: (v: VariantForm) => void;
  /** The customer whose disbursed loans a top-up can point at; null until one is chosen. */
  customerId: string | null;
  /** The file being edited, so it is not offered as its own parent. */
  excludeApplicationId?: string;
  problems?: VariantProblem[];
  disabled?: boolean;
}) {
  const set = (patch: Partial<VariantForm>) => onChange({ ...value, ...patch });
  const tg = useTypingGuard();
  const err = (field: keyof VariantForm) => problems.find((p) => p.field === field)?.message;
  const wantsTopUp = value.productVariant === 'TOP_UP' && !!customerId;
  const candidates = useLookup<TopUpCandidate>(
    wantsTopUp ? `/v1/customers/${customerId}/top-up-candidates` : '',
    {},
    wantsTopUp,
  );
  const parents = (candidates.data ?? []).filter((c) => c.id !== excludeApplicationId);

  return (
    <Stack spacing={2} data-testid="applications.variant">
      <TextField
        select
        size="small"
        label="Loan type"
        value={value.productVariant}
        disabled={disabled}
        onChange={(e) => set({ productVariant: e.target.value as VariantForm['productVariant'] })}
        SelectProps={{ SelectDisplayProps: { 'data-testid': 'applications.variant.type' } as never }}
      >
        {PRODUCT_VARIANTS.map((v) => (
          <MenuItem key={v} value={v}>
            {VARIANT_LABELS[v]}
          </MenuItem>
        ))}
      </TextField>

      {value.productVariant === 'BALANCE_TRANSFER' && (
        <>
          <Typography variant="body2" color="text.secondary">
            The loan being moved here. Its EMI stops counting as an obligation when banking partners are matched.
          </Typography>
          <TextField
            size="small"
            label="Current banking partner"
            required
            value={value.existingLenderName}
            disabled={disabled}
            onChange={(e) => set({ existingLenderName: e.target.value })}
            error={!!err('existingLenderName')}
            helperText={err('existingLenderName') ?? 'Banking partner name only. No loan account number.'}
            inputProps={{ 'data-testid': 'applications.variant.lender' }}
          />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField
              size="small"
              label="Outstanding principal (₹)"
              required
              value={value.outstandingPrincipal}
              disabled={disabled}
              onChange={tg.guard('outstandingPrincipal', 'rupees', (v) => set({ outstandingPrincipal: v }))}
              {...tg.props('outstandingPrincipal', undefined, err('outstandingPrincipal'))}
              inputProps={{ inputMode: 'decimal', 'data-testid': 'applications.variant.outstanding' }}
              fullWidth
            />
            <TextField
              size="small"
              label="Current EMI (₹)"
              required
              value={value.currentEmi}
              disabled={disabled}
              onChange={tg.guard('currentEmi', 'rupees', (v) => set({ currentEmi: v }))}
              {...tg.props('currentEmi', undefined, err('currentEmi'))}
              inputProps={{ inputMode: 'decimal', 'data-testid': 'applications.variant.emi' }}
              fullWidth
            />
            <TextField
              size="small"
              label="EMIs paid"
              required
              value={value.monthsPaid}
              disabled={disabled}
              onChange={tg.guard('monthsPaid', 'integer', (v) => set({ monthsPaid: v }), { max: 480 })}
              {...tg.props('monthsPaid', undefined, err('monthsPaid'))}
              inputProps={{ inputMode: 'numeric', 'data-testid': 'applications.variant.monthsPaid' }}
              fullWidth
            />
          </Stack>
        </>
      )}

      {value.productVariant === 'TOP_UP' && (
        <TextField
          select
          size="small"
          label="Tops up"
          required
          value={parents.some((p) => p.id === value.topUpOfApplicationId) ? value.topUpOfApplicationId : ''}
          disabled={disabled || !customerId}
          onChange={(e) => set({ topUpOfApplicationId: e.target.value })}
          error={!!err('topUpOfApplicationId')}
          helperText={
            !customerId
              ? 'Choose the customer first.'
              : err('topUpOfApplicationId')
                ? candidates.isSuccess && parents.length === 0
                  ? 'This customer has no disbursed loan to top up. Choose Fresh loan or Balance transfer.'
                  : err('topUpOfApplicationId')
                : candidates.isSuccess && parents.length === 0
                  ? 'This customer has no disbursed loan to top up.'
                  : undefined
          }
          SelectProps={{ SelectDisplayProps: { 'data-testid': 'applications.variant.parent' } as never }}
        >
          {parents.map((p) => (
            <MenuItem key={p.id} value={p.id} data-testid={`applications.variant.parent.${p.id}`}>
              {`${p.productCategory} · ${inr(p.requestedAmount.amount)} · ${p.status === 'DISBURSED' ? 'Disbursed' : 'Partly disbursed'} · ${p.id}`}
            </MenuItem>
          ))}
        </TextField>
      )}
    </Stack>
  );
}
