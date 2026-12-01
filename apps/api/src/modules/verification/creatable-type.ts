// apps/api/src/modules/verification/creatable-type.ts — P0-04
// A DSA does not run residence, office or employment field checks (the lender's agency does), so those three types can no
// longer be created. Old records of those types are still read, listed, updated and completed. The generic zod error handler
// never names the rejected value, so the create route calls this first to answer with a 422 that names the type.
import { AppError, CREATABLE_VERIFICATION_TYPES, VERIFICATION_TYPES } from '@dsa/contracts';

const KNOWN: readonly string[] = VERIFICATION_TYPES;
const CREATABLE: readonly string[] = CREATABLE_VERIFICATION_TYPES;

/**
 * Throws 422 VALIDATION_ERROR when the request asks for a known type that can no longer be created. Anything else (a
 * creatable type, a missing value, a value that is not a verification type at all) is left to the zod schema, which keeps
 * its usual answer. The value echoed in the message is always a member of the fixed list, never free text.
 */
export function assertCreatableVerificationType(body: unknown): void {
  if (typeof body !== 'object' || body === null) return;
  const requested = (body as { verificationType?: unknown }).verificationType;
  if (typeof requested !== 'string') return;
  if (!KNOWN.includes(requested) || CREATABLE.includes(requested)) return;
  throw AppError.of(
    'VALIDATION_ERROR',
    `Verification type ${requested} can no longer be created. Allowed types: ${CREATABLE.join(', ')}.`,
    [{ field: 'verificationType', issue: 'NOT_CREATABLE' }],
  );
}
