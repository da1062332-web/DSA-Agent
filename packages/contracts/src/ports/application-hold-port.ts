// packages/contracts/src/ports/application-hold-port.ts — owner: Prathamesh (MOD-APP provides; added 2026-12-01, additive, Contracts section 15,
// P4-16). Lets the fraud check put an application on hold, and lift only the hold it put, through the application module's own hold (the columns
// on_hold, hold_reason and hold_until of loan_application). The fraud module never writes an application row.
//
// The hold keeps the application's status; it only tells operations that work is paused, and why. Both methods run in the caller's transaction, lock
// the application row, write the hold with the application's own version bump and audit it (`application.hold_set`, `application.hold_cleared`).
import type { RequestContext, Tx } from '../kernel';

export type PlaceHoldOutcome =
  /** The hold was put on by this call. */
  | 'HELD'
  /** Someone already holds the application: their hold and its reason are left as they are. */
  | 'ALREADY_HELD'
  /** The application is closed, rejected, withdrawn or cancelled: a hold would mean nothing. */
  | 'NOT_HOLDABLE'
  | 'NOT_FOUND';

export type ReleaseHoldOutcome =
  | 'RELEASED'
  | 'NOT_HELD'
  /** The application is held, but for another reason than the one named: it is not lifted. */
  | 'HOLD_CHANGED'
  | 'NOT_FOUND';

export interface ApplicationHoldPort {
  placeHold(tx: Tx, ctx: RequestContext, applicationId: string, reason: string): Promise<PlaceHoldOutcome>;
  /** Lifts the hold only when its reason is exactly `expectedReason`, so a hold a person set for another reason is never cleared by a fraud override. */
  releaseHold(
    tx: Tx,
    ctx: RequestContext,
    applicationId: string,
    expectedReason: string,
  ): Promise<ReleaseHoldOutcome>;
}
