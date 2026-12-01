// apps/api/src/modules/crm/messaging/inbound-text.ts — owner: Prathamesh (P3-03, guest work in the messaging lane)
// What is done with the text of a customer's WhatsApp reply. It is personal data: a customer can type a PAN, an Aadhaar number, a bank
// account or a date of birth into a reply. So the raw text is read here and nowhere else: it is checked for an opt-out word, then redacted,
// and only the redacted copy is ever stored. Nothing here logs.
import { S3_FREE_TEXT_PATTERNS } from '@dsa/contracts';

/** The most characters of a reply that are stored (the database CHECK says the same). */
export const MAX_REPLY_CHARS = 1000;

export const REDACTED = '[REDACTED]';

// The patterns are the ones in packages/contracts/src/s3-text.ts, made global here only so every occurrence is replaced. This file holds no
// copy of a pattern (TEST-SECRETS-06): `source` and `flags` are read from the one definition.
const GLOBAL_PATTERNS: readonly RegExp[] = S3_FREE_TEXT_PATTERNS.map(
  (p) => new RegExp(p.source, p.flags.includes('g') ? p.flags : `${p.flags}g`),
);

/**
 * The reply with every PAN, Aadhaar number, 9 to 18 digit number (a bank account, a long phone number) and "date of birth: ..." replaced by
 * [REDACTED], control characters removed and the length capped. Redaction comes before the cap, so a number cut in half by the cap is never
 * left half visible.
 */
export function redactInboundText(text: string): string {
  // Control characters other than tab, line feed and carriage return are dropped.
  let out = Array.from(text)
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return !(code <= 8 || code === 11 || code === 12 || (code >= 14 && code <= 31) || code === 127);
    })
    .join('');
  for (const pattern of GLOBAL_PATTERNS) out = out.replace(pattern, REDACTED);
  out = out.trim();
  return out.length > MAX_REPLY_CHARS ? out.slice(0, MAX_REPLY_CHARS) : out;
}

/**
 * The words that mean "stop messaging me". They are the ones Twilio itself treats as an opt-out (STOP, STOPALL, UNSUBSCRIBE, CANCEL, END,
 * QUIT). The whole reply must be one of them, ignoring case, spaces and punctuation: "please stop calling about the loan" is not an opt-out
 * (a person reads that one), "Stop." and "S T O P" are.
 */
const OPT_OUT_WORDS: ReadonlySet<string> = new Set([
  'STOP',
  'STOPALL',
  'UNSUBSCRIBE',
  'CANCEL',
  'END',
  'QUIT',
]);

export function isOptOutText(text: string): boolean {
  return OPT_OUT_WORDS.has(text.toUpperCase().replace(/[^A-Z]/g, ''));
}
