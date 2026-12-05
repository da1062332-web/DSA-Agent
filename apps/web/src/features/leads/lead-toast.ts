// The one confirmation the lead page gives after a state change (owner: Dev 5; MOD-LEAD). Re-test 2 2026-12-03, LEAD-09: Reopen
// showed a toast ("Lead status updated.") and a banner ("Lead lifecycle state updated successfully.") for one action. The page now
// raises only this toast, worded with the same state name as the chip at the top of the page.
import { sentenceCase } from './lead-labels';

/** "DISQUALIFIED" → "Lead moved to Disqualified."; "CONTACT_ATTEMPTED" → "Lead moved to Contact attempted." */
export function leadStateToast(state: string | null | undefined): string {
  return state ? `Lead moved to ${sentenceCase(state)}.` : 'Lead updated.';
}
