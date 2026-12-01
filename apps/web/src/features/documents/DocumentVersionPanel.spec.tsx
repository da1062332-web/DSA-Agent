// P4-07: what the file panel draws, rendered to a string from plain props (no network, no query client). Synthetic values only.
import type { DocumentVersion } from '@dsa/contracts';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AsyncContainer } from '../../ui';
import { VersionView, type VersionViewProps } from './DocumentVersionPanel';

const version = (over: Partial<DocumentVersion> = {}): DocumentVersion => ({
  id: 'dvr_1',
  versionNo: 2,
  fileName: 'pan.png',
  sha256: 'a'.repeat(64),
  sizeBytes: 20480,
  detectedMime: 'image/png',
  scanStatus: 'CLEAN',
  reviewStatus: 'PENDING',
  extracted: null,
  extractedAt: null,
  validUntil: null,
  uploadedBy: 'usr_1',
  uploadedVia: 'STAFF',
  createdAt: '2026-12-01T10:00:00Z',
  ...over,
});
// React puts a comment between adjacent text nodes when it renders to a string; the text a person reads has none.
const view = (over: Partial<VersionViewProps> = {}) =>
  renderToString(
    <VersionView
      version={version()}
      documentTypeCode="PAN_CARD"
      mayRescan
      rescanning={false}
      rescanMessage={null}
      rescanError={null}
      onRescan={() => {}}
      {...over}
    />,
  ).replace(/<!-- -->/g, '');
const has = (html: string, testId: string) => html.includes(`data-testid="${testId}"`);

describe('P4-07 the file panel', () => {
  it('TEST-DOC-160 a clean file shows its scan badge, the explanation and the scan-again button', () => {
    const html = view();
    expect(has(html, 'documents.scan-badge.dvr_1')).toBe(true);
    expect(html).toContain('Scanned: clean');
    expect(has(html, 'documents.scan-text.dvr_1')).toBe(true);
    expect(has(html, 'documents.rescan.dvr_1')).toBe(true);
    expect(html).toContain('Version 2: pan.png (20 KB)');
  });

  it('TEST-DOC-161 each scan status is named on its badge, and the held and infected ones say the file cannot be opened', () => {
    expect(view({ version: version({ scanStatus: 'INFECTED' }) })).toContain('Malware found');
    expect(view({ version: version({ scanStatus: 'INFECTED' }) })).toContain('cannot be opened');
    expect(view({ version: version({ scanStatus: 'QUARANTINED' }) })).toContain('Held: not cleared');
    expect(view({ version: version({ scanStatus: 'PENDING' }) })).toContain('Scan pending');
  });

  it('TEST-DOC-162 the scan-again button is there only for someone who may upload, and is disabled and renamed while it runs', () => {
    expect(has(view({ mayRescan: false }), 'documents.rescan.dvr_1')).toBe(false);
    const busy = view({ rescanning: true });
    expect(busy).toContain('Scanning…');
    expect(busy).toMatch(
      /<button[^>]*disabled=""[^>]*data-testid="documents.rescan.dvr_1"|<button[^>]*data-testid="documents.rescan.dvr_1"[^>]*disabled=""/,
    );
  });

  it('TEST-DOC-163 the result and the error of a re-scan are shown in their own places', () => {
    const ok = view({ rescanMessage: 'Scanned again: still clean.' });
    expect(has(ok, 'documents.rescan-result.dvr_1')).toBe(true);
    expect(ok).toContain('Scanned again: still clean.');
    expect(has(ok, 'documents.rescan-error.dvr_1')).toBe(false);
    const failed = view({ rescanError: 'The malware scanner does not answer.' });
    expect(has(failed, 'documents.rescan-error.dvr_1')).toBe(true);
    expect(failed).toContain('The malware scanner does not answer.');
    expect(has(failed, 'documents.rescan-result.dvr_1')).toBe(false);
  });

  it('TEST-DOC-164 a PAN card that was read shows its masked fields and the "read by a machine, check it" note, and never the full PAN', () => {
    const html = view({
      version: version({
        extracted: { kind: 'PAN_CARD', panMasked: 'ABCDE****F', holderName: 'ASHA RAO' },
        extractedAt: '2026-12-01T10:05:00Z',
      }),
    });
    expect(has(html, 'documents.extracted.dvr_1')).toBe(true);
    expect(html).toContain('ABCDE****F');
    expect(html).toContain('ASHA RAO');
    expect(has(html, 'documents.extracted-note.dvr_1')).toBe(true);
    expect(html).toContain('Read by a machine');
    expect(html).toContain('Check it against the document');
    expect(has(html, 'documents.extracted-row.dvr_1.pan')).toBe(true);
    expect(has(html, 'documents.extracted-value.dvr_1.holder')).toBe(true);
    expect(html).not.toMatch(/[A-Z]{5}[0-9]{4}[A-Z]/);
  });

  it('TEST-DOC-165 a PAN in an unmasked form from a faulty API is not drawn, and a field that could not be read says "Not read"', () => {
    const html = view({
      version: version({
        extracted: { kind: 'PAN_CARD', panMasked: 'ABCDE1234F' as 'ABCDE****F', holderName: null },
      }),
    });
    expect(html).not.toContain('ABCDE1234F');
    expect(html).toContain('Not read');
  });

  it('TEST-DOC-166 a bank statement shows the bank, the holder and the period, and nothing about an account', () => {
    const html = view({
      documentTypeCode: 'BANK_STATEMENT',
      version: version({
        fileName: 'statement.pdf',
        extracted: {
          kind: 'BANK_STATEMENT',
          bankName: 'Synthetic Bank',
          holderName: 'ASHA RAO',
          periodFrom: '2026-01-01',
          periodTo: '2026-03-31',
        },
      }),
    });
    for (const id of ['bank', 'holder', 'from', 'to'])
      expect(has(html, `documents.extracted-row.dvr_1.${id}`), id).toBe(true);
    expect(html).toContain('01 Jan 2026');
    expect(html).toContain('31 Mar 2026');
    expect(html).not.toMatch(/account number|IFSC|balance/i);
  });

  it('TEST-DOC-167 a clean PAN card that was not read says so; an Aadhaar card, another type or a file that is not clean shows no panel at all', () => {
    const notRead = view();
    expect(has(notRead, 'documents.extracted-empty.dvr_1')).toBe(true);
    expect(has(notRead, 'documents.extracted.dvr_1')).toBe(false);
    for (const html of [
      view({ documentTypeCode: 'AADHAAR_MASKED' }),
      view({ documentTypeCode: 'SALARY_SLIP' }),
      view({ version: version({ scanStatus: 'INFECTED' }) }),
      view({ version: version({ scanStatus: 'QUARANTINED' }) }),
    ]) {
      expect(has(html, 'documents.extracted.dvr_1')).toBe(false);
      expect(has(html, 'documents.extracted-empty.dvr_1')).toBe(false);
    }
  });

  it('TEST-DOC-168 a failed read is an error with a Retry button, not an empty panel', () => {
    const html = renderToString(
      <AsyncContainer
        dataTestId="documents.version"
        isError
        error="The server did not answer."
        onRetry={() => {}}
      >
        <span>never drawn</span>
      </AsyncContainer>,
    );
    expect(has(html, 'documents.version.error')).toBe(true);
    expect(html).toContain('The server did not answer.');
    expect(html).toContain('Retry');
    expect(html).not.toContain('never drawn');
  });
});
