// apps/api/src/modules/integrations/fraud/service.ts — owner: Prathamesh (P4-16). The fraud and risk check of an application, and the negative list.
//
// A check, in order: read the application (scoped by the kernel), compare its identifying keys with other applications of the last 30 days, with the
// negative list, and its name with the latest provider KYC; ask the tenant's fraud vendor when one is connected and the customer has consented; put the
// parts together (rules.ts) and, when the result is HIGH, put the application on hold with the reason through the application module's own hold. A vendor
// that did not answer is recorded as such and is never a pass. Everything is written in the caller's transaction, with its audit event and its outbox
// event, and nothing identifying is ever stored: a check holds a band, fixed sentences and counts.
//
// An override lifts a hold a check put and nothing else: it needs fraud.override, a reason, the version of the check, and it is for the latest check of
// the application only. A later check with the very same hits as an overridden one is not held again; a new hit holds it again.
import {
  AppError,
  FRAUD_LOOKBACK_DAYS,
  type ApplicationHoldPort,
  type AuditPort,
  type ConsentPort,
  type CreateNegativeListEntryInput,
  type FraudSubjectPort,
  type FraudVendorPort,
  type IdGenerator,
  type OutboxPort,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { sql } from 'kysely';
import type { ApiDeps } from '../../types';
import { employerKey, negativeListKey, type NegativeListKey } from './keys';
import {
  NOT_ASKED,
  combine,
  evaluateInternal,
  hitSignature,
  holdReason,
  vendorPart,
  type VendorPart,
} from './rules';
import {
  checkHits,
  deactivateEntry,
  findCheck,
  findEntry,
  findEntryByKey,
  insertCheck,
  insertEntry,
  latestCheck,
  latestOverriddenCheck,
  matchNegativeKinds,
  reactivateEntry,
  recordOverride,
  type FraudCheckRow,
  type NegativeListRow,
} from './store';

/** The consent that lets a fraud vendor be asked: a live VERIFICATION_CHECK consent with this target. Assumed convention: see docs/FRAUD_CHECK_SETUP.md. */
export const FRAUD_CONSENT_TARGET = 'FRAUD_CHECK';
export const FRAUD_ACTOR = 'SYSTEM:fraud-check';
const DAY_MS = 86_400_000;

export interface FraudServiceDeps {
  subjects: FraudSubjectPort;
  holds: ApplicationHoldPort;
  vendor?: FraudVendorPort;
  consent?: ConsentPort;
  audit: AuditPort;
  outbox: OutboxPort;
  ids: IdGenerator;
}

/** The identity the stage job and its retries act as: it reads any application of the tenant and holds nobody to account but the check itself. */
export const fraudContext = (tenantId: string, correlationId: string): RequestContext => ({
  principal: {
    kind: 'SERVICE',
    id: FRAUD_ACTOR,
    tenantId,
    primaryBranchId: null,
    managedTeamMemberIds: [],
    queueIds: [],
    grants: [{ code: 'fraud.read', scope: 'TENANT', branchIds: [] }],
    authTime: null,
  },
  correlationId,
  now: new Date(),
});

export interface CheckOutcome {
  row: FraudCheckRow;
  /** The vendor is connected, did not answer, and trying again can help. */
  retryVendor: boolean;
}

/** Runs one fraud check of an application and records it. The caller has a transaction and has already decided that the caller may ask. */
export async function runFraudCheck(
  deps: FraudServiceDeps,
  tx: Tx,
  ctx: RequestContext,
  input: { applicationId: string; trigger: 'MANUAL' | 'STAGE' | 'RETRY' },
): Promise<CheckOutcome> {
  const tenantId = ctx.principal.tenantId as string;
  const subject = await deps.subjects.getSubject(tx, ctx, input.applicationId, 'fraud.read');
  // One check of an application at a time: a second request waits here, then reads the first one's override or hold. Released when the transaction ends.
  await sql`select pg_advisory_xact_lock(hashtextextended(${`fraud_check:${tenantId}:${subject.applicationId}`}, 0))`.execute(
    tx,
  );

  // 1. The internal checks.
  const since = new Date(ctx.now.getTime() - FRAUD_LOOKBACK_DAYS * DAY_MS);
  const keys = await deps.subjects.identityKeys(tx, ctx, subject);
  const keyMatches = await deps.subjects.sharedKeyMatches(tx, ctx, subject, since);
  const kyc = await deps.subjects.latestKycName(tx, ctx, subject);
  const employers = keys.employerNames
    .map((n) => employerKey(tenantId, n))
    .filter((k): k is Buffer => k !== null)
    .map((k) => k.toString('hex'));
  const negativeKinds = await matchNegativeKinds(tx, tenantId, {
    MOBILE: keys.mobile,
    EMAIL: keys.email,
    PAN: keys.pan,
    EMPLOYER: employers,
  });
  const internal = evaluateInternal({
    keyMatches,
    negativeKinds,
    kycName: kyc ? { score: kyc.score, checkType: kyc.checkType } : null,
  });

  // 2. The fraud vendor, when the tenant has one and the customer has said it may be asked.
  let part: VendorPart = NOT_ASKED('NOT_CONFIGURED');
  if (deps.vendor && (await deps.vendor.isConfigured(tx, ctx))) {
    const consent = deps.consent
      ? await deps.consent.findActive(tx, {
          customerId: subject.customerId,
          purpose: 'VERIFICATION_CHECK',
          purposeTarget: FRAUD_CONSENT_TARGET,
        })
      : null;
    if (!consent) {
      part = NOT_ASKED('NO_CONSENT');
    } else {
      const contact = await deps.subjects.vendorContact(tx, ctx, subject);
      part = vendorPart(
        await deps.vendor.check(tx, ctx, {
          applicationRef: subject.applicationId,
          customerName: subject.customerName,
          mobile: contact.mobile,
          email: contact.email,
          pincode: contact.pincode,
          productCategory: subject.productCategory,
          requestedAmount: subject.requestedAmount,
          correlationId: ctx.correlationId,
        }),
      );
    }
  }

  // 3. The verdict, and what is done about a HIGH one.
  const verdict = combine(internal, part);
  const signature = hitSignature(verdict.hits);
  let holdApplied = false;
  let suppressedBy: string | null = null;
  let holdOutcome: string | null = null;
  if (verdict.band === 'HIGH') {
    const overridden = await latestOverriddenCheck(tx, tenantId, subject.applicationId);
    if (overridden && overridden.signature === signature) {
      suppressedBy = overridden.id;
    } else {
      holdOutcome = await deps.holds.placeHold(tx, ctx, subject.applicationId, holdReason(verdict.hits));
      holdApplied = holdOutcome === 'HELD';
    }
  }

  const row = await insertCheck(tx, {
    id: deps.ids.next('frc'),
    tenantId,
    applicationId: subject.applicationId,
    customerId: subject.customerId,
    trigger: input.trigger,
    status: verdict.status,
    band: verdict.band,
    internalBand: verdict.internalBand,
    vendorStatus: part.status,
    vendorProvider: part.provider,
    vendorBand: part.band,
    vendorReference: part.reference,
    hits: verdict.hits,
    signature,
    holdApplied,
    suppressedByCheckId: suppressedBy,
    checkedAt: ctx.now,
    userId: ctx.principal.id,
  });
  await deps.audit.record(tx, ctx, {
    action: 'fraud_check.completed',
    entityType: 'LOAN_APPLICATION',
    entityId: subject.applicationId,
    after: {
      checkId: row.id,
      trigger: input.trigger,
      status: verdict.status,
      band: verdict.band,
      internalBand: verdict.internalBand,
      vendorStatus: part.status,
      hits: verdict.hits.map((h) => ({ code: h.code, severity: h.severity, count: h.count ?? null })),
      holdApplied,
      holdOutcome,
      suppressedByCheckId: suppressedBy,
    },
    permissionUsed: 'fraud.read',
  });
  await deps.outbox.emit(tx, ctx, {
    type: 'fraud_check.completed',
    subject: { type: 'LOAN_APPLICATION', id: subject.applicationId },
    data: {
      applicationId: subject.applicationId,
      checkId: row.id,
      band: verdict.band,
      status: verdict.status,
      holdApplied,
    },
  });
  return { row, retryVendor: part.failed && part.retryable };
}

/** Records the override of a HIGH check and lifts the hold that check put, when it is still the hold. The caller holds fraud.override. */
export async function overrideFraudCheck(
  deps: FraudServiceDeps,
  tx: Tx,
  ctx: RequestContext,
  input: { applicationId: string; checkId: string; version: number; reason: string },
): Promise<{ row: FraudCheckRow; holdReleased: boolean }> {
  const tenantId = ctx.principal.tenantId as string;
  const subject = await deps.subjects.getSubject(tx, ctx, input.applicationId, 'fraud.override');
  await sql`select pg_advisory_xact_lock(hashtextextended(${`fraud_check:${tenantId}:${subject.applicationId}`}, 0))`.execute(
    tx,
  );
  const check = await findCheck(tx, tenantId, subject.applicationId, input.checkId, true);
  if (!check) throw AppError.of('NOT_FOUND', 'Fraud check not found.');
  if (check.overridden_at)
    throw AppError.of('INVALID_STATE', 'This fraud check has already been overridden.');
  if (check.band !== 'HIGH')
    throw AppError.of('INVALID_STATE', 'Only a HIGH fraud result can be overridden.');
  const latest = await latestCheck(tx, tenantId, subject.applicationId);
  if (!latest || latest.id !== check.id) {
    throw AppError.of(
      'INVALID_STATE',
      'Only the latest fraud check of an application can be overridden. Run the check again.',
    );
  }
  if (check.lock_version !== input.version) {
    throw AppError.of(
      'VERSION_CONFLICT',
      `Version conflict: expected ${check.lock_version}, got ${input.version}.`,
    );
  }
  const row = await recordOverride(
    tx,
    tenantId,
    check.id,
    input.version,
    input.reason,
    ctx.principal.id,
    ctx.now,
  );
  if (!row)
    throw AppError.of(
      'VERSION_CONFLICT',
      'The fraud check was changed by someone else. Reload and try again.',
    );

  let holdReleased = false;
  if (check.hold_applied) {
    holdReleased =
      (await deps.holds.releaseHold(tx, ctx, subject.applicationId, holdReason(checkHits(check)))) ===
      'RELEASED';
  }
  await deps.audit.record(tx, ctx, {
    action: 'fraud_check.overridden',
    entityType: 'LOAN_APPLICATION',
    entityId: subject.applicationId,
    before: { checkId: check.id, band: check.band, holdApplied: check.hold_applied },
    after: { checkId: check.id, overridden: true, holdReleased },
    reason: input.reason,
    permissionUsed: 'fraud.override',
  });
  await deps.outbox.emit(tx, ctx, {
    type: 'fraud_check.overridden',
    subject: { type: 'LOAN_APPLICATION', id: subject.applicationId },
    data: { applicationId: subject.applicationId, checkId: check.id, holdReleased },
  });
  return { row, holdReleased };
}

// ---- The negative list --------------------------------------------------------------------------------------------------------------------------

/** Adds an entry, or switches a switched-off one on again. An entry that is already active is a conflict (409), not a second row. */
export async function addNegativeEntry(
  deps: Pick<FraudServiceDeps, 'audit' | 'ids'>,
  tx: Tx,
  ctx: RequestContext,
  input: CreateNegativeListEntryInput,
  /** The key and hint when the caller has already made them (the route does, so the idempotency record holds a keyed hash and never the value). */
  precomputed?: NegativeListKey,
): Promise<{ row: NegativeListRow; created: boolean }> {
  const tenantId = ctx.principal.tenantId as string;
  // The value becomes a keyed hash and a masked form here, and is not used again.
  const { key, hint } = precomputed ?? negativeListKey(tenantId, input.kind, input.value);
  await sql`select pg_advisory_xact_lock(hashtextextended(${`negative_list:${tenantId}:${input.kind}:${key.toString('hex')}`}, 0))`.execute(
    tx,
  );
  const existing = await findEntryByKey(tx, tenantId, input.kind, key);
  let row: NegativeListRow;
  let created = true;
  if (existing) {
    if (existing.active)
      throw AppError.of('INVALID_STATE', 'This is already on the negative list.', [
        { field: 'value', issue: 'ALREADY_LISTED' },
      ]);
    row = await reactivateEntry(tx, tenantId, existing.id, input.reason, ctx.principal.id);
    created = false;
  } else {
    row = await insertEntry(tx, {
      id: deps.ids.next('nlt'),
      tenantId,
      kind: input.kind,
      key,
      hint,
      reason: input.reason,
      userId: ctx.principal.id,
    });
  }
  await deps.audit.record(tx, ctx, {
    action: created ? 'negative_list.added' : 'negative_list.reactivated',
    entityType: 'NEGATIVE_LIST',
    entityId: row.id,
    after: { entryId: row.id, kind: row.kind, displayHint: row.display_hint },
    reason: input.reason,
    permissionUsed: 'fraud.override',
  });
  return { row, created };
}

export async function deactivateNegativeEntry(
  deps: Pick<FraudServiceDeps, 'audit'>,
  tx: Tx,
  ctx: RequestContext,
  input: { id: string; version: number; reason: string },
): Promise<NegativeListRow> {
  const tenantId = ctx.principal.tenantId as string;
  const existing = await findEntry(tx, tenantId, input.id);
  if (!existing) throw AppError.of('NOT_FOUND', 'Negative-list entry not found.');
  if (!existing.active) throw AppError.of('INVALID_STATE', 'This entry is already switched off.');
  if (existing.lock_version !== input.version) {
    throw AppError.of(
      'VERSION_CONFLICT',
      `Version conflict: expected ${existing.lock_version}, got ${input.version}.`,
    );
  }
  const row = await deactivateEntry(
    tx,
    tenantId,
    input.id,
    input.version,
    input.reason,
    ctx.principal.id,
    ctx.now,
  );
  if (!row)
    throw AppError.of('VERSION_CONFLICT', 'The entry was changed by someone else. Reload and try again.');
  await deps.audit.record(tx, ctx, {
    action: 'negative_list.deactivated',
    entityType: 'NEGATIVE_LIST',
    entityId: row.id,
    before: { active: true },
    after: { active: false, kind: row.kind, displayHint: row.display_hint },
    reason: input.reason,
    permissionUsed: 'fraud.override',
  });
  return row;
}

/** The ports a fraud check needs, from the server's dependencies. A server without them refuses the check (503) instead of pretending it ran. */
export function fraudDeps(deps: ApiDeps): FraudServiceDeps {
  if (!deps.fraudSubjectPort || !deps.applicationHoldPort || !deps.outboxPort) {
    throw AppError.of('DEPENDENCY_UNAVAILABLE', 'The fraud check is not available on this server.');
  }
  return {
    subjects: deps.fraudSubjectPort,
    holds: deps.applicationHoldPort,
    ...(deps.fraudVendorPort ? { vendor: deps.fraudVendorPort } : {}),
    ...(deps.consentPort ? { consent: deps.consentPort } : {}),
    audit: deps.audit,
    outbox: deps.outboxPort,
    ids: deps.ids,
  };
}
