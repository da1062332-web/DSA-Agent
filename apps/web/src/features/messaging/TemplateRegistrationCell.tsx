// apps/web/src/features/messaging/TemplateRegistrationCell.tsx — P4-08. The "Registration" cell of the template list: for an SMS template its DLT
// template id (or that it has none, which stops it being sent in production); for an email template its subject.
import { Box, Chip, Typography } from '@mui/material';
import type { MessageTemplate } from '@dsa/contracts';
import { registrationOf } from './template-fields';

export function TemplateRegistrationCell({ template: t }: { template: MessageTemplate }) {
  const view = registrationOf(t);
  const testId = `messaging.template.registration.${t.id}`;
  switch (view.kind) {
    case 'NOT_APPLICABLE':
      return (
        <Box sx={{ color: 'text.secondary', fontSize: '0.85rem' }} data-testid={testId}>
          Not applicable
        </Box>
      );
    case 'DLT_REGISTERED':
      return (
        <Box data-testid={testId}>
          <Chip size="small" color="success" label="DLT registered" />
          <Typography variant="caption" display="block" sx={{ fontFamily: 'monospace' }}>
            {view.dltTemplateId}
          </Typography>
        </Box>
      );
    case 'DLT_MISSING':
      return (
        <Box data-testid={testId}>
          <Chip size="small" color="warning" label="No DLT id" />
          <Typography variant="caption" color="text.secondary" display="block">
            Cannot be sent in production
          </Typography>
        </Box>
      );
    case 'SUBJECT':
      return (
        <Box data-testid={testId} sx={{ fontSize: '0.85rem' }}>
          {view.subject ? view.subject : <Box sx={{ color: 'text.secondary' }}>Default subject</Box>}
        </Box>
      );
  }
}
