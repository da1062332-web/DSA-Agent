import { describe, expect, it } from 'vitest';
import { summariseLoanMoney, type LoanMoneyInput } from './loan-money';

const sanction = (
  id: string,
  lenderCaseId: string,
  amount: number,
  status: 'ACTIVE' | 'REVISED' = 'ACTIVE',
) => ({ id, lenderCaseId, amount, status });

const tranche = (
  id: string,
  sanctionId: string,
  amount: number,
  status: 'RECORDED' | 'VERIFIED' | 'VOIDED' = 'VERIFIED',
  lenderId: string | null = 'lnd_a',
) => ({ id, sanctionId, amount, status, lenderId, disbursedOn: '2026-12-12' });

const summary = (input: Partial<LoanMoneyInput>) =>
  summariseLoanMoney({ sanctions: [], tranches: [], calculations: [], plans: [], ...input });

describe('summariseLoanMoney', () => {
  it('TEST-DASH-LOAN-01 counts the current approval once and takes off payouts made against an older version', () => {
    const result = summary({
      sanctions: [sanction('s1', 'c1', 300000, 'REVISED'), sanction('s2', 'c1', 400000)],
      tranches: [tranche('t1', 's1', 100000), tranche('t2', 's2', 50000, 'VOIDED')],
    });
    expect(result).toMatchObject({ approved: 400000, paidOut: 100000, toBePaidOut: 300000 });
  });

  it('TEST-DASH-LOAN-02 says why each payout has no commission', () => {
    const result = summary({
      sanctions: [sanction('s1', 'c1', 1000000)],
      tranches: [
        tranche('t_check', 's1', 1, 'RECORDED'),
        tranche('t_noplan', 's1', 2, 'VERIFIED', 'lnd_b'),
        tranche('t_todo', 's1', 3, 'VERIFIED', 'lnd_a'),
        tranche('t_done', 's1', 4),
        tranche('t_void', 's1', 5, 'VOIDED'),
      ],
      calculations: [{ trancheId: 't_done', calcKind: 'EARNED' }],
      plans: [
        { lenderId: 'lnd_a', status: 'ACTIVE' },
        { lenderId: 'lnd_b', status: 'DRAFT' },
      ],
    });
    expect(result.withoutCommission.map((r) => [r.trancheId, r.reason])).toEqual([
      ['t_check', 'WAITING_FOR_CHECK'],
      ['t_noplan', 'NO_ACTIVE_PLAN'],
      ['t_todo', 'NOT_CALCULATED'],
    ]);
  });

  it('TEST-DASH-LOAN-03 does not treat a take-back entry as commission earned', () => {
    const result = summary({
      tranches: [tranche('t1', 's1', 100)],
      calculations: [{ trancheId: 't1', calcKind: 'CLAWBACK' }],
    });
    expect(result.withoutCommission).toHaveLength(1);
  });
});
