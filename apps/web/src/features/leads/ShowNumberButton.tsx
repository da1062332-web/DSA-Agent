// "Show number" in the lead page's Calls panel (owner: Bhushan; project owner's request 2026-12-15). No calling system is connected, so the
// agent reads the lead's number here and dials it from their own phone. The number comes from the audited reveal (API-LEAD-017) and is
// forgotten when the dialog closes. Logging the outcome stays with the Call button at the top of the page.
import { Button } from '@mui/material';
import { useState } from 'react';
import { CallLeadDialog } from './TelecallerActions';
import type { LeadResource } from './types';

export function ShowNumberButton({ lead }: { lead: LeadResource }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="contained" size="small" onClick={() => setOpen(true)} data-testid="leads.show-number">
        Show number
      </Button>
      <CallLeadDialog lead={lead} open={open} onClose={() => setOpen(false)} />
    </>
  );
}
