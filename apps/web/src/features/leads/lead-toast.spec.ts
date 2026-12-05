// Re-test 2 2026-12-03, LEAD-09: one action gives one message, worded with the state the page now shows.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { leadStateToast } from './lead-toast';

describe('lead state toast (LEAD-09)', () => {
  it('TEST-UI-LEAD-TOAST-01 names the new state the way the state chip does', () => {
    expect(leadStateToast('NEW')).toBe('Lead moved to New.');
    expect(leadStateToast('CONTACT_ATTEMPTED')).toBe('Lead moved to Contact attempted.');
    expect(leadStateToast('DISQUALIFIED')).toBe('Lead moved to Disqualified.');
  });

  it('TEST-UI-LEAD-TOAST-02 a missing state still confirms, without showing a code', () => {
    expect(leadStateToast(undefined)).toBe('Lead updated.');
    expect(leadStateToast('')).toBe('Lead updated.');
  });

  it('TEST-UI-LEAD-TOAST-03 the lead page raises its own toast on every write, so the shared one never adds a second message', () => {
    const page = readFileSync(path.join(import.meta.dirname, 'LeadDetail.tsx'), 'utf8');
    // meta.successMessage would make the query client raise a toast as well as the page's own (shell/queryClient.ts).
    expect(page).not.toMatch(/meta:\s*\{\s*successMessage/);
    const mutations = page.match(/useMutation\(\{/g) ?? [];
    const handled = page.match(/useMutation\(\{\s*meta:\s*\{\s*handled:\s*true\s*\}/g) ?? [];
    expect(mutations.length).toBeGreaterThan(0);
    expect(handled.length).toBe(mutations.length);
    expect(page).not.toContain('updated successfully');
  });
});
