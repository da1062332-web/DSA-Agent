// apps/web/src/features/rules/error-text.ts — owner: Developer 6. The rule screens' error text.
import { ApiError, errorText } from '../../api/client';

// The fields freeTextNoS3 guards on rule requests (packages/contracts/src/rules.ts). The API reports its refusal as CUSTOM.
const FREE_TEXT_FIELD =
  /(?:^|\.)(?:name|description|explanation|changeReason|comment|reason|suspendReason|output|defaultOutput|value|uid|field|input|expectedOutput|scope|facts)$/;

export function ruleErrorText(err: unknown): string {
  if (
    err instanceof ApiError &&
    err.details.some((d) => d.issue === 'CUSTOM' && FREE_TEXT_FIELD.test(d.field ?? ''))
  ) {
    return 'Leave out PAN, Aadhaar, account numbers and dates of birth.';
  }
  return errorText(err);
}
