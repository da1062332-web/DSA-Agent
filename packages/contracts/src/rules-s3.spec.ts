// packages/contracts/src/rules-s3.spec.ts — owner: Developer 2 & 6. Free text on rule requests refuses S3 data (TEST-RULE-S3).
import { describe, expect, it } from 'vitest';
import {
  CreateRuleSetRequestSchema,
  CreateRuleSetVersionRequestSchema,
  CreateTestCaseRequestSchema,
  PublishVersionRequestSchema,
  ReinstateVersionRequestSchema,
  RetireVersionRequestSchema,
  ReviewVersionRequestSchema,
  RollbackRequestSchema,
  SubmitVersionRequestSchema,
  SuspendVersionRequestSchema,
  UpdateRuleSetVersionRequestSchema,
  UpdateTestCaseRequestSchema,
} from './rules';

// Synthetic, PAN- and Aadhaar-shaped strings.
const PAN = 'note ABCDE1234F';
const AADHAAR = 'note 1234 1234 1234';

const rule = { uid: 'RUL-QA-01', name: 'Rule', conditions: [], output: { result: 'x' } };
const definition = (extra: Record<string, unknown>) => ({
  schemaVersion: 1,
  rules: [{ ...rule, ...extra }],
});
const hash = `sha256:${'0'.repeat(64)}`;

const cases: [string, { safeParse: (v: unknown) => { success: boolean } }, (t: string) => unknown][] = [
  ['rule set name', CreateRuleSetRequestSchema, (t) => ({ decisionKey: 'DK-sla.target', name: t })],
  [
    'rule set description',
    CreateRuleSetRequestSchema,
    (t) => ({ decisionKey: 'DK-sla.target', name: 'Set', description: t }),
  ],
  ['new draft reason', CreateRuleSetVersionRequestSchema, (t) => ({ changeReason: t })],
  [
    'draft edit reason',
    UpdateRuleSetVersionRequestSchema,
    (t) => ({ definition: definition({}), changeReason: t }),
  ],
  ['rule name', UpdateRuleSetVersionRequestSchema, (t) => ({ definition: definition({ name: t }) })],
  [
    'rule description',
    UpdateRuleSetVersionRequestSchema,
    (t) => ({ definition: definition({ description: t }) }),
  ],
  [
    'rule explanation',
    UpdateRuleSetVersionRequestSchema,
    (t) => ({ definition: definition({ explanation: t }) }),
  ],
  ['test case name', CreateTestCaseRequestSchema, (t) => ({ name: t, input: {}, expectedOutput: {} })],
  ['test case rename', UpdateTestCaseRequestSchema, (t) => ({ name: t })],
  ['submission notes', SubmitVersionRequestSchema, (t) => ({ changeReason: t })],
  [
    'review comment',
    ReviewVersionRequestSchema,
    (t) => ({ action: 'APPROVE', comment: t, reviewedContentHash: hash }),
  ],
  ['publish reason', PublishVersionRequestSchema, (t) => ({ reason: t })],
  ['suspend reason', SuspendVersionRequestSchema, (t) => ({ suspendReason: t })],
  ['reinstate reason', ReinstateVersionRequestSchema, (t) => ({ reason: t })],
  ['retire reason', RetireVersionRequestSchema, (t) => ({ reason: t })],
  ['rollback reason', RollbackRequestSchema, (t) => ({ targetVersionId: 'rsv_1', reason: t })],
];

describe('Rule requests — free text refuses S3 data', () => {
  it.each(cases)('TEST-RULE-S3-001 %s refuses PAN and Aadhaar shapes', (_, schema, body) => {
    expect(schema.safeParse(body(PAN)).success).toBe(false);
    expect(schema.safeParse(body(AADHAAR)).success).toBe(false);
  });

  it.each(cases)('TEST-RULE-S3-002 %s accepts ordinary text', (_, schema, body) => {
    expect(schema.safeParse(body('Mumbai PL routing, v2')).success).toBe(true);
  });
});

describe('Rule definitions — text inside outputs and condition values', () => {
  const save = (body: Record<string, unknown>) => UpdateRuleSetVersionRequestSchema.safeParse(body).success;
  const withOutput = (output: Record<string, unknown>) => ({ definition: definition({ output }) });
  const withValue = (value: unknown) => ({
    definition: definition({ conditions: [{ field: 'lead.branch_id', operator: '==', value }] }),
  });

  it('TEST-RULE-S3-003 refuses S3 data nested in an output, a condition value or a default output', () => {
    expect(save(withOutput({ reasonText: PAN }))).toBe(false);
    expect(save(withOutput({ pool: { notes: ['ok', AADHAAR] } }))).toBe(false);
    expect(save(withOutput({ [PAN]: 'x' }))).toBe(false);
    expect(save(withValue(PAN))).toBe(false);
    expect(save(withValue(['PL', AADHAAR]))).toBe(false);
    expect(save({ definition: definition({}), defaultOutput: { reasonText: PAN } })).toBe(false);
    expect(save({ definition: { ...definition({}), defaultOutput: { reasonText: PAN } } })).toBe(false);
  });

  // A ULID may hold five letters, four digits and a letter by chance; a large money amount is a digit run. Neither is S3 data.
  it('TEST-RULE-S3-004 accepts record ids, decimal money amounts and numbers', () => {
    const id = 'lnd_01ABCDE1234F00000000000000';
    expect(save(withOutput({ lenderId: id, byLender: { [id]: 'PL' } }))).toBe(true);
    expect(save(withValue([id, 'br_mumbai']))).toBe(true);
    expect(save(withOutput({ cap: { amount: '300000000.00', currency: 'INR' } }))).toBe(true);
    expect(save(withValue(300000000))).toBe(true);
  });
});
