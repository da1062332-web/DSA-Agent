// apps/api/src/modules/finance/storage.ts — Object storage adapter and bank-file generator for MOD-PAY
import { BANK_ACCOUNT_NUMBER_PATTERN, IFSC_PATTERN } from '@dsa/contracts';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface StoredFinancialFile {
  objectKey: string;
  sha256: string;
  sizeBytes: number;
}

export interface FinancialStoragePort {
  save(tenantId: string, objectKey: string, buffer: Buffer, mimeType: string): Promise<StoredFinancialFile>;
  get(tenantId: string, objectKey: string): Promise<Buffer | null>;
  delete?(tenantId: string, objectKey: string): Promise<boolean>;
}

/**
 * In-memory storage provider for tests and transient environments.
 */
export class InMemoryFinancialStorage implements FinancialStoragePort {
  private files = new Map<string, { buffer: Buffer; sha256: string }>();

  async save(
    tenantId: string,
    objectKey: string,
    buffer: Buffer,
    _mimeType: string,
  ): Promise<StoredFinancialFile> {
    const key = `${tenantId}/${objectKey}`;
    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    this.files.set(key, { buffer, sha256 });
    return {
      objectKey,
      sha256,
      sizeBytes: buffer.length,
    };
  }

  async get(tenantId: string, objectKey: string): Promise<Buffer | null> {
    const key = `${tenantId}/${objectKey}`;
    const item = this.files.get(key);
    return item ? Buffer.from(item.buffer) : null;
  }

  async delete(tenantId: string, objectKey: string): Promise<boolean> {
    const key = `${tenantId}/${objectKey}`;
    return this.files.delete(key);
  }
}

/**
 * Local filesystem storage provider for development environments.
 */
export class LocalFinancialStorage implements FinancialStoragePort {
  private baseDir: string;

  constructor(baseDir = './uploads/finance-files') {
    this.baseDir = path.resolve(baseDir);
  }

  async save(
    tenantId: string,
    objectKey: string,
    buffer: Buffer,
    _mimeType: string,
  ): Promise<StoredFinancialFile> {
    const tenantDir = path.join(this.baseDir, tenantId);
    await fs.mkdir(tenantDir, { recursive: true });

    const safeFilename = path.basename(objectKey);
    const filePath = path.join(tenantDir, safeFilename);

    await fs.writeFile(filePath, buffer);

    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    return {
      objectKey: path.relative(this.baseDir, filePath),
      sha256,
      sizeBytes: buffer.length,
    };
  }

  async get(tenantId: string, objectKey: string): Promise<Buffer | null> {
    const safeFilename = path.basename(objectKey);
    const filePath = path.join(this.baseDir, tenantId, safeFilename);

    // Prevent directory traversal attacks
    if (!filePath.startsWith(this.baseDir)) {
      return null;
    }

    try {
      return await fs.readFile(filePath);
    } catch {
      return null;
    }
  }

  async delete(tenantId: string, objectKey: string): Promise<boolean> {
    const safeFilename = path.basename(objectKey);
    const filePath = path.join(this.baseDir, tenantId, safeFilename);
    try {
      await fs.unlink(filePath);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Sanitizes CSV cell fields to prevent CSV formula injection (CSV Command Injection).
 * If a field begins with '=', '+', '-', '@', '\t', or '\r', prefix it with a single quote.
 * Escapes quotes and wraps fields containing commas, quotes, or newlines in double quotes.
 */
export function sanitizeCsvField(value: string | number | null | undefined): string {
  if (value === null || value === undefined) {
    return '';
  }
  let str = String(value);

  // Check for formula injection triggers at beginning of string
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }

  // If contains delimiter, quote, or newline, escape quotes and enclose in quotes
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }

  return str;
}

// generateBankFileCsv and BankFilePayoutRecord were removed in P3-04. They wrote a bank file with
// `rec.accountNumber || 'NOT_CONFIGURED'` and `rec.ifscCode || 'HDFC0000001'`, and because createPayoutBatch never
// populated either field, every row of every file carried both. HDFC0000001 is a syntactically valid IFSC, so a
// corporate portal can accept such a file and pay against an account number of NOT_CONFIGURED. The replacement below
// takes a resolved beneficiary per payee and refuses the batch when one is missing. Nothing restores the old
// function: a second bank-file writer is how a default like that comes back.

// ============================================================================
// P3-04 (Devyani): the validated NEFT batch formatter
// ============================================================================
//
// The file written here is uploaded to a corporate bank portal (HDFC E-Net, ICICI Corporate) and the bank pays
// whatever account number is in it. That makes a missing beneficiary a reason to stop, not a cell to fill: a batch
// with one unresolved payee is refused whole, naming who, so finance fixes the connector's bank account and
// regenerates rather than discovering later that a partner was paid nothing and a stranger was paid something.

/** What the bank needs about a payee. The account number is decrypted and lives only as long as this call. */
export interface NeftBeneficiary {
  accountHolderName: string;
  accountNumber: string;
  ifscCode: string;
}

export interface NeftPayoutRecord {
  id: string;
  connectorId: string;
  /** A rupee amount as a decimal string, per the money convention. */
  total: string;
  currency: string;
  /** Null when the connector has no ACTIVE bank account. The caller does not substitute anything for it. */
  beneficiary: NeftBeneficiary | null;
}

export interface NeftBatchRejection {
  payoutId: string;
  connectorId: string;
  issue:
    | 'NO_ACTIVE_BANK_ACCOUNT'
    | 'MISSING_HOLDER_NAME'
    | 'INVALID_ACCOUNT_NUMBER'
    | 'INVALID_IFSC'
    | 'UNSUPPORTED_CURRENCY'
    | 'NON_POSITIVE_AMOUNT';
}

/**
 * Every reason this batch cannot be written, one per payout. Returns the problems rather than throwing them, so this
 * module stays a pure formatter and the service decides the error envelope; and so a caller can report all of them
 * at once instead of making finance fix payees one failed download at a time.
 *
 * IFSC and account number are checked against the shared patterns the connector was onboarded under
 * (`IFSC_PATTERN`, `BANK_ACCOUNT_NUMBER_PATTERN`), not against a copy: a stored value that fails them is corruption,
 * and this is the last point before money moves where anyone looks.
 */
export function validateNeftBatch(records: readonly NeftPayoutRecord[]): NeftBatchRejection[] {
  const rejections: NeftBatchRejection[] = [];
  for (const rec of records) {
    const at = (issue: NeftBatchRejection['issue']) =>
      rejections.push({ payoutId: rec.id, connectorId: rec.connectorId, issue });

    if (rec.currency !== 'INR') at('UNSUPPORTED_CURRENCY');
    if (!(Number(rec.total) > 0)) at('NON_POSITIVE_AMOUNT');

    if (!rec.beneficiary) {
      at('NO_ACTIVE_BANK_ACCOUNT');
      continue;
    }
    if (rec.beneficiary.accountHolderName.trim().length === 0) at('MISSING_HOLDER_NAME');
    if (!BANK_ACCOUNT_NUMBER_PATTERN.test(rec.beneficiary.accountNumber.trim())) at('INVALID_ACCOUNT_NUMBER');
    if (!IFSC_PATTERN.test(rec.beneficiary.ifscCode.trim().toUpperCase())) at('INVALID_IFSC');
  }
  return rejections;
}

/**
 * Writes the batch file. Throws if anything is unresolved, so there is no path from an invalid batch to a file on
 * disk — a caller that forgets to validate first still cannot produce one.
 *
 * `total` is returned so the caller can hold the file to the batch it came from: a file whose rows sum to something
 * other than the approved total is the one mistake nobody notices until the bank has acted on it.
 */
export function formatNeftBatchFile(
  batchId: string,
  records: readonly NeftPayoutRecord[],
): { csvString: string; buffer: Buffer; sha256: string; recordCount: number; total: string } {
  const rejections = validateNeftBatch(records);
  if (rejections.length > 0) {
    throw new Error(
      `Refusing to write a NEFT file for batch ${batchId}: ${rejections.length} payout(s) unresolved.`,
    );
  }

  const headers = [
    'RecordType',
    'BatchId',
    'PayoutId',
    'ConnectorId',
    'BeneficiaryName',
    'AccountNumber',
    'IFSCCode',
    'Amount',
    'Currency',
    'PaymentType',
    'Remarks',
  ];

  const rows: string[] = [headers.join(',')];
  // Paise, so the sum is exact: adding rupee floats drifts, and this total is compared against the batch's own.
  let paise = 0;

  for (const rec of records) {
    const b = rec.beneficiary!;
    paise += Math.round(Number(rec.total) * 100);
    rows.push(
      [
        sanitizeCsvField('PAYMENT'),
        sanitizeCsvField(batchId),
        sanitizeCsvField(rec.id),
        sanitizeCsvField(rec.connectorId),
        // The name on the account, which the bank matches against the number. Never the connector's display name.
        sanitizeCsvField(b.accountHolderName.trim()),
        sanitizeCsvField(b.accountNumber.trim()),
        sanitizeCsvField(b.ifscCode.trim().toUpperCase()),
        sanitizeCsvField(rec.total),
        sanitizeCsvField(rec.currency),
        sanitizeCsvField('NEFT'),
        sanitizeCsvField(`Commission payout ${rec.id}`),
      ].join(','),
    );
  }

  const csvString = `${rows.join('\n')}\n`;
  const buffer = Buffer.from(csvString, 'utf8');

  return {
    csvString,
    buffer,
    sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
    recordCount: records.length,
    total: (paise / 100).toFixed(2),
  };
}
