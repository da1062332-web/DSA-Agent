// Plain words for the status codes that use banking jargon. The stored codes are unchanged; only the text on screen differs.
export const STATUS_WORDS: Record<string, string> = {
  SANCTIONED: 'Approved',
  SANCTION_CANCELLED: 'Approval cancelled',
  SANCTION_EXPIRED: 'Approval expired',
  PARTIALLY_DISBURSED: 'Partly paid out',
  DISBURSED: 'Paid out',
  VOIDED: 'Cancelled',
  RECONCILED: 'Matched',
  WAIVED: 'Not needed',
};

/** For a status tag printed in capitals: the plain words when the code has them, otherwise the code itself. */
export const statusTag = (code: string): string => STATUS_WORDS[code]?.toUpperCase() ?? code;
