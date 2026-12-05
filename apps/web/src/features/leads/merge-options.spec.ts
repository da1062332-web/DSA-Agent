// P4-03 (Bhushan): the duplicate review dialog offers only a merge the API will accept. Keeping one lead merges the other away
// (T-LEAD-08), which the API refuses for a converted, disqualified, merged or archived lead.
import { describe, expect, it } from 'vitest';
import { mergeOptions } from './DuplicateReviewsPage';

describe('mergeOptions', () => {
  it('TEST-DDP-WEB-05 two open leads: either may be kept', () => {
    expect(mergeOptions({ id: 'a', state: 'NEW' }, { id: 'b', state: 'QUALIFIED' })).toEqual({
      keepable: ['a', 'b'],
      blocked: {},
    });
  });

  it('TEST-DDP-WEB-06 one closed lead: only the closed one may be kept, the open one is merged into it', () => {
    const r = mergeOptions({ id: 'a', state: 'CONVERTED' }, { id: 'b', state: 'IN_PROGRESS' });
    expect(r.keepable).toEqual(['a']);
    expect(r.blocked.b).toBe('The other lead is converted and cannot be merged away.');
  });

  it('TEST-DDP-WEB-07 converted and disqualified: no merge is possible', () => {
    const r = mergeOptions({ id: 'a', state: 'CONVERTED' }, { id: 'b', state: 'DISQUALIFIED' });
    expect(r.keepable).toEqual([]);
    expect(Object.keys(r.blocked).sort()).toEqual(['a', 'b']);
  });

  it('TEST-DDP-WEB-08 states not loaded yet: nothing may be kept and nothing is called blocked', () => {
    expect(mergeOptions({ id: 'a' }, { id: 'b' })).toEqual({ keepable: [], blocked: {} });
  });
});
