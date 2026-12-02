// apps/web/src/features/messaging/TemplatePreview.tsx — P4-08. The message as a customer would read it, filled with made-up sample data, with the
// email subject, the SMS length, and what is known about a stage message. Nothing here is sent anywhere.
import { Alert, Box, Paper, Typography } from '@mui/material';
import type { MessageChannel } from '@dsa/contracts';
import { placeholdersIn, previewBody, previewSubject, smsSize, stageHint } from './template-fields';

export interface TemplatePreviewProps {
  channel: MessageChannel;
  code: string;
  body: string;
  subject: string;
}

export function TemplatePreview({ channel, code, body, subject }: TemplatePreviewProps) {
  const text = previewBody(body);
  const size = channel === 'SMS' ? smsSize(text) : null;
  const hint = stageHint(code, placeholdersIn(`${subject} ${body}`));
  return (
    <Box data-testid="messaging.template.preview-panel">
      <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 1 }}>
        Preview with sample data
      </Typography>
      {hint && (
        <Alert
          severity={hint.unfillable.length > 0 ? 'warning' : 'info'}
          sx={{ mb: 1.5 }}
          data-testid="messaging.template.stage-hint"
        >
          This is sent automatically when {hint.moment}, to a customer who has given consent, on this channel,
          once the tenant's stage messages are switched on and this template is approved.
          {hint.unfillable.length > 0 && (
            <>
              {' '}
              The system cannot fill <strong>{hint.unfillable.map((n) => `{{${n}}}`).join(', ')}</strong> for
              this message, so it would be skipped rather than sent half empty. Use only: customerName,
              companyName, applicationId, lenderName, loanAmount.
            </>
          )}
        </Alert>
      )}
      <Paper variant="outlined" sx={{ p: 2, bgcolor: '#f8fafc', borderRadius: 1.5 }}>
        {channel === 'EMAIL' && (
          <Typography
            variant="body2"
            sx={{ fontWeight: 700, mb: 1 }}
            data-testid="messaging.template.preview-subject"
          >
            {`Subject: ${previewSubject(subject)}`}
          </Typography>
        )}
        <Typography
          variant="body2"
          sx={{ whiteSpace: 'pre-wrap', fontFamily: 'monospace' }}
          data-testid="messaging.template.preview"
        >
          {text}
        </Typography>
      </Paper>
      {size && (
        <Typography
          variant="caption"
          color="text.secondary"
          display="block"
          sx={{ mt: 0.5 }}
          data-testid="messaging.template.sms-size"
        >
          {size.chars} characters, about {size.parts} SMS
          {size.unicode ? ' (a character outside the basic set makes each SMS shorter)' : ''}. The real text
          must match the one registered on DLT.
        </Typography>
      )}
      <Typography variant="caption" color="text.secondary" display="block">
        Sample values are made up. Variables with no sample are shown in [brackets].
      </Typography>
    </Box>
  );
}
