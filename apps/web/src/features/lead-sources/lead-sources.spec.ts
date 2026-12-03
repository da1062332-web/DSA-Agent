// P4-02 Settings > Lead sources and the lead score badge (owner: Bhushan). Synthetic values only.
import { DEFAULT_LEAD_FIELD_MAPPINGS } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { scoreReasonLines, scoreTone } from '../leads/LeadScoreBadge';
import type { ConnectorForm } from './api';
import { connectorFormProblems } from './LeadSourcesPage';

const form = (over: Partial<ConnectorForm> = {}): ConnectorForm => ({
  name: 'Facebook Pune PL',
  provider: 'JUSTDIAL',
  branchId: 'br_01JP402BRANCH000000000000A',
  productCategory: 'PL',
  campaign: null,
  noticeVersion: 'JD-2026-10',
  fieldMapping: DEFAULT_LEAD_FIELD_MAPPINGS.JUSTDIAL.map((m) => ({ ...m })),
  ...over,
});

describe('P4-02 lead-source form', () => {
  it('TEST-LSC-WEB-01 a complete form has no problems', () => {
    expect(connectorFormProblems(form(), true)).toEqual([]);
  });

  it('TEST-LSC-WEB-02 lists every problem instead of failing on the first', () => {
    const problems = connectorFormProblems(form({ name: 'ab', branchId: '', noticeVersion: '!' }), true);
    expect(problems).toHaveLength(3);
  });

  it('TEST-LSC-WEB-03 Facebook needs the pasted app secret only when creating', () => {
    const fb = form({
      provider: 'FACEBOOK',
      fieldMapping: DEFAULT_LEAD_FIELD_MAPPINGS.FACEBOOK.map((m) => ({ ...m })),
    });
    expect(connectorFormProblems(fb, true).join(' ')).toMatch(/app secret/);
    expect(connectorFormProblems({ ...fb, secret: 'synthetic_fb_app_secret_01' }, true)).toEqual([]);
    expect(connectorFormProblems(fb, false)).toEqual([]);
  });

  it('TEST-LSC-WEB-04 a mapping without mobile is refused; a name with a PAN-shaped value is refused', () => {
    const noMobile = form({
      fieldMapping: DEFAULT_LEAD_FIELD_MAPPINGS.JUSTDIAL.filter((m) => m.target !== 'mobile'),
    });
    expect(connectorFormProblems(noMobile, true).join(' ')).toMatch(/Field mapping/);
    expect(connectorFormProblems(form({ name: 'Leads ABCDE1234F' }), true).join(' ')).toMatch(/identity/);
  });
});

describe('P4-02 lead score badge', () => {
  it('TEST-LSC-WEB-05 tones: 70 and above hot, 40 to 69 warm, below 40 cold', () => {
    expect([scoreTone(72), scoreTone(70), scoreTone(69), scoreTone(40), scoreTone(39)]).toEqual([
      'success',
      'success',
      'warning',
      'warning',
      'default',
    ]);
  });

  it('TEST-LSC-WEB-06 reasons read as signed points with their label', () => {
    expect(
      scoreReasonLines([
        { code: 'SOURCE', points: 15, label: 'Source: Facebook' },
        { code: 'NO_ANSWER', points: -10, label: 'Not reached after 3 calls' },
      ]),
    ).toEqual(['+15 Source: Facebook', '-10 Not reached after 3 calls']);
    expect(scoreReasonLines(undefined)).toEqual([]);
  });
});
