// apps/api/src/modules/integrations/lender-email/store.ts — task F-05 (Prathamesh's lane, built by Dipanshu). The inbox secret, the rows and
// their API shapes, and the one place an email's status is applied to a case. The case itself is never read or written here: the lookup and
// the move go through LenderCaseStatusPort, so an email moves a case down exactly the path a person's click takes (permission, branch scope,
// legal transitions, audit and outbox events), with status source EMAIL_PARSED.
import crypto from 'node:crypto';
import {
  AppError,
  type InboundLenderEmail,
  type LenderCaseStatus,
  type LenderEmailInbox,
  type LenderEmailOutcome,
  type LenderEmailRule,
  type LenderEmailStatus,
  type DeclineReasonCode,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { sql } from 'kysely';
import type { ApiDeps } from '../../types';
import type { EmailRule } from './parse';

/** inbound_webhook.provider for a lender's email (lower case: the table's own rule). */
export const LENDER_EMAIL_PROVIDER = 'lender-email';
export const LENDER_EMAIL_ACTOR = 'SYSTEM:lender-email';
export const inboundPathOf = (pathId: string) => `/public/v1/lender-email/inbound/${pathId}`;

// ---- the inbox secret ---------------------------------------------------------------------------------------------------------------

const sealKey = (deploymentSecret: string) =>
  crypto.createHmac('sha256', deploymentSecret).update('dsa:lender-email-secrets:v1').digest();

export function sealInboxSecret(plain: string, deploymentSecret: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', sealKey(deploymentSecret), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), enc]).toString('base64');
}

export function openInboxSecret(sealed: string, deploymentSecret: string): string {
  const raw = Buffer.from(sealed, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', sealKey(deploymentSecret), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}

export const newInboxSecret = () => `lem_${crypto.randomBytes(24).toString('hex')}`;
export const newInboxPathId = () => `le_${crypto.randomBytes(24).toString('base64url')}`;

export function deploymentSecretOf(deps: Pick<ApiDeps, 'documentLinkSecret'>): string {
  const s = deps.documentLinkSecret;
  if (!s || s.length < 32)
    throw AppError.of('DEPENDENCY_UNAVAILABLE', 'Inbound email secrets cannot be stored in this deployment.');
  return s;
}

/** v1=HMAC-SHA256(secret, timestamp + '.' + raw body), compared in constant time. */
export function verifyEmailSignature(
  secret: string,
  timestamp: string,
  raw: Buffer,
  signature: string,
): boolean {
  const expected = Buffer.from(
    `v1=${crypto.createHmac('sha256', secret).update(`${timestamp}.`).update(raw).digest('hex')}`,
  );
  const given = Buffer.from(signature);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

// ---- rows ---------------------------------------------------------------------------------------------------------------------------

export type Row = Record<string, unknown>;
const iso = (v: unknown) => (v instanceof Date ? v : new Date(String(v))).toISOString();
const json = <T>(v: unknown): T => (typeof v === 'string' ? (JSON.parse(v) as T) : (v as T));
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

export const toInbox = (r: Row | undefined): LenderEmailInbox =>
  r
    ? {
        configured: true,
        active: Boolean(r.active),
        inboundPath: inboundPathOf(String(r.path_id)),
        secretHint: String(r.secret_hint),
        version: Number(r.lock_version),
      }
    : { configured: false, active: false, inboundPath: null, secretHint: null, version: null };

export const toRule = (r: Row): LenderEmailRule => ({
  id: String(r.id),
  lenderId: String(r.lender_id),
  senderDomain: String(r.sender_domain),
  subjectContains: str(r.subject_contains),
  referencePattern: String(r.reference_pattern),
  statusWords: json<Record<string, LenderEmailStatus>>(r.status_words),
  automatic: Boolean(r.automatic),
  active: Boolean(r.active),
  version: Number(r.lock_version),
  updatedAt: iso(r.updated_at),
});

export const toEmailRule = (r: Row): EmailRule => ({
  id: String(r.id),
  lenderId: String(r.lender_id),
  senderDomain: String(r.sender_domain),
  subjectContains: str(r.subject_contains),
  referencePattern: String(r.reference_pattern),
  statusWords: json<Record<string, LenderEmailStatus>>(r.status_words),
  automatic: Boolean(r.automatic),
});

export const toInboundEmail = (r: Row): InboundLenderEmail => ({
  id: String(r.id),
  messageId: String(r.message_id),
  senderDomain: String(r.sender_domain),
  receivedAt: iso(r.received_at),
  lenderId: str(r.lender_id),
  lenderName: str(r.lender_name),
  ruleId: str(r.rule_id),
  parsedReference: str(r.parsed_reference),
  parsedStatus: (str(r.parsed_status) as LenderEmailStatus | null) ?? null,
  matchedCaseId: str(r.matched_case_id),
  senderVerified: Boolean(r.sender_verified),
  simulated: Boolean(r.simulated),
  excerpt: String(r.excerpt_masked),
  state: r.state as InboundLenderEmail['state'],
  outcome: r.outcome as LenderEmailOutcome,
  appliedStatus: (str(r.applied_status) as LenderCaseStatus | null) ?? null,
  resolvedBy: str(r.resolved_by),
  resolvedAt: r.resolved_at ? iso(r.resolved_at) : null,
  version: Number(r.lock_version),
});

export const EMAIL_VIEW = sql`(select e.*, l.name as lender_name from inbound_lender_email e left join lender l on l.id = e.lender_id) x`;

export async function activeRules(tx: Tx): Promise<EmailRule[]> {
  const r = await sql<Row>`select * from lender_email_rule where active order by id`.execute(tx);
  return r.rows.map(toEmailRule);
}

/** The service principal the inbound handler and the outbox subscriber act as: it may move a case, nothing else. */
export const lenderEmailContext = (
  tenantId: string,
  correlationId: string,
  now: Date = new Date(),
): RequestContext => ({
  principal: {
    kind: 'SERVICE',
    id: LENDER_EMAIL_ACTOR,
    tenantId,
    primaryBranchId: null,
    managedTeamMemberIds: [],
    queueIds: [],
    grants: [{ code: 'lender_case.update_status', scope: 'TENANT', branchIds: [] }],
    authTime: null,
  },
  correlationId,
  now,
});

// ---- applying a status --------------------------------------------------------------------------------------------------------------

export type ApplyResult =
  | { applied: true; status: LenderCaseStatus; referenceSaved: boolean }
  | {
      applied: false;
      outcome: Extract<
        LenderEmailOutcome,
        'ALREADY_IN_STATUS' | 'TRANSITION_REFUSED' | 'APPLY_FAILED' | 'NO_CASE'
      >;
    };

/**
 * Moves the case to the email's status through LenderCaseStatusPort (status source EMAIL_PARSED), in the caller's transaction. A refused move
 * is an outcome, not an error: an illegal transition stays in the queue for a person. A REJECTED carries the reviewer's reason, or OTHER when
 * none is given (an email names no reason code of ours). Automatic apply never sets REJECTED (LENDER_EMAIL_AUTOMATIC_STATUSES).
 */
export async function applyEmailStatus(
  deps: Pick<ApiDeps, 'lenderCaseStatusPort' | 'lenderCaseApiPort'>,
  tx: Tx,
  ctx: RequestContext,
  input: {
    caseId: string;
    lenderId: string;
    status: LenderEmailStatus;
    emailId: string;
    /** The email's masked excerpt: kept as the lender's question when the status is QUERY_RAISED. */
    queryText: string;
    /** The lender's reference read from the email: kept on a case that has none yet, so the lender's next email finds it. */
    reference: string | null;
    declineReasonCode?: DeclineReasonCode;
  },
): Promise<ApplyResult> {
  const statusPort = deps.lenderCaseStatusPort;
  const casePort = deps.lenderCaseApiPort;
  if (!statusPort || !casePort) return { applied: false, outcome: 'APPLY_FAILED' };
  const current = await casePort.findById(tx, input.caseId);
  if (!current || current.lenderId !== input.lenderId) return { applied: false, outcome: 'NO_CASE' };
  if (current.status === input.status) return { applied: false, outcome: 'ALREADY_IN_STATUS' };
  // A case is often submitted before the lender gives its number. Never overwrites a reference, and never gives one number to two cases.
  const lenderReference =
    input.reference &&
    !current.lenderReference &&
    !(await casePort.findByReference(tx, input.lenderId, input.reference))
      ? input.reference
      : undefined;
  const referenceSaved = lenderReference !== undefined;
  try {
    // A query is more than a status: it is saved as the lender's question, so it can be answered and the relationship manager gets a task.
    // A bare status move left the case in QUERY_RAISED with nothing to respond to.
    if (input.status === 'QUERY_RAISED') {
      await casePort.recordQuery(
        tx,
        ctx,
        input.caseId,
        {
          text: input.queryText,
          statusSource: 'EMAIL_PARSED',
          ...(lenderReference ? { lenderReference } : {}),
        },
        current.lockVersion,
      );
      return { applied: true, status: 'QUERY_RAISED', referenceSaved };
    }
    const moved = await statusPort.applyStatus(
      tx,
      ctx,
      input.caseId,
      {
        toStatus: input.status,
        statusSource: 'EMAIL_PARSED',
        reasonText: `Status read from the lender's email (${input.emailId}).`,
        ...(lenderReference ? { lenderReference } : {}),
        ...(input.status === 'REJECTED' ? { declineReasonCode: input.declineReasonCode ?? 'OTHER' } : {}),
      },
      current.lockVersion,
    );
    return { applied: true, status: moved.status, referenceSaved };
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    // Recording a query refuses a case in the wrong stage as INVALID_STATE; to the reviewer it is the same refused move.
    if (e.code === 'INVALID_TRANSITION' || (input.status === 'QUERY_RAISED' && e.code === 'INVALID_STATE'))
      return { applied: false, outcome: 'TRANSITION_REFUSED' };
    // A person accepting from the queue must see a permission or branch refusal as it is, not as a quiet outcome.
    if ((e.code === 'FORBIDDEN' || e.code === 'NOT_FOUND') && ctx.principal.kind !== 'SERVICE') throw e;
    return { applied: false, outcome: 'APPLY_FAILED' };
  }
}
