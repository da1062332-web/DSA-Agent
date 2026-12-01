// apps/api/src/modules/crm/workforce/service.ts — Module 26: Workforce Service
import { AppError, todayDateOnly, type RequestContext, type Tx } from '@dsa/contracts';
import type { WorkforceRepository } from './repository';
import type { AttendanceFilter } from './repository';
import type { AttendanceRecord, CheckInInput } from './types';

export interface WorkforceServiceDeps {
  repository: WorkforceRepository;
}

export class WorkforceService {
  constructor(private readonly deps: WorkforceServiceDeps) {}

  /**
   * Attendance check-in, with where it happened when its owner agreed to say.
   *
   * P3-04. Consent gates the coordinate and nothing else: without it the check-in still succeeds and simply carries
   * no location, because a field RM in a basement, or one who declines, must still be able to start their day. A
   * coordinate sent without consent is dropped here rather than refused, so a client bug cannot stop someone
   * checking in — and the database would refuse it anyway (attendance_location_consent_check, migration 0142).
   */
  async checkIn(tx: Tx, ctx: RequestContext, input: CheckInInput = {}): Promise<AttendanceRecord> {
    const tenantId = ctx.principal.tenantId;
    const userId = ctx.principal.id;
    const now = ctx.now ?? new Date();
    // todayDateOnly, never toISOString().slice(0, 10): `date` is a calendar day, and east of UTC the ISO form of an
    // early-morning instant reports yesterday — which would file a 2 a.m. check-in against the previous day and
    // collide with UNIQUE (tenant_id, user_id, date).
    const dateStr = todayDateOnly(now);

    const existing = await this.deps.repository.getAttendanceRecord(tx, tenantId, userId, dateStr);
    if (existing && existing.checkIn) {
      return existing; // Idempotent check-in
    }

    const located = input.locationConsent === true && input.location !== undefined;
    const nowIso = now.toISOString();
    const record: AttendanceRecord = {
      id: 'att_' + Math.random().toString(36).substring(2, 12),
      tenantId,
      userId,
      date: dateStr,
      checkIn: nowIso,
      checkOut: null,
      status: 'PRESENT',
      notes: input.notes ?? null,
      correctionOf: null,
      approvedBy: null,
      lockVersion: 0,
      createdAt: nowIso,
      createdBy: userId,
      updatedAt: nowIso,
      updatedBy: userId,
      latitude: located ? input.location!.latitude : null,
      longitude: located ? input.location!.longitude : null,
      accuracyM: located ? (input.location!.accuracyM ?? null) : null,
      // Recorded whenever consent was given, even if no fix came back: that someone agreed is worth keeping, and it
      // is what a later check-in with a coordinate is allowed against.
      locationConsentAt: input.locationConsent === true ? nowIso : null,
    };

    await this.deps.repository.insertAttendanceRecord(tx, record);
    return record;
  }

  /**
   * Attendance check-out
   */
  async checkOut(tx: Tx, ctx: RequestContext, notes?: string): Promise<AttendanceRecord> {
    const tenantId = ctx.principal.tenantId;
    const userId = ctx.principal.id;
    const now = ctx.now ?? new Date();
    // The same calendar day as check-in, by the same rule: see checkIn above.
    const dateStr = todayDateOnly(now);

    const existing = await this.deps.repository.getAttendanceRecord(tx, tenantId, userId, dateStr);
    if (!existing || !existing.checkIn) {
      throw AppError.of('INVALID_STATE', 'Must check in before checking out.');
    }
    if (existing.checkOut) {
      return existing; // Idempotent check-out
    }

    return this.deps.repository.updateAttendanceCheckOut(
      tx,
      tenantId,
      existing.id,
      now.toISOString(),
      notes,
      userId,
    );
  }

  /**
   * Gets today's attendance for current user
   */
  async getMyTodayAttendance(tx: Tx, ctx: RequestContext): Promise<AttendanceRecord | null> {
    const tenantId = ctx.principal.tenantId;
    const userId = ctx.principal.id;
    const dateStr = todayDateOnly(ctx.now ?? new Date());
    return this.deps.repository.getAttendanceRecord(tx, tenantId, userId, dateStr);
  }

  /**
   * Lists attendance records
   */
  async listAttendance(
    tx: Tx,
    ctx: RequestContext,
    filter?: AttendanceFilter,
  ): Promise<AttendanceRecord[]> {
    const tenantId = ctx.principal.tenantId;
    const p = ctx.principal;
    const MANAGING_CODES = ['attendance.manage', 'user.manage', 'config.manage'];
    const managing = (p.grants ?? []).filter((g) => MANAGING_CODES.includes(g.code));

    // P3-04. A managing grant is honoured at its own scope, not as a tenant-wide pass. Before this, any of the three
    // codes at any scope read every attendance row in the tenant, so a team manager saw other teams' movements —
    // which is the one thing a location on the row makes worth reading. TENANT sees everyone; TEAM sees the people
    // they manage, and themselves; anything narrower sees only themselves.
    let effectiveFilter: AttendanceFilter | undefined;
    if (managing.some((g) => g.scope === 'TENANT')) {
      effectiveFilter = filter;
    } else if (managing.some((g) => g.scope === 'TEAM' || g.scope === 'BRANCH')) {
      effectiveFilter = { ...filter, userIds: [p.id, ...(p.managedTeamMemberIds ?? [])] };
    } else {
      effectiveFilter = { ...filter, userId: p.id };
    }

    return this.deps.repository.listAttendanceRecords(tx, tenantId, effectiveFilter);
  }
}
