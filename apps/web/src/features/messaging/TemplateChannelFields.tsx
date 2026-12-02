// apps/web/src/features/messaging/TemplateChannelFields.tsx — P4-08. The fields a channel adds to the template editor: the DLT registration of an
// SMS template and the subject of an email. Controlled by the editor; the checks are in template-fields.ts.
import { Grid, TextField } from '@mui/material';
import type { ChannelFieldProblems, ChannelFieldValues } from './template-fields';

export interface TemplateChannelFieldsProps {
  values: ChannelFieldValues;
  problems: ChannelFieldProblems;
  onChange: (patch: Partial<Omit<ChannelFieldValues, 'channel'>>) => void;
}

export function TemplateChannelFields({ values, problems, onChange }: TemplateChannelFieldsProps) {
  if (values.channel === 'EMAIL') {
    return (
      <Grid item xs={12} data-testid="messaging.template.email-fields">
        <TextField
          label="Email subject"
          fullWidth
          value={values.subject}
          onChange={(e) => onChange({ subject: e.target.value })}
          error={!!problems.subject}
          helperText={
            problems.subject ??
            'One line, up to 200 characters. You can use {{variables}}. Left empty, the email says "An update about your loan enquiry".'
          }
          inputProps={{ 'data-testid': 'messaging.template.subject' }}
        />
      </Grid>
    );
  }
  if (values.channel === 'SMS') {
    return (
      <>
        <Grid item xs={12} sm={6} data-testid="messaging.template.sms-fields">
          <TextField
            label="DLT template id"
            fullWidth
            value={values.dltTemplateId}
            onChange={(e) => onChange({ dltTemplateId: e.target.value.replace(/\s/g, '') })}
            error={!!problems.dltTemplateId}
            helperText={
              problems.dltTemplateId ??
              "From the operator's DLT portal. In production an SMS cannot be sent without it. It can be added after the text is approved."
            }
            inputProps={{ 'data-testid': 'messaging.template.dlt-template-id' }}
          />
        </Grid>
        <Grid item xs={12} sm={6}>
          <TextField
            label="DLT entity id (optional)"
            fullWidth
            value={values.dltEntityId}
            onChange={(e) => onChange({ dltEntityId: e.target.value.replace(/\s/g, '') })}
            error={!!problems.dltEntityId}
            helperText={
              problems.dltEntityId ??
              'Your registered business (principal entity) id. The SMS connection holds the one that is used.'
            }
            inputProps={{ 'data-testid': 'messaging.template.dlt-entity-id' }}
          />
        </Grid>
      </>
    );
  }
  return null;
}
