// Final re-test of the manual test report (2026-12-03 10:20-10:40), two minor notes on the lead screens (owner: Dev 5).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { StatusBadge } from '../../ui';
import { sentenceCase } from './lead-labels';

const source = (file: string) => readFileSync(path.join(import.meta.dirname, file), 'utf8');

describe('final re-test 2026-12-03: lead list and lead page', () => {
  it('TEST-UI-LEAD-FINAL-01 LEAD-10 the list labels a state the way the filter and the lead page do ("Converted", not "CONVERTED")', () => {
    expect(source('LeadList.tsx')).toMatch(
      /<StatusBadge status=\{lead\.state\} label=\{sentenceCase\(lead\.state\)\} \/>/,
    );
    const html = renderToString(<StatusBadge status="CONVERTED" label={sentenceCase('CONVERTED')} />);
    expect(html).toContain('Converted');
    expect(html).not.toContain('CONVERTED');
  });

  it('TEST-UI-LEAD-FINAL-02 LEAD-09 a state change reads the task panel and the timeline again, so a cancelled task shows at once', () => {
    const page = source('LeadDetail.tsx');
    const transition = page.slice(
      page.indexOf('const transitionMutation'),
      page.indexOf('const assignMutation'),
    );
    expect(transition).toContain("invalidateQueries({ queryKey: ['tasks'] })");
    expect(transition).toContain("invalidateQueries({ queryKey: ['timeline', 'LEAD', id] })");
  });
});
