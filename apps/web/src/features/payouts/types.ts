import type { PayoutLineTax } from '@dsa/contracts';

export type PayoutRequestStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'APPROVED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'PAYMENT_RECORDED'
  | 'PAYMENT_FAILED'
  | 'RECONCILED';

export interface PayoutLine {
  id: string;
  payoutId: string;
  payableId: string;
  amount: string;
  currency: string;
  status: string;
  createdAt: string;
  /** F-01: gross, GST, TDS and net; null on a line from before tax was worked out. */
  tax?: PayoutLineTax | null;
}

export interface PayoutRequest {
  id: string;
  tenantId: string;
  connectorId: string;
  origin: 'CONNECTOR' | 'FINANCE';
  status: PayoutRequestStatus;
  /** The amount paid: the net of the lines (gross + GST - TDS). */
  total: string;
  grossTotal?: string;
  gstTotal?: string;
  tdsTotal?: string;
  currency: string;
  paymentRefMasked: string | null;
  paidOn: string | null;
  failureReason: string | null;
  submittedBy: string;
  submittedAt: string;
  lockVersion: number;
  lines?: PayoutLine[];
  createdAt: string;
  updatedAt: string;
}

export interface PayoutBatch {
  id: string;
  tenantId: string;
  payoutIds: string[];
  // P3-04: null when no bank file could be written. The batch is still a record of which payouts were grouped; the
  // file is only produced once every payee resolves to an approved bank account.
  fileObjectKey: string | null;
  fileSha256: string | null;
  status: string;
  generatedBy: string;
  createdAt: string;
}

export interface CreatePayoutRequestInput {
  connectorId: string;
  origin?: 'CONNECTOR' | 'FINANCE';
  payableIds: string[];
}

export interface ApprovePayoutRequestInput {
  decision: 'APPROVED' | 'REJECTED';
  comment?: string;
}

export interface RecordPayoutPaymentInput {
  paymentRef: string;
  paidOn?: string;
}

export interface RecordPayoutFailureInput {
  failureReason: string;
}

export interface CreatePayoutBatchInput {
  payoutIds: string[];
}
