// apps/web/src/features/sanctions/PostSanctionTab.spec.tsx — owner: Devyani (P4-10).
// This repo's web specs render with renderToString, which runs no effects and dispatches no clicks, so the logic
// the tab derives lives in post-sanction-view.ts and is tested directly. The component itself gets a render check.
import React from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PostSanctionTab } from './PostSanctionTab';
import type { OtcPddItem, SanctionCondition } from './post-sanction-api';
import { dueLabel, isActionable, overdueCount, statusColour } from './post-sanction-view';

const condition = (over: Partial<SanctionCondition> = {}): SanctionCondition => ({
  id: 'scnd_1',
  sanctionId: 'snc_1',
  text: 'PDC cheques within 15 days',
  status: 'OPEN',
  ownerUserId: null,
  dueDate: '2026-12-01',
  overdue: false,
  metAt: null,
  metBy: null,
  source: 'LETTER',
  lockVersion: 0,
  ...over,
});

const item = (over: Partial<OtcPddItem> = {}): OtcPddItem => ({
  id: 'opdd_1',
  sanctionId: 'snc_1',
  kind: 'PDD',
  description: 'Registered sale deed',
  status: 'PENDING',
  dueDate: '2027-01-15',
  overdue: false,
  documentId: null,
  receivedAt: null,
  receivedBy: null,
  lockVersion: 0,
  ...over,
});

describe('P4-10 post-sanction tab', () => {
  it('TEST-WEB-PSC-01 counts overdue rows from the server flag, never from the browser clock', () => {
    const data = {
      conditions: [condition({ overdue: true }), condition({ id: 'scnd_2' })],
      items: [item({ overdue: true }), item({ id: 'opdd_2' })],
    };
    expect(overdueCount(data)).toBe(2);
    // A due date in the past with overdue false stays uncounted: the server has the only say.
    expect(overdueCount({ conditions: [condition({ dueDate: '2020-01-01' })], items: [] })).toBe(0);
  });

  it('TEST-WEB-PSC-02 an overdue row reads as overdue in words, not only in colour', () => {
    expect(dueLabel(condition({ overdue: true }))).toBe('Due 2026-12-01 — overdue');
    expect(dueLabel(condition())).toBe('Due 2026-12-01');
    expect(dueLabel(condition({ dueDate: null }))).toBe('No due date');
  });

  it('TEST-WEB-PSC-03 overdue colours every row red, whatever its status says', () => {
    expect(statusColour('OPEN', true)).toBe('error');
    expect(statusColour('PENDING', false)).toBe('warning');
    expect(statusColour('MET', false)).toBe('success');
    expect(statusColour('RECEIVED', false)).toBe('success');
    expect(statusColour('WAIVED', false)).toBe('default');
  });

  it('TEST-WEB-PSC-04 only an open row is offered an action', () => {
    expect(isActionable('OPEN')).toBe(true);
    expect(isActionable('PENDING')).toBe(true);
    expect(isActionable('MET')).toBe(false);
    expect(isActionable('WAIVED')).toBe(false);
    expect(isActionable('RECEIVED')).toBe(false);
  });

  it('TEST-WEB-PSC-05 renders its loading state before the tab has loaded', () => {
    const html = renderToString(<PostSanctionTab sanctionId="snc_1" canEdit />);
    expect(html).toContain('sanctions.post-loading');
  });
});
