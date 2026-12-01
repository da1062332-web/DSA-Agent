// apps/web/src/features/messaging/CampaignForm.tsx — P4-08. The form of a drip campaign: its name, stop switches and 1 to 7 steps (a delay, a
// channel, an approved template). What may be changed depends on the status of the campaign; the checks are in campaigns.ts.
import type { InputHTMLAttributes } from 'react';
import {
  Box,
  Button,
  FormControl,
  FormControlLabel,
  Grid,
  IconButton,
  InputLabel,
  MenuItem,
  Select,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import {
  MAX_DRIP_STEPS,
  MESSAGE_CHANNELS,
  type DripCampaignStatus,
  type MessageChannel,
  type MessageTemplate,
} from '@dsa/contracts';
import {
  DELAY_UNITS,
  approvedTemplateCodes,
  canChangeSteps,
  emptyStep,
  type CampaignForm as Form,
  type DelayUnit,
  type FormStep,
} from './campaigns';

export interface CampaignFormProps {
  form: Form;
  onChange: (form: Form) => void;
  templates: Pick<MessageTemplate, 'code' | 'channel' | 'language' | 'status'>[];
  /** A new campaign: its code can be typed. Otherwise the code is fixed. */
  creating: boolean;
  /** The status of the campaign being edited (a new one is a draft). */
  status: DripCampaignStatus;
  disabled?: boolean;
}

const switchInput = (testId: string) => ({ 'data-testid': testId }) as InputHTMLAttributes<HTMLInputElement>;

export function CampaignFormFields({
  form,
  onChange,
  templates,
  creating,
  status,
  disabled,
}: CampaignFormProps) {
  const stepsEditable = canChangeSteps(status);
  const setStep = (index: number, patch: Partial<FormStep>) =>
    onChange({ ...form, steps: form.steps.map((s, i) => (i === index ? { ...s, ...patch } : s)) });
  return (
    <Grid container spacing={2} data-testid="messaging.campaign.form">
      <Grid item xs={12} sm={5}>
        <TextField
          label="Code"
          fullWidth
          required
          disabled={!creating || disabled}
          value={form.code}
          onChange={(e) =>
            onChange({ ...form, code: e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, '') })
          }
          helperText={
            creating
              ? 'Lowercase letters, digits, ., _ or -. It cannot be changed later.'
              : 'The code cannot be changed.'
          }
          inputProps={{ 'data-testid': 'messaging.campaign.code' }}
        />
      </Grid>
      <Grid item xs={12} sm={7}>
        <TextField
          label="Name"
          fullWidth
          required
          disabled={disabled}
          value={form.name}
          onChange={(e) => onChange({ ...form, name: e.target.value })}
          inputProps={{ 'data-testid': 'messaging.campaign.name', maxLength: 120 }}
        />
      </Grid>
      <Grid item xs={12}>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          Starts when a new lead is created. It always stops when the customer opts out or withdraws consent.
        </Typography>
        <FormControlLabel
          control={
            <Switch
              checked={form.stopOnReply}
              disabled={disabled}
              onChange={(e) => onChange({ ...form, stopOnReply: e.target.checked })}
              inputProps={switchInput('messaging.campaign.stop-on-reply')}
            />
          }
          label="Stop when the customer replies on WhatsApp"
        />
        <FormControlLabel
          control={
            <Switch
              checked={form.stopOnStageChange}
              disabled={disabled}
              onChange={(e) => onChange({ ...form, stopOnStageChange: e.target.checked })}
              inputProps={switchInput('messaging.campaign.stop-on-stage')}
            />
          }
          label="Stop when the lead moves to another stage"
        />
        <Typography variant="caption" color="text.secondary" display="block">
          Replies to SMS and email are not read, so those steps stop only by consent, an opt-out or a stage
          change.
        </Typography>
      </Grid>

      <Grid item xs={12}>
        <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 1 }}>
          Steps (1 to {MAX_DRIP_STEPS}, all within 7 days)
        </Typography>
        {!stepsEditable && (
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ mb: 1 }}
            data-testid="messaging.campaign.steps-locked"
          >
            The steps cannot be changed once a campaign has started. Make a new campaign to change them.
          </Typography>
        )}
        {form.steps.map((step, index) => {
          const codes = approvedTemplateCodes(templates, step.channel);
          const choices =
            step.templateCode && !codes.includes(step.templateCode) ? [step.templateCode, ...codes] : codes;
          return (
            <Box
              key={index}
              sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap', mb: 1.5 }}
              data-testid={`messaging.campaign.step.${index + 1}`}
            >
              <Typography sx={{ width: 56, fontWeight: 600 }}>Step {index + 1}</Typography>
              <TextField
                size="small"
                label={index === 0 ? 'Wait after the lead is created' : 'Wait after the step before'}
                value={step.delayValue}
                disabled={!stepsEditable || disabled}
                onChange={(e) =>
                  setStep(index, { delayValue: e.target.value.replace(/\D/g, '').slice(0, 5) })
                }
                sx={{ width: 150 }}
                inputProps={{
                  inputMode: 'numeric',
                  'data-testid': `messaging.campaign.step-delay.${index + 1}`,
                }}
              />
              <FormControl size="small" sx={{ width: 110 }}>
                <InputLabel id={`unit-${index}`}>Unit</InputLabel>
                <Select
                  labelId={`unit-${index}`}
                  label="Unit"
                  value={step.delayUnit}
                  disabled={!stepsEditable || disabled}
                  onChange={(e) => setStep(index, { delayUnit: e.target.value as DelayUnit })}
                >
                  {DELAY_UNITS.map((u) => (
                    <MenuItem key={u.value} value={u.value}>
                      {u.label}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
              <FormControl size="small" sx={{ width: 130 }}>
                <InputLabel id={`channel-${index}`}>Channel</InputLabel>
                <Select
                  labelId={`channel-${index}`}
                  label="Channel"
                  value={step.channel}
                  disabled={!stepsEditable || disabled}
                  onChange={(e) =>
                    setStep(index, { channel: e.target.value as MessageChannel, templateCode: '' })
                  }
                >
                  {MESSAGE_CHANNELS.map((c) => (
                    <MenuItem key={c} value={c}>
                      {c}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
              <FormControl
                size="small"
                sx={{ minWidth: 220 }}
                error={!!step.templateCode && !codes.includes(step.templateCode)}
              >
                <InputLabel id={`template-${index}`}>Approved template</InputLabel>
                <Select
                  labelId={`template-${index}`}
                  label="Approved template"
                  value={step.templateCode}
                  disabled={!stepsEditable || disabled}
                  onChange={(e) => setStep(index, { templateCode: String(e.target.value) })}
                  data-testid={`messaging.campaign.step-template.${index + 1}`}
                >
                  {choices.length === 0 && (
                    <MenuItem value="" disabled>
                      No approved {step.channel} template yet
                    </MenuItem>
                  )}
                  {choices.map((code) => (
                    <MenuItem key={code} value={code}>
                      {code}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
              {stepsEditable && (
                <IconButton
                  size="small"
                  aria-label={`Remove step ${index + 1}`}
                  disabled={disabled || form.steps.length <= 1}
                  onClick={() => onChange({ ...form, steps: form.steps.filter((_, i) => i !== index) })}
                  data-testid={`messaging.campaign.step-remove.${index + 1}`}
                >
                  ✕
                </IconButton>
              )}
            </Box>
          );
        })}
        {stepsEditable && (
          <Button
            size="small"
            variant="outlined"
            disabled={disabled || form.steps.length >= MAX_DRIP_STEPS}
            onClick={() => onChange({ ...form, steps: [...form.steps, emptyStep()] })}
            data-testid="messaging.campaign.add-step"
          >
            Add a step
          </Button>
        )}
      </Grid>
    </Grid>
  );
}
