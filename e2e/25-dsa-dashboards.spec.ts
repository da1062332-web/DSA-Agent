// P2-05 DSA dashboards journey (owner: Dipanshu). The owner sees the funnel by lender, commission earned against received and the
// turnaround, then drills from the organisation into a branch. The API is mocked at the network layer. Synthetic data only.
// Run locally: start the web app (npm run dev -w @dsa/web), then
//   PLAYWRIGHT_BASE_URL=http://localhost:5173 npx playwright test e2e/25-dsa-dashboards.spec.ts
import { expect, test } from '@playwright/test';
import { json, list, mockApi } from './helpers/api-mock';
import { PERSONAS, setupPersonaSession } from './helpers/mock-session';

const LENDER = 'lnd_01JPWE2E000000000000000001';
const BRANCH = 'br_pune_01';
const inr = (amount: string) => ({ amount, currency: 'INR' });
const figures = (earned: string, received: string, shortfall: string) => ({
  earned: inr(earned),
  received: inr(received),
  shortfall: inr(shortfall),
  excess: inr('0.00'),
});
const scope = (branchId: string | null) => ({
  level: branchId ? 'BRANCH' : 'ORGANISATION',
  branchId,
  userId: null,
});
const row = (level: string, id: string, name: string, leads: number) => ({
  level,
  id,
  name,
  leads,
  logins: 48,
  sanctioned: 22,
  disbursed: 18,
  earned: inr('240000.00'),
  received: inr('190000.00'),
  loginToSanctionAverageWorkingDays: 4.2,
});

test('TEST-RPT-DSA-E2E-001 the owner reads the three figures and drills into a branch', async ({ page }) => {
  const owner = { ...PERSONAS.orgOwner! };
  await setupPersonaSession(page, owner);
  const branchOf = (url: string) => new URL(url).searchParams.get('branchId');
  const asked: string[] = [];
  await mockApi(page, {
    'GET /v1/reporting/lender-funnel': (r) => {
      const branch = branchOf(r.request().url());
      asked.push(branch ?? 'organisation');
      return json(r, {
        report: 'LENDER_FUNNEL',
        period: '2026-12',
        previousPeriod: '2026-11',
        scope: scope(branch),
        asOf: '2026-12-05T05:00:00.000Z',
        totals: {
          current: { leads: branch ? 70 : 120, logins: 48, sanctioned: 22, disbursed: 18 },
          previous: { leads: 100, logins: 40, sanctioned: 20, disbursed: 15 },
        },
        lenders: [
          {
            lenderId: LENDER,
            lenderName: 'Synthetic Bank A',
            current: { logins: 48, sanctioned: 22, disbursed: 18 },
            previous: { logins: 40, sanctioned: 20, disbursed: 15 },
            loginToSanctionPct: 45.83,
            sanctionToDisbursalPct: 81.82,
          },
        ],
      });
    },
    'GET /v1/reporting/commission-gap': (r) =>
      json(r, {
        report: 'COMMISSION_GAP',
        period: '2026-12',
        scope: scope(branchOf(r.request().url())),
        asOf: '2026-12-05T05:00:00.000Z',
        totals: figures('240000.00', '190000.00', '50000.00'),
        unmatchedReceived: null,
        lenders: [
          {
            lenderId: LENDER,
            lenderName: 'Synthetic Bank A',
            ...figures('240000.00', '190000.00', '50000.00'),
          },
        ],
        months: [{ period: '2026-12', earned: inr('240000.00'), received: inr('190000.00') }],
      }),
    'GET /v1/reporting/turnaround': (r) =>
      json(r, {
        report: 'TURNAROUND',
        period: '2026-12',
        scope: scope(branchOf(r.request().url())),
        asOf: '2026-12-05T05:00:00.000Z',
        calendar: { source: 'DEFAULT', name: 'Default bank calendar', timezone: 'Asia/Kolkata' },
        stages: [{ stage: 'LOGIN_TO_SANCTION', count: 22, averageWorkingDays: 4.2, lenders: [] }],
      }),
    'GET /v1/reporting/drilldown': (r) =>
      json(
        r,
        list(
          branchOf(r.request().url())
            ? [row('USER', 'usr_rm_01', 'Riya RM', 70)]
            : [row('BRANCH', BRANCH, 'Pune Camp', 120)],
        ),
      ),
  });

  await page.goto('/');
  await expect(page.getByTestId('dsaDash.funnel.leads')).toContainText('120');
  await expect(page.getByTestId(`dsaDash.funnel.lender.${LENDER}`)).toContainText('Synthetic Bank A');
  await expect(page.getByTestId('dsaDash.commission.short')).toContainText('50,000');
  await expect(page.getByTestId('dsaDash.tat.LOGIN_TO_SANCTION')).toContainText('4.2');

  await page.getByTestId(`dsaDash.drill.${BRANCH}`).click();
  await expect(page.getByTestId('dsaDash.crumb.branch')).toHaveText('Pune Camp');
  await expect(page.getByTestId('dsaDash.funnel.leads')).toContainText('70');
  await expect(page.getByTestId('dsaDash.drilldown')).toContainText('Riya RM');
  expect(asked).toContain(BRANCH);

  await page.getByTestId('dsaDash.crumb.org').click();
  await expect(page.getByTestId('dsaDash.funnel.leads')).toContainText('120');
});
