// TEST-PKG-FULL: the full package of a banking partner case: the application, then its locked documents, saved as one file.
import { unzipSync, zipSync } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as clientModule from '../../api/client';
import type { ApplicationSummarySnapshot } from '../applications/file/DownloadApplicationButton';
import * as snapshotModule from '../applications/file/DownloadApplicationButton';
import { downloadFullPackage, needsPackageFile, PACKAGE_NEXT_STEP } from './full-package';

vi.mock('../../api/client', async () => {
  const actual = await vi.importActual<typeof clientModule>('../../api/client');
  return { ...actual, apiFetch: vi.fn(), apiFetchFile: vi.fn(), saveBlob: vi.fn() };
});
vi.mock('../applications/file/DownloadApplicationButton', () => ({ gatherSnapshot: vi.fn() }));

const apiFetch = vi.mocked(clientModule.apiFetch);
const apiFetchFile = vi.mocked(clientModule.apiFetchFile);
const saveBlob = vi.mocked(clientModule.saveBlob);
const gatherSnapshot = vi.mocked(snapshotModule.gatherSnapshot);

const app = {
  id: 'app_01M9WH1AYKQPMYEJEJQPAKV7RK',
  productCategory: 'PL',
  applicantType: 'SALARIED',
  status: 'SUBMITTED',
  requestedAmount: '400000',
  tenureMonths: 36,
  purposeCode: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-10T10:00:00.000Z',
} as unknown as ApplicationSummarySnapshot['app'];

const snapshot: ApplicationSummarySnapshot = {
  app,
  productLabel: 'Salaried personal loan',
  branchName: 'Pune Main',
  variant: '',
  salesOwner: '',
  declaredIncome: '',
  verifiedIncome: '',
  balanceTransfer: null,
  topUpOf: '',
  insurance: [],
  parties: [],
  collateral: [],
  checklist: [],
  lenderCases: [
    {
      attemptNo: 2,
      lenderName: 'HDFC Bank',
      status: 'Submitted',
      channel: 'PORTAL',
      reference: '—',
      submittedAt: '15 Dec 2026',
    },
  ],
  history: [],
  generatedAt: '15 Dec 2026, 5:30 pm',
};

describe('TEST-PKG-FULL downloadFullPackage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiFetch.mockResolvedValue(app);
    gatherSnapshot.mockResolvedValue(snapshot);
  });

  it('TEST-PKG-FULL-01 saves one ZIP named for the application, the banking partner and the attempt, with the application first', async () => {
    const pack = zipSync({ '01-pan.pdf': new TextEncoder().encode('pan scan') });
    apiFetchFile.mockResolvedValue({
      blob: await new Response(pack).blob(),
      filename: 'lender-pack-lcs_1.zip',
      contentType: 'application/zip',
    });

    const name = await downloadFullPackage('app_01M9WH1AYKQPMYEJEJQPAKV7RK', { id: 'lcs_1', attemptNo: 2 });

    expect(name).toBe('APP-QPAKV7RK-hdfc-bank-attempt-2-package.zip');
    expect(apiFetchFile).toHaveBeenCalledWith('/v1/lender-cases/lcs_1/pack');
    expect(apiFetch).toHaveBeenCalledWith('/v1/applications/app_01M9WH1AYKQPMYEJEJQPAKV7RK');
    expect(saveBlob).toHaveBeenCalledTimes(1);
    const [blob, savedName] = saveBlob.mock.calls[0] as [Blob, string];
    expect(savedName).toBe(name);
    expect(blob.type).toBe('application/zip');
    const files = unzipSync(new Uint8Array(await new Response(blob).arrayBuffer()));
    expect(Object.keys(files)).toEqual(['00-APP-QPAKV7RK-application.pdf', '01-pan.pdf']);
    expect(Buffer.from(files['00-APP-QPAKV7RK-application.pdf']!.slice(0, 5)).toString()).toBe('%PDF-');
  });

  it('TEST-PKG-FULL-02 the API refusing the pack (no locked package) is thrown and nothing is saved', async () => {
    apiFetchFile.mockRejectedValue(
      new clientModule.ApiError('INVALID_STATE', 409, 'The submission package is not locked yet.'),
    );
    await expect(downloadFullPackage('app_1', { id: 'lcs_1', attemptNo: 1 })).rejects.toMatchObject({
      code: 'INVALID_STATE',
    });
    expect(saveBlob).not.toHaveBeenCalled();
  });

  it('TEST-PKG-FULL-03 a portal, an email and a branch docket need the file; a direct API push does not, and each says what to do next', () => {
    expect(needsPackageFile('PORTAL')).toBe(true);
    expect(needsPackageFile('EMAIL')).toBe(true);
    expect(needsPackageFile('PHYSICAL')).toBe(true);
    expect(needsPackageFile('API')).toBe(false);
    expect(PACKAGE_NEXT_STEP.PORTAL).toContain('portal');
    expect(PACKAGE_NEXT_STEP.EMAIL).toContain('email');
    expect(PACKAGE_NEXT_STEP.PHYSICAL).toContain('print');
    expect(PACKAGE_NEXT_STEP.API).toBeUndefined();
  });
});
