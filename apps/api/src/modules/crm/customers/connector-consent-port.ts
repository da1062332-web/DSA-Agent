// apps/api/src/modules/crm/customers/connector-consent-port.ts — owner: Bhushan (customers lane, which holds consent_record)
// The real ConnectorConsentPort (owner decision 2026-12-07, option A of docs/CONNECTOR_VERIFICATION_DECISION.md; migration 0169).
// A connector's KYC consent is a consent_record with subject CONNECTOR, purpose VERIFICATION_CHECK and purpose target CONNECTOR_KYC,
// naming its connector in connector_id. MOD-CON checks permission and visibility before calling; this port writes the consent with its
// audit event and its consent.granted outbox event in the caller's transaction (row-level security applies). Nothing here logs or
// returns an identity number: the evidence reference has already been checked by RecordConnectorKycConsentSchema.
import {
  AppError,
  type AuditPort,
  type ConnectorConsentPort,
  type ConnectorKycConsentRecord,
  type IdGenerator,
  type OutboxPort,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { sql } from 'kysely';

/** The purpose target of every connector KYC consent: the unique index allows one ACTIVE consent per subject, purpose and target. */
export const CONNECTOR_KYC_TARGET = 'CONNECTOR_KYC';

interface ConsentRow {
  id: string;
  connector_id: string;
  notice_version: string;
  channel: ConnectorKycConsentRecord['channel'];
  evidence_ref: string | null;
  captured_by: string;
  captured_at: Date;
  expires_at: Date | null;
}

const toRecord = (r: ConsentRow): ConnectorKycConsentRecord => ({
  consentId: r.id,
  connectorId: r.connector_id,
  noticeVersion: r.notice_version,
  channel: r.channel,
  evidenceRef: r.evidence_ref,
  capturedBy: r.captured_by,
  capturedAt: new Date(r.captured_at).toISOString(),
  expiresAt: r.expires_at ? new Date(r.expires_at).toISOString() : null,
});

const isLive = (r: ConsentRow, now: Date): boolean =>
  r.expires_at === null || new Date(r.expires_at).getTime() > now.getTime();

export function createConnectorConsentPort(deps: {
  audit: AuditPort;
  outbox: OutboxPort;
  ids: IdGenerator;
}): ConnectorConsentPort {
  /** The connector's ACTIVE KYC consent, expired or not; locked, so two recorders cannot both pass the check. */
  const activeRow = async (tx: Tx, ctx: RequestContext, connectorId: string): Promise<ConsentRow | null> =>
    (
      await sql<ConsentRow>`
        SELECT id, connector_id, notice_version, channel, evidence_ref, captured_by, captured_at, expires_at
          FROM app.consent_record
         WHERE tenant_id = ${ctx.principal.tenantId} AND subject_type = 'CONNECTOR' AND connector_id = ${connectorId}
           AND purpose = 'VERIFICATION_CHECK' AND purpose_target = ${CONNECTOR_KYC_TARGET} AND status = 'ACTIVE'
         ORDER BY captured_at DESC
         LIMIT 1
         FOR UPDATE`.execute(tx)
    ).rows[0] ?? null;

  return {
    async findActive(tx, ctx, connectorId) {
      const row = await activeRow(tx, ctx, connectorId);
      return row && isLive(row, ctx.now) ? toRecord(row) : null;
    },

    async record(tx, ctx, input) {
      const existing = await activeRow(tx, ctx, input.connectorId);
      if (existing && isLive(existing, ctx.now)) {
        throw AppError.of(
          'INVALID_STATE',
          'This connector already has an active KYC consent. Withdraw it before recording a new one.',
          [{ field: 'connectorId', issue: 'CONSENT_ALREADY_ACTIVE', meta: { consentId: existing.id } }],
        );
      }
      if (existing) {
        // Expired but still ACTIVE: withdrawn first, so the new consent can take its place (one ACTIVE per subject and purpose).
        await sql`
          UPDATE app.consent_record
             SET status = 'WITHDRAWN', withdrawn_at = ${ctx.now}, withdrawn_by = ${ctx.principal.id},
                 withdrawal_reason = 'Expired; replaced by a new KYC consent'
           WHERE tenant_id = ${ctx.principal.tenantId} AND id = ${existing.id} AND status = 'ACTIVE'`.execute(
          tx,
        );
        await deps.audit.record(tx, ctx, {
          action: 'consent.withdrawn',
          entityType: 'consent_record',
          entityId: existing.id,
          after: { connectorId: input.connectorId, reason: 'EXPIRED_REPLACED' },
        });
        await deps.outbox.emit(tx, ctx, {
          type: 'consent.withdrawn',
          subject: { type: 'CONNECTOR', id: input.connectorId },
          data: { consentId: existing.id, connectorId: input.connectorId, purpose: 'VERIFICATION_CHECK' },
        });
      }

      const row: ConsentRow = {
        id: deps.ids.next('cnst'),
        connector_id: input.connectorId,
        notice_version: input.noticeVersion,
        channel: input.channel,
        evidence_ref: input.evidenceRef,
        captured_by: ctx.principal.id,
        captured_at: ctx.now,
        expires_at: input.expiresAt ? new Date(input.expiresAt) : null,
      };
      await sql`
        INSERT INTO app.consent_record (
          id, tenant_id, subject_type, subject_id, connector_id, purpose, purpose_target,
          notice_version, channel, evidence_ref, captured_by, captured_at, status, expires_at, created_at
        ) VALUES (
          ${row.id}, ${ctx.principal.tenantId}, 'CONNECTOR', ${input.connectorId}, ${input.connectorId},
          'VERIFICATION_CHECK', ${CONNECTOR_KYC_TARGET}, ${row.notice_version}, ${row.channel}, ${row.evidence_ref},
          ${row.captured_by}, ${row.captured_at}, 'ACTIVE', ${row.expires_at}, ${ctx.now}
        )`.execute(tx);

      const record = toRecord(row);
      await deps.audit.record(tx, ctx, {
        action: 'consent.granted',
        entityType: 'consent_record',
        entityId: row.id,
        after: { ...record, purpose: 'VERIFICATION_CHECK', purposeTarget: CONNECTOR_KYC_TARGET },
      });
      await deps.outbox.emit(tx, ctx, {
        type: 'consent.granted',
        subject: { type: 'CONNECTOR', id: input.connectorId },
        data: {
          consentId: row.id,
          connectorId: input.connectorId,
          purpose: 'VERIFICATION_CHECK',
          purposeTarget: CONNECTOR_KYC_TARGET,
          noticeVersion: row.notice_version,
        },
      });
      return record;
    },
  };
}
