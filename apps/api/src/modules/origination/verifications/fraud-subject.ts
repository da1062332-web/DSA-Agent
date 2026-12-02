// apps/api/src/modules/origination/verifications/fraud-subject.ts — owner: Prathamesh (MOD-VER; P4-16). FraudSubjectPort: what the fraud check may know about
// an application and its customer, read-only.
//
// READ-ONLY ACCESS TO OTHER MODULES' TABLES, on purpose and stated here for the owners: loan_application (Dipanshu), customer, customer_contact_point,
// customer_identity, customer_address and customer_profile (Bhushan). The check needs "the same mobile, e-mail, PAN or address on other applications in
// the last 30 days", which cannot be asked of a single module, and the keys it compares are the hashes those tables already hold. Nothing is written, and
// the record scope of the application is decided by the kernel (`Authz.requireOnRecord`), not by a copy of the applications module's scope rule. The
// credit-report service reads the customer the same way through PartyPort; if the owners prefer, these reads can move behind ports of their own without
// changing this port.
//
// What comes back is minimal: identifiers only as keyed hashes (hex), counts of other applications and customers (never their ids), the customer's name for
// the comparison with KYC, and, for one method that exists for the vendor call, a mobile number, an e-mail address and a pincode that the caller holds in
// memory for that call only.
import {
  type Authz,
  type FraudIdentityKeys,
  type FraudKeyMatch,
  type FraudKycNameResult,
  type FraudSubject,
  type FraudSubjectPort,
  type FraudVendorContact,
  AppError,
} from '@dsa/contracts';
import { sql } from 'kysely';

type Row = Record<string, unknown>;

export interface FraudSubjectPortOptions {
  authz: Authz;
}

export function createFraudSubjectPort(options: FraudSubjectPortOptions): FraudSubjectPort {
  const { authz } = options;
  return {
    async getSubject(tx, ctx, applicationId, code) {
      const tenantId = ctx.principal.tenantId as string;
      const found = await sql<Row>`
        select a.id, a.customer_id, a.branch_id, a.status, a.on_hold, a.hold_reason, a.product_category, a.requested_amount, a.created_at,
               a.sales_owner_id, a.ops_owner_id, a.ops_queue_id, c.full_name
          from app.loan_application a
          join app.customer c on c.tenant_id = a.tenant_id and c.id = a.customer_id
         where a.tenant_id = ${tenantId} and a.id = ${applicationId}`.execute(tx);
      const row = found.rows[0];
      // 404 when it is not there or out of scope, 403 when it is in scope and the code is not held.
      authz.requireOnRecord(
        ctx,
        code,
        row
          ? {
              recordType: 'LOAN_APPLICATION',
              branchId: String(row.branch_id),
              ownerUserIds: [row.sales_owner_id, row.ops_owner_id].filter(
                (v): v is string => typeof v === 'string',
              ),
              queueIds: typeof row.ops_queue_id === 'string' ? [row.ops_queue_id] : [],
            }
          : null,
      );
      if (!row) throw AppError.of('NOT_FOUND', 'Application not found.');
      const subject: FraudSubject = {
        applicationId: String(row.id),
        customerId: String(row.customer_id),
        branchId: String(row.branch_id),
        status: String(row.status),
        onHold: Boolean(row.on_hold),
        holdReason: typeof row.hold_reason === 'string' ? row.hold_reason : null,
        productCategory: String(row.product_category),
        requestedAmount: String(row.requested_amount),
        customerName: String(row.full_name),
        createdAt: new Date(row.created_at as string | Date),
      };
      return subject;
    },

    async identityKeys(tx, ctx, subject): Promise<FraudIdentityKeys> {
      const tenantId = ctx.principal.tenantId as string;
      const contacts = await sql<{ kind: string; h: string }>`
        select kind, encode(value_hash, 'hex') as h from app.customer_contact_point
         where tenant_id = ${tenantId} and customer_id = ${subject.customerId} and kind in ('MOBILE', 'EMAIL')`.execute(
        tx,
      );
      const pan = await sql<{ h: string }>`
        select encode(pan_hash, 'hex') as h from app.customer_identity
         where tenant_id = ${tenantId} and customer_id = ${subject.customerId} and pan_hash is not null`.execute(
        tx,
      );
      const profile = await sql<{ employer_name: string | null; business_name: string | null }>`
        select employer_name, business_name from app.customer_profile
         where tenant_id = ${tenantId} and customer_id = ${subject.customerId}`.execute(tx);
      return {
        mobile: contacts.rows.filter((r) => r.kind === 'MOBILE').map((r) => r.h),
        email: contacts.rows.filter((r) => r.kind === 'EMAIL').map((r) => r.h),
        pan: pan.rows.map((r) => r.h),
        employerNames: profile.rows
          .flatMap((r) => [r.employer_name, r.business_name])
          .filter((n): n is string => !!n),
      };
    },

    async sharedKeyMatches(tx, ctx, subject, since): Promise<FraudKeyMatch[]> {
      const tenantId = ctx.principal.tenantId as string;
      const customerId = subject.customerId;
      const sinceIso = since.toISOString();
      const matches: FraudKeyMatch[] = [];
      const add = (kind: FraudKeyMatch['kind'], r: Row | undefined) => {
        const applicationCount = Number(r?.application_count ?? 0);
        if (applicationCount > 0)
          matches.push({ kind, applicationCount, customerCount: Number(r?.customer_count ?? 0) });
      };

      // The same contact value (the keyed hash both rows hold), on another application of anyone, created since `since`.
      for (const kind of ['MOBILE', 'EMAIL'] as const) {
        const r = await sql<Row>`
          select count(distinct o.id) as application_count,
                 count(distinct o.customer_id) filter (where o.customer_id <> ${customerId}) as customer_count
            from app.customer_contact_point mine
            join app.customer_contact_point theirs
              on theirs.tenant_id = mine.tenant_id and theirs.kind = mine.kind and theirs.value_hash = mine.value_hash
            join app.loan_application o on o.tenant_id = theirs.tenant_id and o.customer_id = theirs.customer_id
           where mine.tenant_id = ${tenantId} and mine.customer_id = ${customerId} and mine.kind = ${kind}
             and o.id <> ${subject.applicationId} and o.created_at >= ${sinceIso}::timestamptz`.execute(tx);
        add(kind, r.rows[0]);
      }

      const pan = await sql<Row>`
        select count(distinct o.id) as application_count,
               count(distinct o.customer_id) filter (where o.customer_id <> ${customerId}) as customer_count
          from app.customer_identity mine
          join app.customer_identity theirs on theirs.tenant_id = mine.tenant_id and theirs.pan_hash = mine.pan_hash
          join app.loan_application o on o.tenant_id = theirs.tenant_id and o.customer_id = theirs.customer_id
         where mine.tenant_id = ${tenantId} and mine.customer_id = ${customerId} and mine.pan_hash is not null
           and o.id <> ${subject.applicationId} and o.created_at >= ${sinceIso}::timestamptz`.execute(tx);
      add('PAN', pan.rows[0]);

      // The same address is the same first line (letters and digits only, any case, at least six of them) and the same pincode, held by ANOTHER
      // customer: a family sharing a home is one other customer, which the rules read as no hit.
      const address = await sql<Row>`
        with mine as (
          select pincode, lower(regexp_replace(line1, '[^A-Za-z0-9]', '', 'g')) as k
            from app.customer_address
           where tenant_id = ${tenantId} and customer_id = ${customerId} and removed_at is null),
        others as (
          select distinct a.customer_id
            from app.customer_address a
            join mine on a.pincode = mine.pincode and lower(regexp_replace(a.line1, '[^A-Za-z0-9]', '', 'g')) = mine.k
           where a.tenant_id = ${tenantId} and a.removed_at is null and a.customer_id <> ${customerId} and char_length(mine.k) >= 6)
        select count(distinct o.id) as application_count, count(distinct o.customer_id) as customer_count
          from others
          join app.loan_application o on o.tenant_id = ${tenantId} and o.customer_id = others.customer_id
         where o.created_at >= ${sinceIso}::timestamptz`.execute(tx);
      add('ADDRESS', address.rows[0]);
      return matches;
    },

    async latestKycName(tx, ctx, subject): Promise<FraudKycNameResult | null> {
      const tenantId = ctx.principal.tenantId as string;
      // The latest provider-automated PAN or bank-account check of this customer (or of this application) that scored a name. The vendor's own
      // comparison is all that is read: the registered name itself is never kept by the verification, so it is never here.
      const r = await sql<{ score: string; check_type: string; performed_at: Date }>`
        select (minimal_result ->> 'nameMatchScore')::numeric as score, check_type, performed_at
          from app.verification
         where tenant_id = ${tenantId}
           and ((subject_type = 'CUSTOMER' and subject_id = ${subject.customerId})
                or (subject_type = 'LOAN_APPLICATION' and subject_id = ${subject.applicationId}))
           and method = 'PROVIDER_AUTOMATED' and check_type in ('PAN', 'BANK_ACCOUNT')
           and jsonb_typeof(minimal_result -> 'nameMatchScore') = 'number'
         order by performed_at desc, id desc limit 1`.execute(tx);
      const row = r.rows[0];
      return row
        ? { score: Number(row.score), checkType: row.check_type, performedAt: new Date(row.performed_at) }
        : null;
    },

    async vendorContact(tx, ctx, subject): Promise<FraudVendorContact> {
      const tenantId = ctx.principal.tenantId as string;
      const points = await sql<{ kind: string; value: string }>`
        select kind, value from app.customer_contact_point
         where tenant_id = ${tenantId} and customer_id = ${subject.customerId} and kind in ('MOBILE', 'EMAIL')
         order by is_primary desc, created_at desc, id desc`.execute(tx);
      const address = await sql<{ pincode: string }>`
        select pincode from app.customer_address
         where tenant_id = ${tenantId} and customer_id = ${subject.customerId} and removed_at is null
         order by case address_type when 'CURRENT' then 0 when 'PERMANENT' then 1 else 2 end, created_at desc limit 1`.execute(
        tx,
      );
      return {
        mobile: points.rows.find((p) => p.kind === 'MOBILE')?.value ?? null,
        email: points.rows.find((p) => p.kind === 'EMAIL')?.value ?? null,
        pincode: address.rows[0]?.pincode ?? null,
      };
    },
  };
}
