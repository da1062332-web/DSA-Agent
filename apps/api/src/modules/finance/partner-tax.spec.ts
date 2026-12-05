// F-01 tax on partner payouts: the arithmetic, the financial year, and the register. No database.
import type { PartnerTaxConfig, RequestContext } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import {
  computeLineTax,
  financialPeriod,
  indiaDate,
  parseRegisterQuarter,
  PartnerTaxEngine,
  payoutTaxTotals,
  tdsRegisterToCsv,
  type LineTaxInput,
  type PartnerTaxStore,
  type PayoutTaxLineRow,
} from './partner-tax';

// Synthetic configuration. The values are the tenant's settings, never constants in the code.
const config: PartnerTaxConfig = {
  tdsRateBps: 200,
  tdsThresholdRupees: 20_000,
  tdsNoPanRateBps: 2_000,
  gstRateBps: 1_800,
};
const subject = {
  hasOperativePan: true,
  gstRegistered: false,
  ldcRateBps: null,
  ldcValidFrom: null,
  ldcValidTo: null,
};
const base: LineTaxInput = {
  grossPaise: 600_000n, // Rs 6,000
  priorYearGrossPaise: 0n,
  config,
  subject,
  onDate: '2026-12-05',
  hasGstInvoice: false,
};

describe('F-01 computeLineTax', () => {
  it('TEST-F01-001 threshold boundary: exactly at the threshold is not over it; one paisa more is', () => {
    const at = computeLineTax({ ...base, priorYearGrossPaise: 1_400_000n }); // 14,000 + 6,000 = 20,000
    expect(at.tdsBasis).toBe('BELOW_THRESHOLD');
    expect(at.tdsPaise).toBe(0n);
    expect(at.netPaise).toBe(600_000n);

    const over = computeLineTax({ ...base, priorYearGrossPaise: 1_400_001n });
    expect(over.tdsBasis).toBe('STANDARD');
    expect(over.tdsRateBps).toBe(200);
    expect(over.tdsPaise).toBe(12_000n); // 2% of 6,000 = 120.00
    expect(over.netPaise).toBe(588_000n);
  });

  it('TEST-F01-002 the threshold is the tenant setting, not a constant', () => {
    const r = computeLineTax({ ...base, config: { ...config, tdsThresholdRupees: 5_000 } });
    expect(r.tdsBasis).toBe('STANDARD');
  });

  it('TEST-F01-003 no operative PAN takes the no-PAN rate, and still only above the threshold', () => {
    const above = computeLineTax({
      ...base,
      priorYearGrossPaise: 2_000_000n,
      subject: { ...subject, hasOperativePan: false },
    });
    expect(above.tdsBasis).toBe('NO_PAN');
    expect(above.tdsPaise).toBe(120_000n); // 20% of 6,000
    const below = computeLineTax({ ...base, subject: { ...subject, hasOperativePan: false } });
    expect(below.tdsBasis).toBe('BELOW_THRESHOLD');
  });

  it('TEST-F01-004 a lower-deduction certificate applies only inside its dates, both days included', () => {
    const ldc = { ...subject, ldcRateBps: 50, ldcValidFrom: '2026-10-01', ldcValidTo: '2026-12-31' };
    const run = (onDate: string) =>
      computeLineTax({ ...base, priorYearGrossPaise: 2_000_000n, subject: ldc, onDate });
    expect(run('2026-10-01').tdsBasis).toBe('LOWER_DEDUCTION');
    expect(run('2026-12-31').tdsRateBps).toBe(50);
    expect(run('2026-12-31').tdsPaise).toBe(3_000n);
    expect(run('2026-09-30').tdsBasis).toBe('STANDARD');
    expect(run('2027-01-01').tdsBasis).toBe('STANDARD');
  });

  it('TEST-F01-005 no PAN beats a certificate', () => {
    const r = computeLineTax({
      ...base,
      priorYearGrossPaise: 2_000_000n,
      subject: {
        ...subject,
        hasOperativePan: false,
        ldcRateBps: 50,
        ldcValidFrom: '2026-01-01',
        ldcValidTo: '2027-12-31',
      },
    });
    expect(r.tdsBasis).toBe('NO_PAN');
  });

  it('TEST-F01-006 GST only when registered and invoiced; TDS is on the gross, not on gross + GST', () => {
    const noInvoice = computeLineTax({
      ...base,
      priorYearGrossPaise: 2_000_000n,
      subject: { ...subject, gstRegistered: true },
    });
    expect(noInvoice.gstPaise).toBe(0n);
    const unregistered = computeLineTax({ ...base, hasGstInvoice: true });
    expect(unregistered.gstPaise).toBe(0n);

    const r = computeLineTax({
      ...base,
      priorYearGrossPaise: 2_000_000n,
      subject: { ...subject, gstRegistered: true },
      hasGstInvoice: true,
    });
    expect(r.gstRateBps).toBe(1_800);
    expect(r.gstPaise).toBe(108_000n); // 18% of 6,000
    expect(r.tdsPaise).toBe(12_000n); // 2% of 6,000, not of 7,080
    expect(r.netPaise).toBe(600_000n + 108_000n - 12_000n);
  });

  it('TEST-F01-007 net equals gross + GST - TDS to the paisa, rounding half up', () => {
    // 2% of 1,234.57 = 24.6914 → 24.69; 18% = 222.2226 → 222.22
    const r = computeLineTax({
      ...base,
      grossPaise: 123_457n,
      priorYearGrossPaise: 2_000_000n,
      subject: { ...subject, gstRegistered: true },
      hasGstInvoice: true,
    });
    expect(r.tdsPaise).toBe(2_469n);
    expect(r.gstPaise).toBe(22_222n);
    expect(r.netPaise).toBe(123_457n + 22_222n - 2_469n);
    // 0.5 paise rounds up: 2% of 0.25 = 0.005
    expect(computeLineTax({ ...base, grossPaise: 25n, priorYearGrossPaise: 2_000_000n }).tdsPaise).toBe(1n);
  });
});

describe('F-01 financial year and quarter', () => {
  it('TEST-F01-008 Indian financial year quarters', () => {
    expect(financialPeriod('2026-04-01')).toEqual({ financialYear: '2026-27', quarter: 1 });
    expect(financialPeriod('2026-09-30')).toEqual({ financialYear: '2026-27', quarter: 2 });
    expect(financialPeriod('2026-12-05')).toEqual({ financialYear: '2026-27', quarter: 3 });
    expect(financialPeriod('2027-03-31')).toEqual({ financialYear: '2026-27', quarter: 4 });
    expect(financialPeriod('2099-01-15')).toEqual({ financialYear: '2098-99', quarter: 4 });
    expect(parseRegisterQuarter('2026-Q4')).toMatchObject({ financialYear: '2026-27', quarter: 4 });
  });

  it('TEST-F01-009 the day is India’s: 20:00 UTC on 31 March is already 1 April in India', () => {
    expect(indiaDate(new Date('2027-03-31T20:00:00Z'))).toBe('2027-04-01');
    expect(indiaDate(new Date('2027-03-31T18:00:00Z'))).toBe('2027-03-31');
  });
});

function line(over: Partial<PayoutTaxLineRow>): PayoutTaxLineRow {
  return {
    id: 'ptl_1',
    tenant_id: 'ten_a',
    payable_id: 'cpay_1',
    payout_id: 'prq_1',
    payout_line_id: 'pln_1',
    connector_id: 'con_1',
    gross: '6000.00',
    gst_rate_bps: 0,
    gst_amount: '0.00',
    tds_rate_bps: 200,
    tds_basis: 'STANDARD',
    tds_amount: '120.00',
    net: '5880.00',
    financial_year: '2026-27',
    quarter: 3,
    pan_masked: 'ABCDE****F',
    party_name: 'Synthetic Partner Rao',
    status: 'PAID',
    paid_on: '2026-12-05',
    reversed_at: null,
    created_by: 'usr_1',
    ...over,
  };
}

describe('F-01 TDS register', () => {
  it('TEST-F01-010 the register total equals the TDS of the paid lines; a reversed line is listed but not totalled', () => {
    const csv = tdsRegisterToCsv([
      line({ id: 'ptl_1' }),
      line({ id: 'ptl_2', payable_id: 'cpay_2', gross: '1234.57', tds_amount: '24.69', net: '1209.88' }),
      line({
        id: 'ptl_3',
        payable_id: 'cpay_3',
        status: 'REVERSED',
        tds_amount: '500.00',
        gross: '25000.00',
        net: '24500.00',
      }),
    ]);
    const rows = csv.trim().split('\r\n');
    expect(rows[0]).toBe(
      'Partner,PAN (masked),Payment date,Payout,Payable,Gross,TDS basis,TDS rate %,TDS,GST,Net paid,Status',
    );
    expect(rows).toHaveLength(5);
    expect(rows[1]).toContain('ABCDE****F');
    expect(rows[3]).toContain('REVERSED');
    expect(rows[4]).toBe('TOTAL (paid lines),,,,,7234.57,,,144.69,0.00,7089.88,');
  });

  it('TEST-F01-011 a cell that a spreadsheet would read as a formula stays text', () => {
    const csv = tdsRegisterToCsv([line({ party_name: '=HYPERLINK("x")' })]);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });

  it('TEST-F01-012 payout totals leave out void lines', () => {
    const totals = payoutTaxTotals([line({}), line({ id: 'ptl_2', status: 'VOID' })]);
    expect(totals).toEqual({ gross: '6000.00', gst: '0.00', tds: '120.00', net: '5880.00' });
  });
});

describe('F-01 PartnerTaxEngine', () => {
  const ctx = {
    principal: { id: 'usr_1', tenantId: 'ten_a', grants: [] },
    correlationId: 'c',
    now: new Date('2026-12-05T06:00:00Z'),
  } as unknown as RequestContext;

  function memoryStore(priorPaise: bigint): PartnerTaxStore & { locked: string[] } {
    const locked: string[] = [];
    return {
      locked,
      lockPartnerYear: async (_tx, _t, c, fy) => void locked.push(`${c}:${fy}`),
      liveYearGrossPaise: async () => priorPaise,
      insert: async () => undefined,
      listForPayout: async () => [],
      voidForPayout: async () => 0,
      markPaidForPayout: async () => 0,
      reverseForPayable: async () => [],
      register: async () => [],
    };
  }

  const subjectPort = {
    getTaxSubject: async () => ({
      legalName: 'Synthetic Partner Rao',
      panMasked: 'ABCDE****F',
      hasOperativePan: true,
      gstRegistered: false,
      gstin: null,
      ldcRateBps: null,
      ldcValidFrom: null,
      ldcValidTo: null,
    }),
  };

  it('TEST-F01-013 each line sees the lines before it: the line that crosses the threshold is taxed, the first is not', async () => {
    const store = memoryStore(1_000_000n); // Rs 10,000 already this year
    const engine = new PartnerTaxEngine({
      store,
      connectorTax: subjectPort,
      config: { getPartnerTaxConfig: async () => config },
    });
    const prepared = await engine.prepare({} as never, ctx, {
      payoutId: 'prq_1',
      connectorId: 'con_rao',
      lines: [
        { payoutLineId: 'pln_1', payableId: 'cpay_1', calculationId: 'ccal_1', gross: '6000.00' }, // 16,000
        { payoutLineId: 'pln_2', payableId: 'cpay_2', calculationId: 'ccal_2', gross: '6000.00' }, // 22,000
      ],
    });
    expect(store.locked).toEqual(['con_rao:2026-27']);
    expect(prepared.rows.map((r) => r.tds_basis)).toEqual(['BELOW_THRESHOLD', 'STANDARD']);
    expect(prepared.tdsPaise).toBe(12_000n);
    expect(prepared.netPaise).toBe(1_200_000n - 12_000n);
    expect(prepared.rows[1]).toMatchObject({
      financial_year: '2026-27',
      quarter: 3,
      pan_masked: 'ABCDE****F',
      status: 'PENDING',
    });
  });

  it('TEST-F01-014 a missing setting refuses the payout rather than guessing a rate', async () => {
    const engine = new PartnerTaxEngine({
      store: memoryStore(0n),
      connectorTax: subjectPort,
      config: { getPartnerTaxConfig: async () => null },
    });
    await expect(
      engine.prepare({} as never, ctx, { payoutId: 'prq_1', connectorId: 'con_rao', lines: [] }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });
});
