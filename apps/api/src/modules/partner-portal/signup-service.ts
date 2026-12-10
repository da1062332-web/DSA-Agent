// apps/api/src/modules/partner-portal/signup-service.ts — owner: Bhushan (task F-09; migration 0172). Partner self-onboarding:
//   an invite link a staff member sends (single use, expiring; only its sha256 is stored),
//   the public sign-up behind it (the link is the proof the partner was sent it: no one-time code by SMS; PAN encrypted and blind-indexed
//   as for a connector; the bank account kept only as its last four digits and the IFSC; no penny drop),
//   and the owner's approval, which creates the connector (DRAFT: activation still needs KYC) and its portal login in one transaction.
import crypto from 'node:crypto';
import {
  AppError,
  assertKnownPincode,
  maskPan,
  PARTNER_AGREEMENT_VERSION,
  type CreatePartnerInviteInput,
  type DecidePartnerSignupInput,
  type ListPartnerSignupsQuery,
  type PartnerInvite,
  type PartnerInviteInfo,
  type PartnerSignup,
  type RequestContext,
  type SubmitPartnerSignupInput,
  type Tx,
} from '@dsa/contracts';
import { withIdempotency } from '@dsa/kernel';
import { sql } from 'kysely';
import { monotonicFactory } from 'ulid';
import { secretFromEnv } from '../../secrets';
import { decodeCursor, encodeCursor } from '../../http/request';
import {
  computeBlindIndex,
  encryptData,
  ConnectorService,
} from '../origination/connectors/connector-service';
import type { ApiDeps } from '../types';
import { portalRefusal, readPortalSwitch } from './switch';

const nextUlid = monotonicFactory();
const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

type Deps = Pick<ApiDeps, 'txRunner' | 'authz' | 'audit' | 'ids'> & Partial<ApiDeps>;
type Row = Record<string, unknown>;

/** The service principal a public sign-up runs as: it can do nothing but write its own rows in the invite's tenant. */
const serviceCtx = (tenantId: string, branchId: string | null): RequestContext => ({
  principal: {
    kind: 'SERVICE',
    id: 'SYSTEM:partner-signup',
    tenantId,
    primaryBranchId: branchId,
    managedTeamMemberIds: [],
    queueIds: [],
    grants: [],
    authTime: null,
  },
  correlationId: `psu_${crypto.randomUUID()}`,
  now: new Date(),
});

/** The inverse of encryptData in connector-service.ts: same AES-256-GCM, same key derivation, layout iv ‖ tag ‖ ciphertext. */
function decryptData(stored: Buffer): string {
  if (stored.length <= 28) throw new Error('Unreadable sign-up ciphertext.');
  const key = crypto.createHash('sha256').update(secretFromEnv('ENCRYPTION_KEY')).digest();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, stored.subarray(0, 12));
  decipher.setAuthTag(stored.subarray(12, 28));
  return Buffer.concat([decipher.update(stored.subarray(28)), decipher.final()]).toString('utf8');
}

const maskMobileText = (m: string): string =>
  `${m.slice(0, 3)}${'*'.repeat(Math.max(m.length - 5, 0))}${m.slice(-2)}`;
const maskEmailText = (e: string): string => {
  const [local = '', domain = ''] = e.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
};
/** The account as the sign-up keeps it: X for every digit but the last four. */
const maskAccountX = (acc: string): string => `${'X'.repeat(Math.max(acc.length - 4, 1))}${acc.slice(-4)}`;

const iso = (v: unknown): string => new Date(v as string | Date).toISOString();

function toResource(r: Row, full: boolean): PartnerSignup {
  const mobile = String(r.mobile_e164);
  const email = String(r.email);
  return {
    id: String(r.id),
    status: r.status as PartnerSignup['status'],
    connectorType: String(r.connector_type),
    legalName: String(r.legal_name),
    contactPerson: String(r.contact_person),
    mobile: full ? mobile : maskMobileText(mobile),
    email: full ? email : maskEmailText(email),
    panMasked: String(r.pan_masked),
    gstin: (r.gstin as string | null) ?? null,
    addressLine: String(r.address_line),
    pincode: String(r.pincode),
    accountMasked: String(r.account_masked),
    ifsc: String(r.ifsc),
    agreementVersion: String(r.agreement_version),
    agreementAcceptedAt: iso(r.agreement_accepted_at),
    inviteeHint: (r.invitee_hint as string | null) ?? null,
    branchId: String(r.branch_id),
    relationshipOwnerUserId: String(r.relationship_owner_user_id),
    decisionReason: (r.decision_reason as string | null) ?? null,
    decidedAt: r.decided_at ? iso(r.decided_at) : null,
    connectorId: (r.connector_id as string | null) ?? null,
    createdAt: iso(r.created_at),
    version: Number(r.lock_version),
  };
}

const SELECT_SIGNUP = sql`
  SELECT s.*, i.invitee_hint, i.branch_id, i.relationship_owner_user_id
    FROM partner_signup s
    JOIN partner_invite i ON i.tenant_id = s.tenant_id AND i.id = s.invite_id`;

export class PartnerSignupService {
  private readonly connectors: ConnectorService;

  constructor(private readonly deps: Deps) {
    this.connectors = new ConnectorService(deps as ApiDeps);
  }

  /** Self sign-up must be switched on: the platform entitlement, the portal, and its own section. */
  private async requireSelfSignUp(tx: Tx, tenantId: string): Promise<void> {
    const refusal = portalRefusal(await readPortalSwitch(tx, tenantId), 'selfSignUp');
    if (refusal) throw refusal;
  }

  // ---- the invite -----------------------------------------------------------------------------------------------------------------------

  /** POST /v1/partner-invites. A signed, single-use link that expires; the token is shown once and only its hash is kept. */
  async createInvite(
    ctx: RequestContext,
    input: CreatePartnerInviteInput,
    key: string,
  ): Promise<{ invite: PartnerInvite; replayed: boolean }> {
    this.deps.authz.requirePermission(ctx, 'connector.manage');
    const branchId = input.branchId ?? ctx.principal.primaryBranchId;
    if (!branchId) {
      throw AppError.of('VALIDATION_ERROR', 'Choose the branch the partner will belong to.', [
        { field: 'branchId', issue: 'REQUIRED' },
      ]);
    }
    const ownerId = input.relationshipOwnerUserId ?? ctx.principal.id;
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const result = await withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: '/v1/partner-invites', body: input },
        async () => {
          await this.requireSelfSignUp(tx, ctx.principal.tenantId);
          const branch = await sql`SELECT 1 FROM branch WHERE id = ${branchId} AND status = 'ACTIVE'`.execute(
            tx,
          );
          if (!branch.rows.length) {
            throw AppError.of('VALIDATION_ERROR', 'The branch must be active.', [
              { field: 'branchId', issue: 'NOT_ACTIVE' },
            ]);
          }
          const owner = await sql`
            SELECT 1 FROM app_user WHERE id = ${ownerId} AND user_type = 'STAFF' AND status = 'ACTIVE'`.execute(
            tx,
          );
          if (!owner.rows.length) {
            throw AppError.of('VALIDATION_ERROR', 'The relationship owner must be an active staff member.', [
              { field: 'relationshipOwnerUserId', issue: 'NOT_ACTIVE_STAFF' },
            ]);
          }
          const token = crypto.randomBytes(24).toString('base64url');
          const id = `pin_${nextUlid()}`;
          const expiresAt = new Date(ctx.now.getTime() + input.expiresInDays * 86_400_000);
          await sql`
            INSERT INTO partner_invite (id, tenant_id, token_hash, branch_id, relationship_owner_user_id, invitee_hint, expires_at,
                                        created_at, created_by, updated_at, updated_by)
            VALUES (${id}, ${ctx.principal.tenantId}, ${sha256(token)}, ${branchId}, ${ownerId}, ${input.inviteeHint ?? null},
                    ${expiresAt}, ${ctx.now}, ${ctx.principal.id}, ${ctx.now}, ${ctx.principal.id})`.execute(
            tx,
          );
          await this.deps.audit.record(tx, ctx, {
            action: 'partner_invite.created',
            entityType: 'partner_invite',
            entityId: id,
            after: { branchId, relationshipOwnerUserId: ownerId, expiresAt: expiresAt.toISOString() },
            permissionUsed: 'connector.manage',
          });
          const body: PartnerInvite = {
            id,
            url: `/partner-signup/${token}`,
            inviteeHint: input.inviteeHint ?? null,
            branchId,
            relationshipOwnerUserId: ownerId,
            expiresAt: expiresAt.toISOString(),
            version: 0,
          };
          return { status: 201, body, resourceRef: id };
        },
      );
      return { invite: result.body as PartnerInvite, replayed: result.replayed === true };
    });
  }

  // ---- the public sign-up ---------------------------------------------------------------------------------------------------------------

  /** The invite a token names, while it is unused and unexpired. Null when it is not valid; the caller answers 404 for every reason. */
  private async resolve(token: string) {
    const row = await this.deps.txRunner.withTenantTx(
      serviceCtx('SYSTEM', null),
      async (tx) =>
        (await sql<Row>`SELECT * FROM app.resolve_partner_invite(${sha256(token)})`.execute(tx)).rows[0],
    );
    return row
      ? {
          tenantId: String(row.tenant_id),
          inviteId: String(row.invite_id),
          branchId: String(row.branch_id),
        }
      : null;
  }

  /** GET /public/v1/partner-signups/{token}: the DSA's name and the agreement version, so the page can greet the partner. */
  async inviteInfo(token: string): Promise<PartnerInviteInfo> {
    const found = await this.resolve(token);
    if (!found) throw AppError.of('NOT_FOUND', 'This link is not valid or has expired.');
    const ctx = serviceCtx(found.tenantId, found.branchId);
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      await this.requireSelfSignUp(tx, found.tenantId);
      const r = (
        await sql<Row>`
          SELECT t.legal_name, i.expires_at FROM tenant t JOIN partner_invite i ON i.tenant_id = t.id
           WHERE t.id = ${found.tenantId} AND i.id = ${found.inviteId}`.execute(tx)
      ).rows[0]!;
      return {
        organisationName: String(r.legal_name),
        agreementVersion: PARTNER_AGREEMENT_VERSION,
        expiresAt: iso(r.expires_at),
      };
    });
  }

  /** POST /public/v1/partner-signups. The invite is marked used in the same transaction as the insert, so a link works once. */
  async submit(input: SubmitPartnerSignupInput): Promise<{ reference: string }> {
    const found = await this.resolve(input.token);
    if (!found) throw AppError.of('NOT_FOUND', 'This link is not valid or has expired.');
    const ctx = serviceCtx(found.tenantId, found.branchId);
    const tenantId = found.tenantId;
    const mobile = input.mobileE164.trim();
    const email = input.email.trim().toLowerCase();
    const pan = input.pan.trim().toUpperCase();
    const id = `psu_${nextUlid()}`;
    await this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      await this.requireSelfSignUp(tx, tenantId);
      // Before the link is used up, so a mistyped pincode can be corrected and sent again.
      await assertKnownPincode(this.deps.pincodeDirectory, tx, input.pincode);
      // Single use: the first request to flip used_at wins; a second finds nothing to update.
      const used = await sql`
        UPDATE partner_invite
           SET used_at = ${ctx.now}, lock_version = lock_version + 1, updated_at = ${ctx.now}, updated_by = ${ctx.principal.id}
         WHERE id = ${found.inviteId} AND used_at IS NULL AND expires_at > ${ctx.now}
         RETURNING id`.execute(tx);
      if (!used.rows.length) throw AppError.of('NOT_FOUND', 'This link is not valid or has expired.');
      await sql`
        INSERT INTO partner_signup (id, tenant_id, invite_id, connector_type, legal_name, contact_person, mobile_e164, mobile_hash, email,
                                    email_hash, pan_ciphertext, pan_hash, pan_masked, gstin, address_line, pincode, account_masked, ifsc,
                                    agreement_version, agreement_accepted_at, created_at, updated_at, updated_by)
        VALUES (${id}, ${tenantId}, ${found.inviteId}, ${input.connectorType}, ${input.legalName.trim()}, ${input.contactPerson.trim()},
                ${mobile}, ${computeBlindIndex(tenantId, mobile)}, ${email}, ${computeBlindIndex(tenantId, email)},
                ${encryptData(pan)}, ${computeBlindIndex(tenantId, pan)}, ${maskPan(pan)}, ${input.gstin ?? null},
                ${input.addressLine.trim()}, ${input.pincode}, ${maskAccountX(input.accountNumber)}, ${input.ifsc},
                ${input.agreementVersion}, ${ctx.now}, ${ctx.now}, ${ctx.now}, ${ctx.principal.id})`.execute(
        tx,
      );
      // Nothing here names the partner: no mobile, e-mail, PAN or account.
      await this.deps.audit.record(tx, ctx, {
        action: 'partner_signup.submitted',
        entityType: 'partner_signup',
        entityId: id,
        after: { inviteId: found.inviteId, connectorType: input.connectorType, status: 'PENDING' },
      });
    });
    return { reference: id.slice(-8) };
  }

  // ---- the queue ------------------------------------------------------------------------------------------------------------------------

  private requireView(ctx: RequestContext): void {
    const held = new Set(ctx.principal.grants.map((g) => g.code));
    if (!held.has('partner_signup.approve') && !held.has('connector.manage')) {
      this.deps.authz.requirePermission(ctx, 'partner_signup.approve');
    }
  }

  /** GET /v1/partner-signups: newest first, with mobile and e-mail masked. */
  async list(
    ctx: RequestContext,
    q: ListPartnerSignupsQuery,
  ): Promise<{ data: PartnerSignup[]; meta: { nextCursor: string | null; limit: number } }> {
    this.requireView(ctx);
    const after = decodeCursor(q.cursor);
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const r = await sql<Row>`
        ${SELECT_SIGNUP}
         WHERE s.tenant_id = ${ctx.principal.tenantId}
           ${q.status ? sql`AND s.status = ${q.status}` : sql``}
           ${after ? sql`AND (s.created_at, s.id) < (${after.k}::timestamptz, ${after.id})` : sql``}
         ORDER BY s.created_at DESC, s.id DESC
         LIMIT ${q.limit + 1}`.execute(tx);
      const page = r.rows.slice(0, q.limit);
      const last = page[page.length - 1];
      return {
        data: page.map((row) => toResource(row, false)),
        meta: {
          nextCursor:
            r.rows.length > q.limit && last ? encodeCursor(iso(last.created_at), String(last.id)) : null,
          limit: q.limit,
        },
      };
    });
  }

  private async read(tx: Tx, ctx: RequestContext, id: string, forUpdate = false): Promise<Row> {
    const r = await sql<Row>`
      ${SELECT_SIGNUP}
       WHERE s.tenant_id = ${ctx.principal.tenantId} AND s.id = ${id}
       ${forUpdate ? sql`FOR UPDATE OF s` : sql``}`.execute(tx);
    const row = r.rows[0];
    if (!row) throw AppError.of('NOT_FOUND', 'Sign-up not found.');
    return row;
  }

  /** GET /v1/partner-signups/{id}: the whole sign-up, mobile and e-mail in full so the approver can call the partner back. */
  async get(ctx: RequestContext, id: string): Promise<PartnerSignup> {
    this.requireView(ctx);
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => toResource(await this.read(tx, ctx, id), true));
  }

  /**
   * POST /v1/partner-signups/{id}/approval. Approving creates the connector (a DRAFT, through the same insert and duplicate checks as a
   * hand-entered one) and its portal login, and records both on the sign-up. Rejecting needs a reason. One transaction either way.
   */
  async decide(
    ctx: RequestContext,
    id: string,
    version: number,
    input: DecidePartnerSignupInput,
    key: string,
  ): Promise<{ signup: PartnerSignup; replayed: boolean }> {
    this.deps.authz.requirePermission(ctx, 'partner_signup.approve');
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const result = await withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: `/v1/partner-signups/${id}/approval`, body: input },
        async () => {
          const row = await this.read(tx, ctx, id, true);
          if (Number(row.lock_version) !== version) {
            throw AppError.of(
              'VERSION_CONFLICT',
              `The sign-up is at version ${Number(row.lock_version)}, not ${version}.`,
            );
          }
          if (row.status !== 'PENDING') {
            throw AppError.of(
              'INVALID_STATE',
              `This sign-up was already ${String(row.status).toLowerCase()}.`,
            );
          }
          let connectorId: string | null = null;
          if (input.decision === 'APPROVE') {
            const connector = await this.connectors.insertConnector(tx, ctx, {
              connectorType: row.connector_type as never,
              legalName: String(row.legal_name),
              contactPerson: String(row.contact_person),
              mobileE164: String(row.mobile_e164),
              email: String(row.email),
              pan: decryptData(row.pan_ciphertext as Buffer),
              gstin: (row.gstin as string | null) ?? null,
              primaryBranchId: String(row.branch_id),
              relationshipOwnerUserId: String(row.relationship_owner_user_id),
            });
            connectorId = connector.id;
            // The partner's own login. It opens the portal only once the connector is ACTIVE, which still needs KYC.
            await this.connectors.inviteConnectorUserInTx(
              tx,
              ctx,
              connector.id,
              {
                displayName: String(row.contact_person),
                email: String(row.email),
                mobileE164: String(row.mobile_e164),
              },
              false,
            );
          }
          await sql`
            UPDATE partner_signup
               SET status = ${input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED'},
                   decision_reason = ${input.decision === 'REJECT' ? input.reason : null},
                   decided_by = ${ctx.principal.id}, decided_at = ${ctx.now}, connector_id = ${connectorId},
                   lock_version = lock_version + 1, updated_at = ${ctx.now}, updated_by = ${ctx.principal.id}
             WHERE tenant_id = ${ctx.principal.tenantId} AND id = ${id}`.execute(tx);
          await this.deps.audit.record(tx, ctx, {
            action: input.decision === 'APPROVE' ? 'partner_signup.approved' : 'partner_signup.rejected',
            entityType: 'partner_signup',
            entityId: id,
            before: { status: 'PENDING' },
            after: { status: input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', connectorId },
            reason: input.decision === 'REJECT' ? input.reason : undefined,
            permissionUsed: 'partner_signup.approve',
          });
          const body = toResource(await this.read(tx, ctx, id), true);
          return { status: 200, body, resourceRef: id };
        },
      );
      return { signup: result.body as PartnerSignup, replayed: result.replayed === true };
    });
  }
}
