import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import * as useMeModule from '../../api/useMe';
import { ApplicationContextBar, PriorStepsBanner } from './ApplicationContextBar';
import type { ApplicationReadiness } from './readiness';

vi.mock('../../api/useMe', async () => {
  const actual = await vi.importActual<typeof useMeModule>('../../api/useMe');
  return { ...actual, useMe: vi.fn() };
});

describe('ApplicationContextBar and PriorStepsBanner', () => {
  const mockUseMe = vi.mocked(useMeModule.useMe);
  const setupMe = () => {
    mockUseMe.mockReturnValue({
      data: {
        id: 'usr_1',
        tenantId: 'ten_1',
        email: 'ops@example.com',
        displayName: 'Ops User',
        primaryBranchId: null,
        queueIds: [],
        grants: [
          { code: 'application.read', scope: 'TENANT', branchIds: [] },
          { code: 'document.view', scope: 'TENANT', branchIds: [] },
          { code: 'document.upload', scope: 'TENANT', branchIds: [] },
          { code: 'lender_case.read', scope: 'TENANT', branchIds: [] },
        ],
        mfaVerifiedAt: null,
      },
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof useMeModule.useMe>);
  };

  it('renders cross-page links for overview, steps, documents, and upload link when product is chosen', () => {
    setupMe();
    const qc = new QueryClient();
    qc.setQueryData(['/v1/applications/app_123'], {
      id: 'app_123',
      customerId: 'cus_1',
      branchId: 'br_1',
      productCategory: 'HL',
      productVersionId: 'prv_1',
      requestedAmount: '2500000.00',
      currency: 'INR',
      tenureMonths: 180,
      purposeCode: 'PURCHASE',
      applicantType: 'SALARIED',
      status: 'DOCUMENTS_PENDING',
      onHold: false,
      holdReason: null,
      holdUntil: null,
      reworkReason: null,
      salesOwnerId: 'usr_1',
      opsOwnerId: null,
      opsQueueId: null,
      version: 1,
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    });

    const html = renderToString(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <ApplicationContextBar applicationId="app_123" current="documents" />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(html).toContain('/applications/app_123');
    expect(html).toContain('/applications/app_123?step=draft');
    expect(html).toContain('/documents?application=app_123');
    expect(html).toContain('/document-sharing?applicationId=app_123&amp;action=upload-link');
  });

  it('shows incomplete prior-stage blockers from backend readiness on later stages', () => {
    setupMe();
    const qc = new QueryClient();
    const readiness: ApplicationReadiness = {
      applicationId: 'app_123',
      customerId: 'cus_1',
      status: 'DRAFT',
      activeStage: 'draft',
      stages: [
        {
          key: 'draft',
          label: 'Draft',
          status: 'DRAFT',
          position: 'current',
          readyToAdvance: false,
          openCount: 1,
          items: [
            {
              code: 'PRODUCT_SELECTED',
              label: 'Product and active version chosen',
              state: 'todo',
              fixPath: '/applications/app_123?step=draft',
            },
          ],
          blockers: [
            {
              code: 'PRODUCT_SELECTED',
              field: 'product',
              message: 'Choose the product and version in force today.',
              fixPath: '/applications/app_123?step=draft',
            },
          ],
        },
        {
          key: 'documents',
          label: 'Documents',
          status: 'DOCUMENTS_PENDING',
          position: 'upcoming',
          readyToAdvance: false,
          openCount: 1,
          items: [],
          blockers: [],
        },
      ],
      summary: {
        productChosen: false,
        primaryProfileComplete: true,
        primaryProfileMissing: [],
        bankAccountComplete: true,
        coApplicantCount: 0,
        coApplicantProfilesComplete: true,
        collateralCount: 0,
        collateralRequired: false,
        checklistTotal: 0,
        checklistMandatory: 0,
        checklistOutstandingMandatory: 0,
        checklistComplete: false,
        eligibleLenders: 0,
        feeDisclosureCount: 0,
        lenderCaseCount: 0,
      },
    };
    qc.setQueryData(['/v1/applications/app_123/readiness'], readiness);

    const html = renderToString(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <PriorStepsBanner applicationId="app_123" targetStage="documents" />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(html).toContain('Complete earlier step requirements first');
    expect(html).toContain('Choose the product and version in force today.');
    expect(html).toContain('/applications/app_123?step=draft');
  });
});
