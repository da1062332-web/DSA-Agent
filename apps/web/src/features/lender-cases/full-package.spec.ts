// TEST-PKG-FULL: the full package of a banking partner case: the application, then its locked documents, saved as one file.
import { unzipSync, zipSync } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as clientModule from '../../api/client';
import type { ApplicationSummarySnapshot } from '../applications/file/DownloadApplicationButton';
import * as snapshotModule from '../applications/file/DownloadApplicationButton';
import * as pdfModule from '../applications/file/application-pdf';
import { downloadFullPackage, needsPackageFile, PACKAGE_NEXT_STEP } from './full-package';

vi.mock('../../api/client', async () => {
  const actual = await vi.importActual<typeof clientModule>('../../api/client');
  return { ...actual, apiFetch: vi.fn(), apiFetchFile: vi.fn(), saveBlob: vi.fn() };
});
vi.mock('../applications/file/DownloadApplicationButton', () => ({ gatherSnapshot: vi.fn() }));
// The real builder, watched: what it is given is what ends up on the form.
vi.mock('../applications/file/application-pdf', async () => {
  const actual = await vi.importActual<typeof pdfModule>('../applications/file/application-pdf');
  return { ...actual, buildApplicationPdf: vi.fn(actual.buildApplicationPdf) };
});

const apiFetch = vi.mocked(clientModule.apiFetch);
const apiFetchFile = vi.mocked(clientModule.apiFetchFile);
const saveBlob = vi.mocked(clientModule.saveBlob);
const gatherSnapshot = vi.mocked(snapshotModule.gatherSnapshot);
const buildApplicationPdf = vi.mocked(pdfModule.buildApplicationPdf);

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

    const { fileName: name, identity } = await downloadFullPackage('app_01M9WH1AYKQPMYEJEJQPAKV7RK', {
      id: 'lcs_1',
      attemptNo: 2,
    });

    expect(name).toBe('APP-QPAKV7RK-hdfc-bank-attempt-2-package.zip');
    // No reason was given, so the identity details were not asked for.
    expect(identity).toEqual({ state: 'SKIPPED' });
    expect(apiFetch.mock.calls.map((c) => String(c[0])).some((path) => path.includes('form-identity'))).toBe(
      false,
    );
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

describe('TEST-PKG-FULL identity details on the form', () => {
  const PAN = 'ZZZPZ9999Z';
  const person = (over: Record<string, unknown> = {}) => ({
    partyId: 'pty_1',
    customerId: 'cus_1',
    role: 'PRIMARY',
    withheld: null,
    pan: PAN,
    dateOfBirth: '1988-03-14',
    mobile: '9876543210',
    email: 'asha.synthetic@example.com',
    ...over,
  });
  const withParty = (): ApplicationSummarySnapshot => ({
    ...snapshot,
    parties: [
      {
        partyId: 'pty_1',
        name: 'Asha Verma',
        role: 'Primary applicant',
        partyType: 'Individual',
        relationship: '',
        employment: 'Salaried',
        workplace: 'Example Co',
        vintage: '3 y 0 m',
        monthlyIncome: 'Rs. 85,000.00',
        monthlyObligations: 'Rs. 12,000.00',
        constitution: '',
        pan: 'ZZZPZ****Z',
        birthYear: '1988',
        mobile: '98******10',
        email: 'as***@example.com',
        gstin: '',
        udyam: '',
        addresses: [],
        bank: null,
        consents: [],
      },
    ],
  });
  const answer = (identity: () => unknown) =>
    apiFetch.mockImplementation(async (path: string) => {
      if (String(path).endsWith('/form-identity')) return identity();
      return app;
    });
  const asked = () => apiFetch.mock.calls.filter((c) => String(c[0]).endsWith('/form-identity'));
  beforeEach(async () => {
    vi.clearAllMocks();
    gatherSnapshot.mockResolvedValue(withParty());
    apiFetchFile.mockResolvedValue({
      blob: await new Response(zipSync({ '01-pan.pdf': new TextEncoder().encode('pan scan') })).blob(),
      filename: 'lender-pack-lcs_1.zip',
      contentType: 'application/zip',
    });
  });

  it('TEST-PKG-FULL-04 with a reason it asks the API once for the case, gives the reason, and reports the form as filled in', async () => {
    answer(() => ({ lenderCaseId: 'lcs_1', people: [person()], revealedAt: '2026-12-16T10:00:00.000Z' }));
    const { identity } = await downloadFullPackage(
      'app_01M9WH1AYKQPMYEJEJQPAKV7RK',
      { id: 'lcs_1', attemptNo: 2 },
      { identityReason: '  Submission to the banking partner ' },
    );
    expect(identity).toEqual({ state: 'FULL' });
    expect(asked()).toHaveLength(1);
    expect(asked()[0]![0]).toBe('/v1/lender-cases/lcs_1/form-identity');
    expect(JSON.parse(String((asked()[0]![1] as { body: string }).body))).toEqual({
      reason: 'Submission to the banking partner',
    });
    expect(saveBlob).toHaveBeenCalledTimes(1);
  });

  it('TEST-PKG-FULL-05 the API refusing the identity details leaves the form masked, says why, and the package is still saved', async () => {
    answer(() => {
      throw new clientModule.ApiError(
        'FORBIDDEN',
        403,
        'Filling the form with identity details is unavailable: the project has no second factor.',
      );
    });
    const { identity, fileName } = await downloadFullPackage(
      'app_01M9WH1AYKQPMYEJEJQPAKV7RK',
      { id: 'lcs_1', attemptNo: 2 },
      { identityReason: 'Submission to the banking partner' },
    );
    expect(identity).toEqual({
      state: 'MASKED',
      why: 'Filling the form with identity details is unavailable: the project has no second factor',
    });
    expect(fileName).toBe('APP-QPAKV7RK-hdfc-bank-attempt-2-package.zip');
    expect(saveBlob).toHaveBeenCalledTimes(1);
  });

  it('TEST-PKG-FULL-06 a reply that is not the agreed shape is treated as a refusal, not trusted', async () => {
    answer(() => ({ people: 'nope' }));
    const { identity } = await downloadFullPackage(
      'app_01M9WH1AYKQPMYEJEJQPAKV7RK',
      { id: 'lcs_1', attemptNo: 2 },
      { identityReason: 'Submission to the banking partner' },
    );
    expect(identity.state).toBe('MASKED');
    expect(saveBlob).toHaveBeenCalledTimes(1);
  });

  it('TEST-PKG-FULL-07 a person the API withheld stays masked with a note, and the outcome counts them', async () => {
    gatherSnapshot.mockResolvedValue({
      ...withParty(),
      parties: [
        ...withParty().parties,
        { ...withParty().parties[0]!, partyId: 'pty_2', name: 'Rakesh Verma', role: 'Co-applicant' },
      ],
    });
    answer(() => ({
      lenderCaseId: 'lcs_1',
      people: [
        person(),
        person({
          partyId: 'pty_2',
          customerId: 'cus_2',
          withheld: 'NO_CONSENT',
          pan: null,
          dateOfBirth: null,
          mobile: null,
          email: null,
        }),
      ],
      revealedAt: '2026-12-16T10:00:00.000Z',
    }));
    const { identity } = await downloadFullPackage(
      'app_01M9WH1AYKQPMYEJEJQPAKV7RK',
      { id: 'lcs_1', attemptNo: 2 },
      { identityReason: 'Submission to the banking partner' },
    );
    expect(identity).toEqual({ state: 'PARTIAL', withheld: 1 });
  });

  it('TEST-PKG-FULL-08 the form is built with the clear values for the person shown and a note for the person withheld, and nothing else is changed', async () => {
    const base = withParty();
    gatherSnapshot.mockResolvedValue({
      ...base,
      parties: [
        ...base.parties,
        { ...base.parties[0]!, partyId: 'pty_2', name: 'Rakesh Verma', role: 'Co-applicant' },
      ],
    });
    answer(() => ({
      lenderCaseId: 'lcs_1',
      people: [
        person(),
        person({
          partyId: 'pty_2',
          customerId: 'cus_2',
          withheld: 'NO_CONSENT',
          pan: null,
          dateOfBirth: null,
          mobile: null,
          email: null,
        }),
      ],
      revealedAt: '2026-12-16T10:00:00.000Z',
    }));
    await downloadFullPackage(
      'app_01M9WH1AYKQPMYEJEJQPAKV7RK',
      { id: 'lcs_1', attemptNo: 2 },
      { identityReason: 'Submission to the banking partner' },
    );
    expect(buildApplicationPdf).toHaveBeenCalledTimes(1);
    const [built] = buildApplicationPdf.mock.calls[0] as [ApplicationSummarySnapshot];
    expect(built.parties[0]).toMatchObject({
      identityShown: true,
      pan: PAN,
      dateOfBirth: '14 Mar 1988',
      mobile: '9876543210',
      email: 'asha.synthetic@example.com',
      name: 'Asha Verma',
      employment: 'Salaried',
    });
    expect(built.parties[1]).toMatchObject({
      pan: 'ZZZPZ****Z',
      mobile: '98******10',
      identityNote: expect.stringContaining('not agreed to share'),
    });
    expect(built.parties[1]!.identityShown).toBeUndefined();
    expect(saveBlob).toHaveBeenCalledTimes(1);
  });

  it('TEST-PKG-FULL-09 without the permission or the choice the API is not asked, and the form is built from the masked values', async () => {
    answer(() => {
      throw new Error('must not be asked');
    });
    for (const identityReason of [null, undefined, '']) {
      const { identity } = await downloadFullPackage(
        'app_01M9WH1AYKQPMYEJEJQPAKV7RK',
        { id: 'lcs_1', attemptNo: 2 },
        { identityReason },
      );
      expect(identity).toEqual({ state: 'SKIPPED' });
    }
    expect(asked()).toHaveLength(0);
    const [built] = buildApplicationPdf.mock.calls[0] as [ApplicationSummarySnapshot];
    expect(built.parties[0]).toMatchObject({ pan: 'ZZZPZ****Z', mobile: '98******10' });
    expect(built.parties[0]!.identityShown).toBeUndefined();
  });
});
