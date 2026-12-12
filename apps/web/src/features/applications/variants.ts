// P4-04 product variants, the pure part (owner: Dipanshu). The form state for the variant (fresh, balance transfer, top-up) and an
// insurance line, the checks the forms show before sending, and the request bodies the API takes. The API re-checks everything:
// a loan account number is never asked for, and one typed into the lender name is refused there too.
import {
  INSURANCE_TYPES,
  freeTextNoS3,
  type BalanceTransfer,
  type InsuranceType,
  type ProductVariant,
} from '@dsa/contracts';

export const VARIANT_LABELS: Record<ProductVariant, string> = {
  FRESH: 'Fresh loan',
  BALANCE_TRANSFER: 'Balance transfer',
  TOP_UP: 'Top-up',
};

export const INSURANCE_LABELS: Record<InsuranceType, string> = {
  CREDIT_LIFE: 'Credit life',
  HEALTH: 'Health',
  PROPERTY: 'Property',
};
export { INSURANCE_TYPES };

export interface VariantForm {
  productVariant: ProductVariant;
  existingLenderName: string;
  outstandingPrincipal: string;
  currentEmi: string;
  monthsPaid: string;
  topUpOfApplicationId: string;
}

export const EMPTY_VARIANT: VariantForm = {
  productVariant: 'FRESH',
  existingLenderName: '',
  outstandingPrincipal: '',
  currentEmi: '',
  monthsPaid: '',
  topUpOfApplicationId: '',
};

/** The form for a file as it is now. */
export function variantFormOf(app: {
  productVariant?: ProductVariant;
  topUpOfApplicationId?: string | null;
  balanceTransfer?: BalanceTransfer | null;
}): VariantForm {
  const bt = app.balanceTransfer;
  return {
    productVariant: app.productVariant ?? 'FRESH',
    existingLenderName: bt?.existingLenderName ?? '',
    outstandingPrincipal: bt ? String(Number(bt.outstandingPrincipal.amount)) : '',
    currentEmi: bt ? String(Number(bt.currentEmi.amount)) : '',
    monthsPaid: bt ? String(bt.monthsPaid) : '',
    topUpOfApplicationId: app.topUpOfApplicationId ?? '',
  };
}

/** "300000", "3,00,000" or "300000.5" as "300000.00"; null when it is not a positive amount. */
export function rupees(raw: string): string | null {
  const v = raw.replace(/[,\s₹]/g, '');
  if (!/^\d{1,16}(\.\d{1,2})?$/.test(v) || Number(v) <= 0) return null;
  return Number(v).toFixed(2);
}

export interface VariantProblem {
  field: keyof VariantForm;
  message: string;
}

export function variantProblems(f: VariantForm): VariantProblem[] {
  const out: VariantProblem[] = [];
  if (f.productVariant === 'BALANCE_TRANSFER') {
    const name = f.existingLenderName.trim();
    if (name.length < 2)
      out.push({ field: 'existingLenderName', message: 'Enter the banking partner the loan is with now.' });
    else if (freeTextNoS3(name))
      out.push({
        field: 'existingLenderName',
        message: 'Only the banking partner name: no account or identity numbers.',
      });
    if (!rupees(f.outstandingPrincipal))
      out.push({ field: 'outstandingPrincipal', message: 'Enter the outstanding principal in rupees.' });
    if (!rupees(f.currentEmi)) out.push({ field: 'currentEmi', message: 'Enter the current EMI in rupees.' });
    if (!/^\d{1,3}$/.test(f.monthsPaid.trim()) || Number(f.monthsPaid) > 480)
      out.push({ field: 'monthsPaid', message: 'Enter the number of EMIs paid so far.' });
  }
  if (f.productVariant === 'TOP_UP' && !f.topUpOfApplicationId)
    out.push({ field: 'topUpOfApplicationId', message: 'Choose the disbursed loan this tops up.' });
  return out;
}

/** The variant part of POST /v1/applications or PATCH /v1/applications/{id}. */
export function variantBody(f: VariantForm): Record<string, unknown> {
  if (f.productVariant === 'BALANCE_TRANSFER') {
    return {
      productVariant: 'BALANCE_TRANSFER',
      balanceTransfer: {
        existingLenderName: f.existingLenderName.trim(),
        outstandingPrincipal: { amount: rupees(f.outstandingPrincipal), currency: 'INR' },
        currentEmi: { amount: rupees(f.currentEmi), currency: 'INR' },
        monthsPaid: Number(f.monthsPaid.trim()),
      },
      topUpOfApplicationId: null,
    };
  }
  if (f.productVariant === 'TOP_UP') {
    return { productVariant: 'TOP_UP', topUpOfApplicationId: f.topUpOfApplicationId, balanceTransfer: null };
  }
  return { productVariant: 'FRESH', balanceTransfer: null, topUpOfApplicationId: null };
}

export interface InsuranceForm {
  insuranceType: InsuranceType;
  premium: string;
  provider: string;
}
export const EMPTY_INSURANCE: InsuranceForm = { insuranceType: 'CREDIT_LIFE', premium: '', provider: '' };

export function insuranceProblem(f: InsuranceForm): string | null {
  if (!rupees(f.premium)) return 'Enter the premium in rupees.';
  const p = f.provider.trim();
  if (p.length < 2) return 'Enter the insurer.';
  if (freeTextNoS3(p)) return 'Only the insurer name: no policy, account or identity numbers.';
  return null;
}

export const insuranceBody = (f: InsuranceForm) => ({
  insuranceType: f.insuranceType,
  premium: { amount: rupees(f.premium)!, currency: 'INR' as const },
  provider: f.provider.trim(),
});

/** ₹3,00,000 (Indian grouping, whole rupees when there are no paise). */
export function inr(amount: string | number): string {
  const n = Number(amount);
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}
