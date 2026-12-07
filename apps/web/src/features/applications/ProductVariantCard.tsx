// P4-04 Product variant card on a loan file (owner: Dipanshu). Shows whether the file is a fresh loan, a balance transfer (with the
// loan being moved) or a top-up (with the loan it adds to). With application.update while the file is Draft or Documents pending,
// the variant can be changed: PATCH /v1/applications/{id} with the file's version (If-Match).
import { Alert, Box, Card, CardContent, Stack, Typography } from '@mui/material';
import type { BalanceTransfer, ProductVariant } from '@dsa/contracts';
import { useRef, useState } from 'react';
import { hasPermission, useMe } from '../../api/useMe';
import { AppButton } from '../../ui';
import { useCommand } from '../admin/api';
import { ErrorAlert } from '../admin/components';
import type { Application } from './ApplicationsPage';
import { VariantFields } from './VariantFields';
import {
  VARIANT_LABELS,
  inr,
  variantBody,
  variantFormOf,
  variantProblems,
  type VariantForm,
} from './variants';

/** Variant edits follow the loan fields: only while the file is Draft or Documents pending (API EDITABLE_STATUSES). */
export const canEditVariant = (status: string) => status === 'DRAFT' || status === 'DOCUMENTS_PENDING';

export function ProductVariantCard({ app }: { app: Application }) {
  const me = useMe();
  const canEdit = hasPermission(me.data, 'application.update') && canEditVariant(app.status);
  const cardRef = useRef<HTMLDivElement>(null);
  const [form, setForm] = useState<VariantForm | null>(null);
  const [tried, setTried] = useState(false);
  const save = useCommand<Record<string, unknown>, Application>(
    () => ({ path: `/v1/applications/${app.id}`, method: 'PATCH', version: app.version }),
    [[`/v1/applications/${app.id}`], ['/v1/applications']],
    'Loan type saved.',
  );
  const variant: ProductVariant = app.productVariant ?? 'FRESH';
  const bt: BalanceTransfer | null | undefined = app.balanceTransfer;
  const problems = form ? variantProblems(form) : [];

  return (
    <Card ref={cardRef} sx={{ mb: 3, scrollMarginBottom: '120px' }} data-testid="applications.variant-card">
      <CardContent>
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
          <Typography variant="h6">Loan type</Typography>
          {canEdit && !form && (
            <AppButton
              size="small"
              variant="secondary"
              dataTestId="applications.variant.edit"
              onClick={() => {
                setForm(variantFormOf(app));
                requestAnimationFrame(() =>
                  cardRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' }),
                );
              }}
            >
              Change
            </AppButton>
          )}
        </Stack>
        {form ? (
          <>
            <ErrorAlert error={save.error} />
            <VariantFields
              value={form}
              onChange={setForm}
              customerId={app.customerId}
              excludeApplicationId={app.id}
              problems={tried ? problems : []}
              disabled={save.isPending}
            />
            <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ mt: 2 }}>
              <AppButton
                variant="ghost"
                onClick={() => (setForm(null), setTried(false))}
                disabled={save.isPending}
              >
                Cancel
              </AppButton>
              <AppButton
                variant="primary"
                loading={save.isPending}
                dataTestId="applications.variant.save"
                onClick={() => {
                  setTried(true);
                  if (problems.length) return;
                  save.mutate(variantBody(form), { onSuccess: () => (setForm(null), setTried(false)) });
                }}
              >
                Save
              </AppButton>
            </Stack>
          </>
        ) : (
          <Box data-testid="applications.variant.summary">
            <Typography variant="body1" fontWeight={600}>
              {VARIANT_LABELS[variant]}
            </Typography>
            {variant === 'BALANCE_TRANSFER' && bt && (
              <Typography variant="body2" color="text.secondary">
                {`Moving ${inr(bt.outstandingPrincipal.amount)} from ${bt.existingLenderName} · EMI ${inr(bt.currentEmi.amount)} · ${bt.monthsPaid} EMIs paid`}
              </Typography>
            )}
            {variant === 'TOP_UP' && (
              <Typography variant="body2" color="text.secondary">
                {`Tops up ${app.topUpOfApplicationId}`}
              </Typography>
            )}
            {variant === 'BALANCE_TRANSFER' && !bt && (
              <Alert severity="warning" sx={{ mt: 1 }}>
                The loan being transferred is missing. Change the loan type to add it.
              </Alert>
            )}
          </Box>
        )}
      </CardContent>
    </Card>
  );
}
