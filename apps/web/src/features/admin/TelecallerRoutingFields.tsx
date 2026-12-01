// Telecaller routing on a work queue (owner: Bhushan; task P3-01, migration 0116). A queue that serves languages is a telecaller
// queue: new leads with one of its languages, and a pincode under one of its prefixes, go to its members round-robin. Prefixes are
// typed comma-separated ("411, 4120"); an empty list means every pincode. Prefixes need at least one language.
import { MenuItem, Stack, TextField } from '@mui/material';
import { PREFERRED_LANGUAGE_LABELS, PREFERRED_LANGUAGES, type PreferredLanguage } from '@dsa/contracts';

const PREFIX = /^[1-9][0-9]{0,5}$/;

/** "411, 4120 ,411" → { prefixes: ['411', '4120'], invalid: [] }; tokens that are not 1-6 digits (no leading 0) are reported. */
export function parsePrefixes(text: string): { prefixes: string[]; invalid: string[] } {
  const tokens = text
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  return {
    prefixes: [...new Set(tokens.filter((t) => PREFIX.test(t)))],
    invalid: tokens.filter((t) => !PREFIX.test(t)),
  };
}

/** The error to show, or null when the languages and prefixes can be saved. */
export function routingError(languages: string[], prefixText: string): string | null {
  const { prefixes, invalid } = parsePrefixes(prefixText);
  if (invalid.length)
    return `Not a pincode prefix: ${invalid.join(', ')} (1 to 6 digits, not starting with 0)`;
  if (prefixes.length > 0 && languages.length === 0) return 'Pick at least one language for pincode prefixes';
  return null;
}

export function TelecallerRoutingFields({
  languages,
  onLanguagesChange,
  prefixText,
  onPrefixTextChange,
  disabled,
}: {
  languages: string[];
  onLanguagesChange: (v: string[]) => void;
  prefixText: string;
  onPrefixTextChange: (v: string) => void;
  disabled?: boolean;
}) {
  const error = routingError(languages, prefixText);
  return (
    <Stack spacing={2}>
      <TextField
        select
        label="Telecaller languages"
        value={languages}
        onChange={(e) => {
          const v = e.target.value as unknown;
          onLanguagesChange(typeof v === 'string' ? v.split(',') : (v as string[]));
        }}
        SelectProps={{
          multiple: true,
          renderValue: (selected) =>
            (selected as string[])
              .map((c) => PREFERRED_LANGUAGE_LABELS[c as PreferredLanguage] ?? c)
              .join(', '),
        }}
        helperText="Leads whose preferred language is one of these are routed to this queue's members"
        disabled={disabled}
        inputProps={{ 'data-testid': 'admin.queue.languages' }}
      >
        {PREFERRED_LANGUAGES.map((code) => (
          <MenuItem key={code} value={code}>
            {PREFERRED_LANGUAGE_LABELS[code]}
          </MenuItem>
        ))}
      </TextField>
      <TextField
        label="Pincode prefixes"
        value={prefixText}
        onChange={(e) => onPrefixTextChange(e.target.value)}
        placeholder="e.g. 411, 412"
        error={!!error}
        helperText={error ?? 'Comma-separated; leave empty to cover every pincode'}
        disabled={disabled}
        inputProps={{ 'data-testid': 'admin.queue.pincode-prefixes' }}
      />
    </Stack>
  );
}
