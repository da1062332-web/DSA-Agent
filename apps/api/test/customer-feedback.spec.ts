// Customer feedback (task F-07) without a database: the signed link, the report arithmetic, which events book a request, and the shared
// request schemas. Runs in `npm test`.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  FEEDBACK_LINK_VARIABLE,
  ReviewFeedbackSchema,
  SubmitFeedbackSchema,
  UpdateFeedbackSettingsSchema,
  type FeedbackReportRow,
} from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { SendEligibilityGuard } from '../src/modules/crm/messaging/send-guard';
import { FeedbackLinkSigner, feedbackTokenHash } from '../src/modules/crm/feedback/link';
import {
  disbursedApplicationOf,
  feedbackLinkFor,
  feedbackMessageKey,
  finishRow,
} from '../src/modules/crm/feedback/service';

const signer = new FeedbackLinkSigner('synthetic-secret-for-tests-0123456789abcdef');
const now = 1_800_000_000;

describe('TEST-FBK-U the feedback link', () => {
  it('TEST-FBK-U01 a genuine token verifies until it expires; a tampered one, another key or a status-link key never does', () => {
    const token = signer.sign({ t: 'ten_a', r: 'fbr_1', e: now + 60 });
    expect(signer.verify(token, now)).toEqual({ t: 'ten_a', r: 'fbr_1', e: now + 60 });
    expect(signer.verify(token, now + 60)).toBeNull();
    const [body, sig] = token.split('.');
    expect(signer.verify(`${body}.${sig!.slice(0, -1)}A`, now)).toBeNull();
    expect(signer.verify(`${body}.${sig}.x`, now)).toBeNull();
    expect(new FeedbackLinkSigner('another-synthetic-secret-0123456789abcdef').verify(token, now)).toBeNull();
    const forged = Buffer.from(JSON.stringify({ t: 'ten_b', r: 'fbr_1', e: now + 60 })).toString('base64url');
    expect(signer.verify(`${forged}.${sig}`, now)).toBeNull();
  });

  it('TEST-FBK-U02 the same request always gets the same link and message keys, so a retried job sends nothing new', () => {
    const exp = new Date((now + 3600) * 1000);
    const a = feedbackLinkFor(signer, 'https://crm.synthetic.example', 'ten_a', 'fbr_1', exp);
    const b = feedbackLinkFor(signer, 'https://crm.synthetic.example', 'ten_a', 'fbr_1', exp);
    expect(a).toEqual(b);
    expect(a.url).toBe(`https://crm.synthetic.example/feedback/${a.token}`);
    expect(feedbackTokenHash(a.token)).toMatch(/^[0-9a-f]{64}$/);
    expect(feedbackMessageKey('fbr_1', 'SMS')).toBe('feedback_fbr_1_SMS');
    expect(feedbackMessageKey('fbr_1', 'SMS')).not.toBe(feedbackMessageKey('fbr_1', 'EMAIL'));
  });

  it('TEST-FBK-U03 the link variable is redacted from the stored message, so staff cannot open the customer’s link', () => {
    const stored = SendEligibilityGuard.redactVariables({
      [FEEDBACK_LINK_VARIABLE]: 'https://x/feedback/t',
      customerName: 'Asha',
    });
    expect(stored).toEqual({ [FEEDBACK_LINK_VARIABLE]: '[REDACTED]', customerName: 'Asha' });
  });
});

describe('TEST-FBK-U the booking and the report', () => {
  const ev = (to: string, from = 'SANCTIONED', type = 'application.state_changed') => ({
    type,
    subject: { id: 'app_subject' },
    data: { applicationId: 'app_1', from, to },
  });

  it('TEST-FBK-U04 only an application becoming fully DISBURSED books a request', () => {
    expect(disbursedApplicationOf(ev('DISBURSED'))).toBe('app_1');
    expect(disbursedApplicationOf(ev('PARTIALLY_DISBURSED'))).toBeNull();
    expect(disbursedApplicationOf(ev('DISBURSED', 'DISBURSED'))).toBeNull();
    expect(disbursedApplicationOf(ev('DISBURSED', 'SANCTIONED', 'lender_case.state_changed'))).toBeNull();
    expect(
      disbursedApplicationOf({
        type: 'application.state_changed',
        subject: { id: 'app_2' },
        data: { to: 'DISBURSED' },
      }),
    ).toBe('app_2');
  });

  it('TEST-FBK-U05 average, promoters, passives, detractors and NPS come from the distribution', () => {
    const base: FeedbackReportRow = {
      key: 'k',
      label: 'k',
      sent: 10,
      responses: 0,
      average: null,
      distribution: [1, 0, 0, 0, 0, 0, 1, 1, 1, 2, 4],
      promoters: 0,
      passives: 0,
      detractors: 0,
      nps: null,
    };
    // 10 answers: 0, 6, 7, 8, 9, 9, 10 x4 = 0+6+7+8+18+40 = 79
    expect(finishRow(base)).toMatchObject({
      responses: 10,
      average: '7.9',
      promoters: 6,
      passives: 2,
      detractors: 2,
      nps: 40,
    });
    expect(finishRow({ ...base, distribution: Array(11).fill(0) })).toMatchObject({
      responses: 0,
      average: null,
      nps: null,
    });
  });
});

describe('TEST-FBK-U the request schemas', () => {
  it('TEST-FBK-U06 the answer is 0 to 10, and a comment carrying a PAN, Aadhaar or account number is refused', () => {
    expect(SubmitFeedbackSchema.safeParse({ score: 10 }).success).toBe(true);
    expect(SubmitFeedbackSchema.safeParse({ score: 11 }).success).toBe(false);
    expect(SubmitFeedbackSchema.safeParse({ score: -1 }).success).toBe(false);
    expect(SubmitFeedbackSchema.safeParse({ score: 7, comment: 'Good, but slow' }).success).toBe(true);
    for (const comment of ['pan ABCDE1234F', 'aadhaar 2345 6789 0123', 'a/c 501009876543'])
      expect(SubmitFeedbackSchema.safeParse({ score: 2, comment }).success, comment).toBe(false);
    expect(SubmitFeedbackSchema.safeParse({ score: 5, extra: 1 }).success).toBe(false);
  });

  it('TEST-FBK-U07 the link address is an origin only, and a decision names a complaint or a reason', () => {
    expect(
      UpdateFeedbackSettingsSchema.safeParse({ linkBaseUrl: 'https://crm.synthetic.example' }).success,
    ).toBe(true);
    expect(UpdateFeedbackSettingsSchema.safeParse({ linkBaseUrl: 'http://localhost:5173' }).success).toBe(
      true,
    );
    for (const bad of [
      'http://crm.synthetic.example',
      'https://crm.synthetic.example/x',
      'javascript:alert(1)',
    ])
      expect(UpdateFeedbackSettingsSchema.safeParse({ linkBaseUrl: bad }).success, bad).toBe(false);
    expect(
      ReviewFeedbackSchema.safeParse({ outcome: 'RAISED', complaintId: 'grv_01JABCDEFGHJKMNPQRSTVWXYZ0' })
        .success,
    ).toBe(true);
    expect(ReviewFeedbackSchema.safeParse({ outcome: 'RAISED' }).success).toBe(false);
    expect(ReviewFeedbackSchema.safeParse({ outcome: 'DISMISSED', reason: 'ok' }).success).toBe(false);
  });
});

// Migration 0177 static checks.
const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const M177 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000177_'))!;
const sql = readFileSync(path.join(MIGRATIONS, M177), 'utf8');
const verify = readFileSync(path.join(ROOT, 'tools/sql/0177/verify.sql'), 'utf8');
const rollback = readFileSync(path.join(ROOT, 'tools/sql/0177/rollback.sql'), 'utf8');
const TABLES = ['feedback_setting', 'feedback_request', 'feedback_response'];

describe('migration 0177 customer feedback (static)', () => {
  it('TEST-FBK-MIG-01 all three tables have RLS enabled and forced, a tenant policy, and a grant to dsa_app without delete', () => {
    for (const t of TABLES) {
      expect(sql, t).toMatch(new RegExp(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`));
      expect(sql, t).toMatch(new RegExp(`ALTER TABLE ${t} FORCE ROW LEVEL SECURITY`));
      expect(sql, t).toMatch(new RegExp(`GRANT SELECT, INSERT, UPDATE ON ${t} TO dsa_app`));
      expect(sql, t).not.toMatch(new RegExp(`GRANT[^;]*DELETE[^;]*${t}`, 'i'));
      expect(verify, t).toContain(t);
      expect(rollback, t).toContain(`DROP TABLE IF EXISTS app.${t}`);
    }
    expect(sql).toMatch(/tenant_id = app_tenant\(\)/);
  });

  it('TEST-FBK-MIG-02 one request per application, one answer per request, only a token hash, and a review only for a low score', () => {
    expect(sql).toMatch(/feedback_request_application_uq UNIQUE \(tenant_id, application_id\)/);
    expect(sql).toMatch(/feedback_response_request_uq UNIQUE \(tenant_id, request_id\)/);
    expect(sql).toMatch(
      /token_hash\s+text UNIQUE CHECK \(token_hash IS NULL OR token_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/,
    );
    expect(sql).toMatch(/\(review_state = 'NONE'\) = \(score > 6 OR comment IS NULL\)/);
    expect(sql).toMatch(/enabled\s+boolean NOT NULL DEFAULT false/);
    expect(sql).not.toMatch(/\btoken\s+text/);
    expect(rollback).toMatch(/RAISE EXCEPTION/);
  });
});
