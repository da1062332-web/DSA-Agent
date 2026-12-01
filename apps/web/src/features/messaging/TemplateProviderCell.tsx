// apps/web/src/features/messaging/TemplateProviderCell.tsx — P3-03. The "Provider approval" cell of the template list: the provider's approval of a
// WhatsApp template, its provider template id, why it was rejected, and (for someone who may manage templates) "Check approval status".
import { Box, Button, Chip, Typography } from '@mui/material';
import type { MessageTemplate } from '@dsa/contracts';
import {
  PROVIDER_STATUS_LABELS,
  canCheckProvider,
  providerStatusColor,
  providerStatusOf,
} from './whatsapp-template';

export interface TemplateProviderCellProps {
  template: MessageTemplate;
  /** The person may manage templates (message_template.manage). */
  canManage: boolean;
  onCheck: (template: MessageTemplate) => void;
}

export function TemplateProviderCell({ template: t, canManage, onCheck }: TemplateProviderCellProps) {
  const status = providerStatusOf(t);
  if (status === null) {
    return (
      <Box
        sx={{ color: 'text.secondary', fontSize: '0.85rem' }}
        data-testid={`messaging.template.provider.${t.id}`}
      >
        Not applicable
      </Box>
    );
  }
  return (
    <Box data-testid={`messaging.template.provider.${t.id}`}>
      <Chip
        size="small"
        label={PROVIDER_STATUS_LABELS[status]}
        color={providerStatusColor(status)}
        data-testid={`messaging.template.provider-status.${t.id}`}
      />
      {t.providerTemplateId && (
        <Typography variant="caption" display="block" sx={{ fontFamily: 'monospace' }}>
          {t.providerTemplateId}
        </Typography>
      )}
      {status === 'REJECTED' && t.providerStatusReason && (
        <Typography variant="caption" color="error" display="block">
          {t.providerStatusReason}
        </Typography>
      )}
      {canManage && canCheckProvider(t) && (
        <Button
          size="small"
          sx={{ mt: 0.5 }}
          onClick={() => onCheck(t)}
          data-testid={`messaging.template.check-status.${t.id}`}
        >
          Check approval status
        </Button>
      )}
    </Box>
  );
}
