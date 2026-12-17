// Download a complete, printable summary of a completed loan application (DISBURSED / CLOSED).
import type {
  CollateralView,
  CustomerAddressView,
  CustomerBankAccountView,
  CustomerIdentityView,
  CustomerProfileView,
  InsuranceLine,
} from '@dsa/contracts';
import { useState } from 'react';
import { Alert, Button, Stack } from '@mui/material';
import { apiFetch, errorText } from '../../../api/client';
import type { ProductVersion } from '../../admin/ProductsPage';
import type { ConsentResource, CustomerResource } from '../../customers/types';
import type { ChecklistItem } from '../../documents/model';
import { readable as readableDoc, STATUS_LABELS as DOC_STATUS_LABELS } from '../../documents/model';
import type { LenderCaseResource } from '../../lender-cases/types';
import type { Application } from '../ApplicationsPage';
import { OCCUPANCY_LABELS, PROPERTY_TYPE_LABELS } from '../collateral';
import type { ApplicantInputs } from '../eligibility';
import {
  APPLICANT_TYPE_LABELS,
  PRODUCT_LABELS,
  applicationNumber,
  fileDate,
  fileDateTime,
  formatInr,
  humanize,
} from '../loan-file';
import { STATUS_LABELS } from '../rules';
import {
  constitutionLabel,
  employmentLabel,
  incomeText,
  mapAddress,
  mapBalanceTransfer,
  mapBank,
  mapConsent,
  mapIdentity,
  mapInsurance,
  sortAddresses,
  variantLabel,
  type AddressLine,
  type BalanceTransferLines,
  type BankDetails,
  type ConsentLine,
  type InsuranceLineText,
} from './form-data';
import type { StatusHistoryEntry } from './StatusTimeline';

interface PartyRow {
  id: string;
  customerId: string;
  role: 'PRIMARY' | 'CO_APPLICANT' | 'GUARANTOR';
  partyType: 'INDIVIDUAL' | 'ENTITY';
  relationshipToPrimary: string | null;
  removedAt: string | null;
}

export interface ApplicationSummarySnapshot {
  app: Application;
  productLabel: string;
  branchName: string;
  parties: {
    name: string;
    role: string;
    partyType: string;
    relationship: string;
    employment: string;
    workplace: string;
    vintage: string;
    monthlyIncome: string;
    monthlyObligations: string;
    /** The rest of the person's form: identity (masked), contact (masked), addresses, business details, bank account, consents. */
    constitution: string;
    pan: string;
    birthYear: string;
    mobile: string;
    email: string;
    gstin: string;
    udyam: string;
    addresses: AddressLine[];
    bank: BankDetails | null;
    consents: ConsentLine[];
    /** The application party's id, so the identity details of the bank form (form-identity.ts) can be laid over the right person. */
    partyId?: string;
    /** True once pan, dateOfBirth, mobile and email hold the clear values read for the bank form (lender-cases/form-identity.ts). */
    identityShown?: boolean;
    /** The date of birth as written on the form ('14 Mar 1988'); only set with identityShown. */
    dateOfBirth?: string;
    /** Why this person's details stayed masked on the form, when they did; printed under their personal details. */
    identityNote?: string;
  }[];
  /** How the loan was asked for: a new loan, a balance transfer or a top-up. '' when the file does not say. */
  variant: string;
  /** The relationship manager who sourced the file; '' when their name could not be read. */
  salesOwner: string;
  /** Income as the applicant stated it, and as the documents verified it; '' when none was recorded. */
  declaredIncome: string;
  verifiedIncome: string;
  balanceTransfer: BalanceTransferLines | null;
  /** The application number of the loan a top-up adds to; '' otherwise. */
  topUpOf: string;
  insurance: InsuranceLineText[];
  collateral: {
    type: string;
    address: string;
    ownership: string;
    value: string;
    occupancy: string;
    appraised: string;
  }[];
  checklist: {
    document: string;
    mandatory: boolean;
    status: string;
  }[];
  lenderCases: {
    attemptNo: number;
    lenderName: string;
    status: string;
    channel: string;
    reference: string;
    submittedAt: string;
  }[];
  history: {
    transition: string;
    when: string;
    reason: string;
  }[];
  generatedAt: string;
}

const esc = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const ROLE_LABELS: Record<PartyRow['role'], string> = {
  PRIMARY: 'Primary applicant',
  CO_APPLICANT: 'Co-applicant',
  GUARANTOR: 'Guarantor',
};

/** Builds a clean, self-contained, print-ready HTML document for a loan application. */
export function buildApplicationHtml(s: ApplicationSummarySnapshot): string {
  const num = applicationNumber(s.app.id);
  const status = STATUS_LABELS[s.app.status] ?? s.app.status;
  const loanType = PRODUCT_LABELS[s.app.productCategory] ?? s.app.productCategory;
  const applicantType = APPLICANT_TYPE_LABELS[s.app.applicantType] ?? humanize(s.app.applicantType);

  const partyRows = s.parties
    .map(
      (p) => `<tr>
        <td><strong>${esc(p.name)}</strong><br><small>${esc(p.partyType)}${p.relationship ? ` · ${esc(p.relationship)}` : ''}</small></td>
        <td>${esc(p.role)}</td>
        <td>${esc(p.employment)}</td>
        <td>${esc(p.workplace)}</td>
        <td>${esc(p.vintage)}</td>
        <td class="num">${esc(p.monthlyIncome)}</td>
        <td class="num">${esc(p.monthlyObligations)}</td>
      </tr>`,
    )
    .join('');

  const collateralRows = s.collateral.length
    ? s.collateral
        .map(
          (c) => `<tr>
            <td>${esc(c.type)}</td>
            <td>${esc(c.address)}</td>
            <td>${esc(c.ownership)}</td>
            <td class="num">${esc(c.value)}</td>
          </tr>`,
        )
        .join('')
    : `<tr><td colspan="4" class="muted">No property pledged.</td></tr>`;

  const checklistRows = s.checklist.length
    ? s.checklist
        .map(
          (d) => `<tr>
            <td>${esc(d.document)}</td>
            <td>${d.mandatory ? 'Mandatory' : 'Optional'}</td>
            <td>${esc(d.status)}</td>
          </tr>`,
        )
        .join('')
    : `<tr><td colspan="3" class="muted">No checklist items recorded.</td></tr>`;

  const lenderRows = s.lenderCases.length
    ? s.lenderCases
        .map(
          (c) => `<tr>
            <td>#${c.attemptNo}</td>
            <td>${esc(c.lenderName)}</td>
            <td>${esc(c.status)}</td>
            <td>${esc(c.channel)}</td>
            <td>${esc(c.reference)}</td>
            <td>${esc(c.submittedAt)}</td>
          </tr>`,
        )
        .join('')
    : `<tr><td colspan="6" class="muted">No banking partner attempts recorded.</td></tr>`;

  const historyRows = s.history.length
    ? s.history
        .map(
          (h) => `<tr>
            <td>${esc(h.transition)}</td>
            <td>${esc(h.when)}</td>
            <td>${esc(h.reason)}</td>
          </tr>`,
        )
        .join('')
    : `<tr><td colspan="3" class="muted">No status history recorded.</td></tr>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${esc(num)} — ${esc(loanType)} Application</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 32px auto; max-width: 960px; padding: 0 20px; line-height: 1.5; }
    header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 16px; margin-bottom: 24px; }
    h1 { font-size: 22px; margin: 0 0 4px; }
    .meta { font-size: 13px; color: #475569; }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; background: #dcfce7; color: #166534; }
    .grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px 20px; margin-bottom: 24px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; }
    .kv label { display: block; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #64748b; font-weight: 600; }
    .kv span { font-size: 14px; font-weight: 600; }
    h2 { font-size: 15px; text-transform: uppercase; letter-spacing: 0.04em; color: #334155; margin: 24px 0 8px; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 16px; font-size: 13px; }
    th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    th { background: #f8fafc; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: #64748b; }
    .num { text-align: right; white-space: nowrap; }
    .muted { color: #64748b; font-style: italic; }
    footer { margin-top: 32px; padding-top: 12px; border-top: 1px solid #e2e8f0; font-size: 12px; color: #64748b; }
    @media print { body { margin: 0; padding: 12px; } }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>${esc(loanType)} Application · ${esc(num)}</h1>
      <div class="meta">Branch: ${esc(s.branchName)} · Opened ${esc(fileDate(s.app.createdAt))} · Updated ${esc(fileDate(s.app.updatedAt))}</div>
    </div>
    <span class="badge">${esc(status)}</span>
  </header>

  <div class="grid">
    <div class="kv"><label>Requested Amount</label><span>${esc(formatInr(s.app.requestedAmount) || s.app.requestedAmount)}</span></div>
    <div class="kv"><label>Tenure</label><span>${s.app.tenureMonths ? `${s.app.tenureMonths} months` : 'Not set'}</span></div>
    <div class="kv"><label>Purpose</label><span>${esc(s.app.purposeCode ? humanize(s.app.purposeCode) : 'Not set')}</span></div>
    <div class="kv"><label>Applicant Type</label><span>${esc(applicantType)}</span></div>
    <div class="kv"><label>Product</label><span>${esc(s.productLabel)}</span></div>
    <div class="kv"><label>Category</label><span>${esc(s.app.productCategory)}</span></div>
  </div>

  <h2>Applicants &amp; Guarantors</h2>
  <table>
    <thead><tr><th>Applicant</th><th>Role</th><th>Employment</th><th>Employer / Business</th><th>Vintage</th><th class="num">Monthly Income</th><th class="num">Monthly EMIs</th></tr></thead>
    <tbody>${partyRows || '<tr><td colspan="7" class="muted">No parties recorded.</td></tr>'}</tbody>
  </table>

  <h2>Property Collateral</h2>
  <table>
    <thead><tr><th>Property Type</th><th>Address</th><th>Ownership</th><th class="num">Market Value</th></tr></thead>
    <tbody>${collateralRows}</tbody>
  </table>

  <h2>Documents Checklist</h2>
  <table>
    <thead><tr><th>Document</th><th>Requirement</th><th>Status</th></tr></thead>
    <tbody>${checklistRows}</tbody>
  </table>

  <h2>Banking Partner Attempts</h2>
  <table>
    <thead><tr><th>Attempt</th><th>Banking Partner</th><th>Status</th><th>Channel</th><th>Reference</th><th>Submitted</th></tr></thead>
    <tbody>${lenderRows}</tbody>
  </table>

  <h2>Status History</h2>
  <table>
    <thead><tr><th>Transition</th><th>Date &amp; Time</th><th>Reason</th></tr></thead>
    <tbody>${historyRows}</tbody>
  </table>

  <footer>Generated on ${esc(s.generatedAt)}</footer>
</body>
</html>`;
}

async function listOf<T>(path: string): Promise<T[]> {
  const res = await apiFetch<{ data?: T[] } | T[]>(path);
  return Array.isArray(res) ? res : (res?.data ?? []);
}

export async function gatherSnapshot(app: Application): Promise<ApplicationSummarySnapshot> {
  const [
    partiesRes,
    collateralRes,
    checklistRes,
    casesRes,
    historyRes,
    branchesRes,
    lendersRes,
    inputsRes,
    insuranceRes,
    ownerRes,
  ] = await Promise.allSettled([
    listOf<PartyRow>(`/v1/applications/${app.id}/parties`),
    listOf<CollateralView>(`/v1/applications/${app.id}/collateral`),
    listOf<ChecklistItem>(`/v1/applications/${app.id}/checklist`),
    listOf<LenderCaseResource>(`/v1/applications/${app.id}/lender-cases`),
    listOf<StatusHistoryEntry>(`/v1/applications/${app.id}/status-history`),
    listOf<{ id: string; name: string }>('/v1/branches?limit=100'),
    listOf<{ id: string; name: string }>('/v1/lenders?limit=100'),
    apiFetch<ApplicantInputs>(`/v1/applications/${app.id}/eligibility-inputs`),
    listOf<InsuranceLine>(`/v1/applications/${app.id}/insurance-lines`),
    apiFetch<{ displayName?: string }>(`/v1/users/${encodeURIComponent(app.salesOwnerId)}`),
  ]);

  const partiesRaw = (partiesRes.status === 'fulfilled' ? partiesRes.value : []).filter(
    (p) => p.removedAt === null,
  );
  const branches = branchesRes.status === 'fulfilled' ? branchesRes.value : [];
  const lenders = lendersRes.status === 'fulfilled' ? lendersRes.value : [];
  const branchName = branches.find((b) => b.id === app.branchId)?.name ?? app.branchId;
  const lenderMap = new Map(lenders.map((l) => [l.id, l.name]));

  let productLabel = 'Not chosen';
  if (app.productVersionId) {
    try {
      const pv = await apiFetch<ProductVersion>(`/v1/product-versions/${app.productVersionId}`);
      const prod = await apiFetch<{ name: string }>(`/v1/products/${pv.productId}`);
      productLabel = `${prod.name} · v${pv.versionNo}`;
    } catch {
      productLabel = 'Chosen';
    }
  }

  const partyDetails = await Promise.all(
    partiesRaw.map(async (p) => {
      const [custRes, profRes, idRes, addrRes, bankRes, consentRes] = await Promise.allSettled([
        apiFetch<CustomerResource>(`/v1/customers/${p.customerId}`),
        apiFetch<CustomerProfileView>(`/v1/customers/${p.customerId}/profile`),
        apiFetch<CustomerIdentityView>(`/v1/customers/${p.customerId}/identity`),
        listOf<CustomerAddressView>(`/v1/customers/${p.customerId}/addresses`),
        apiFetch<CustomerBankAccountView>(`/v1/customers/${p.customerId}/bank-account`),
        listOf<ConsentResource>(`/v1/customers/${p.customerId}/consents`),
      ]);
      const cust = custRes.status === 'fulfilled' ? custRes.value : null;
      const name = cust?.fullName ?? p.customerId;
      const prof = profRes.status === 'fulfilled' ? profRes.value : null;
      const identity = mapIdentity(idRes.status === 'fulfilled' ? (idRes.value ?? null) : null);
      return {
        partyId: p.id,
        name,
        role: ROLE_LABELS[p.role],
        partyType: p.partyType === 'ENTITY' ? 'Company or firm' : 'Individual',
        relationship: p.relationshipToPrimary ? humanize(p.relationshipToPrimary) : '',
        employment: employmentLabel(prof?.employmentType),
        workplace: prof?.employerName ?? prof?.businessName ?? 'Not recorded',
        vintage:
          prof?.vintageMonths != null
            ? `${Math.floor(prof.vintageMonths / 12)} y ${prof.vintageMonths % 12} m`
            : 'Not recorded',
        monthlyIncome: prof?.monthlyIncome ? formatInr(prof.monthlyIncome.amount) : '—',
        monthlyObligations: prof?.monthlyObligations ? formatInr(prof.monthlyObligations.amount) : '—',
        constitution: prof?.constitution ? constitutionLabel(prof.constitution) : '',
        pan: identity.pan,
        birthYear: identity.birthYear,
        mobile: cust?.primaryMobileMasked ?? 'Not recorded',
        email: cust?.primaryEmailMasked ?? 'Not recorded',
        gstin: prof?.gstin ?? '',
        udyam: prof?.udyamNumber ?? '',
        addresses: sortAddresses(addrRes.status === 'fulfilled' ? addrRes.value : []).map(mapAddress),
        bank: mapBank(bankRes.status === 'fulfilled' ? (bankRes.value ?? null) : null),
        consents: (consentRes.status === 'fulfilled' ? consentRes.value : []).map((c) =>
          mapConsent(c, lenderMap),
        ),
      };
    }),
  );

  const collateral = (collateralRes.status === 'fulfilled' ? collateralRes.value : []).map((c) => ({
    type: PROPERTY_TYPE_LABELS[c.propertyType] ?? c.propertyType,
    address: `${c.addressLine1}, ${c.city}, ${c.state} ${c.pincode}`,
    ownership: humanize(c.ownershipType),
    value: formatInr(c.estimatedMarketValue.amount),
    occupancy: c.occupancyType ? (OCCUPANCY_LABELS[c.occupancyType] ?? humanize(c.occupancyType)) : '',
    appraised: c.appraisalDate ? fileDate(c.appraisalDate) : '',
  }));

  const checklist = (checklistRes.status === 'fulfilled' ? checklistRes.value : []).map((i) => ({
    document: `${readableDoc(i.documentTypeCode)}${i.requiredCount > 1 ? ` (${i.ordinal}/${i.requiredCount})` : ''}`,
    mandatory: i.mandatory,
    status: DOC_STATUS_LABELS[i.status] ?? i.status,
  }));

  const lenderCases = (casesRes.status === 'fulfilled' ? casesRes.value : []).map((c) => ({
    attemptNo: c.attemptNo,
    lenderName: lenderMap.get(c.lenderId) ?? c.lenderId,
    status: c.status === 'DISBURSED' ? 'PAID OUT' : humanize(c.status),
    channel: c.submissionChannel ?? '—',
    reference: c.lenderReference ?? '—',
    submittedAt: c.submittedAt ? fileDate(c.submittedAt) : '—',
  }));

  const history = (historyRes.status === 'fulfilled' ? historyRes.value : []).map((h) => ({
    transition: h.fromStatus
      ? `${STATUS_LABELS[h.fromStatus as Application['status']] ?? humanize(h.fromStatus)} → ${STATUS_LABELS[h.toStatus as Application['status']] ?? humanize(h.toStatus)}`
      : `Opened as ${STATUS_LABELS[h.toStatus as Application['status']] ?? humanize(h.toStatus)}`,
    when: fileDateTime(h.occurredAt),
    reason: h.reason ? (/^[A-Z_]+$/.test(h.reason) ? humanize(h.reason) : h.reason) : '—',
  }));

  const inputs = inputsRes.status === 'fulfilled' ? inputsRes.value : null;
  const verifiedIncome = inputs?.verifiedMonthlyIncome ? incomeText(inputs.verifiedMonthlyIncome, null) : '';

  return {
    app,
    productLabel,
    branchName,
    parties: partyDetails,
    variant: variantLabel(app.productVariant),
    salesOwner: ownerRes.status === 'fulfilled' ? (ownerRes.value?.displayName ?? '') : '',
    declaredIncome: incomeText(inputs?.declaredMonthlyIncome, inputs?.declaredIncomeSource),
    verifiedIncome,
    balanceTransfer: mapBalanceTransfer(app.balanceTransfer),
    topUpOf: app.topUpOfApplicationId ? applicationNumber(app.topUpOfApplicationId) : '',
    insurance: (insuranceRes.status === 'fulfilled' ? insuranceRes.value : []).map(mapInsurance),
    collateral,
    checklist,
    lenderCases,
    history,
    generatedAt: fileDateTime(new Date().toISOString()),
  };
}

export function DownloadApplicationButton({
  app,
  variant = 'outlined',
}: {
  app: Application;
  variant?: 'contained' | 'outlined';
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleDownload = async (mode: 'download' | 'print') => {
    setBusy(true);
    setError(null);
    try {
      const snapshot = await gatherSnapshot(app);
      const html = buildApplicationHtml(snapshot);
      if (mode === 'print') {
        const win = window.open('', '_blank');
        if (win) {
          win.document.open();
          win.document.write(html);
          win.document.close();
          win.focus();
          win.print();
          return;
        }
      }
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${applicationNumber(app.id)}-application.html`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
      <Button
        size="small"
        variant={variant}
        disabled={busy}
        onClick={() => void handleDownload('download')}
        data-testid="application.download"
        sx={{ whiteSpace: 'nowrap' }}
      >
        {busy ? 'Preparing…' : 'Download application'}
      </Button>
      <Button
        size="small"
        variant="outlined"
        disabled={busy}
        onClick={() => void handleDownload('print')}
        data-testid="application.print"
        sx={{ whiteSpace: 'nowrap' }}
      >
        Print / Save PDF
      </Button>
      {error && (
        <Alert severity="error" onClose={() => setError(null)} sx={{ py: 0 }}>
          {error}
        </Alert>
      )}
    </Stack>
  );
}
