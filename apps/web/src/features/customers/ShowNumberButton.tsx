// "Show number" on the customer page (owner: Bhushan; project owner's request 2026-12-15). No calling system is connected, so the person
// about to call reads the customer's primary mobile here and dials it from their own phone. The number comes from the audited reveal and
// is forgotten when the dialog closes; the page itself keeps showing the masked number.
import { Button } from '@mui/material';
import { useState } from 'react';
import { RevealNumberDialog } from '../leads/TelecallerActions';
import { revealCustomerPhone } from './api';

export function ShowNumberButton({ customerId, name }: { customerId: string; name: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="outlined"
        size="small"
        sx={{ mt: 0.5 }}
        onClick={() => setOpen(true)}
        data-testid="customer.show-number"
      >
        Show number
      </Button>
      <RevealNumberDialog
        id={customerId}
        name={name}
        open={open}
        reveal={() => revealCustomerPhone(customerId)}
        hint="Dial from your phone."
        onClose={() => setOpen(false)}
      />
    </>
  );
}
