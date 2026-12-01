// P4-08 drip campaigns: the parts that need no database. How an enrolment stops, when a step is sent, how ids are made, and what the routes check
// before they reach the service. The API and the engine against a real database are drip.int.spec.ts. Synthetic data only.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { DRIP_STOP_REASONS, DOMAIN_EVENT_TYPES } from '@dsa/contracts';
import { errorHandler } from '../src/http/error-handler';
import type { SkipReason } from '../src/modules/crm/messaging/automated-send';
import {
  dripIdempotencyKey,
  dripJobId,
  stepRunAt,
  stopReasonForSkip,
} from '../src/modules/crm/messaging/drip-engine';
import { createDripRouter } from '../src/modules/crm/messaging/drip-router';
import type { DripService } from '../src/modules/crm/messaging/drip-service';
import { isQuietAt } from '../src/modules/crm/messaging/quiet-hours';
import { createTestDeps, fakeAuth, testPrincipal } from './support/fake-auth';

const TENANT = 'ten_01JTESTTENANT00000000000000';

describe('P4-08 drip: when a step is sent and why a run stops', () => {
  it('TEST-MSG-DRP-040 every way the guard says no maps to one fixed stop reason the screen can show', () => {
    const table: Array<[SkipReason, string]> = [
      ['CONSENT_REQUIRED', 'CONSENT_WITHDRAWN'],
      ['CONSENT_WITHDRAWN', 'CONSENT_WITHDRAWN'],
      ['OPT_OUT_CHANNEL', 'OPTED_OUT'],
      ['NO_CONTACT', 'NO_CONTACT'],
      ['RECIPIENT_INVALID', 'NO_CONTACT'],
      ['NO_TEMPLATE', 'STEP_UNAVAILABLE'],
      ['TEMPLATE_NOT_APPROVED', 'STEP_UNAVAILABLE'],
      ['VARIABLE_UNAVAILABLE', 'STEP_UNAVAILABLE'],
      ['PROVIDER_NOT_CONFIGURED', 'STEP_UNAVAILABLE'],
      ['SUBJECT_NOT_FOUND', 'STEP_UNAVAILABLE'],
      ['BLOCKED', 'STEP_UNAVAILABLE'],
    ];
    for (const [skip, stop] of table) {
      expect(stopReasonForSkip(skip), skip).toBe(stop);
      expect(DRIP_STOP_REASONS as readonly string[], skip).toContain(stop);
    }
  });

  it('TEST-MSG-DRP-041 a step is due its delay after the previous one, and one that falls in the quiet hours waits for the morning', () => {
    // 2026-11-30 06:30 UTC is 12:00 in Asia/Kolkata.
    const noon = new Date('2026-11-30T06:30:00.000Z');
    expect(stepRunAt(noon, 0).toISOString()).toBe(noon.toISOString());
    expect(stepRunAt(noon, 90).toISOString()).toBe('2026-11-30T08:00:00.000Z');
    // 20:00 local plus two hours is 22:00 local: quiet. The step waits for 09:00 the next morning (the first five-minute mark after it is open).
    const evening = new Date('2026-11-30T14:30:00.000Z');
    const waited = stepRunAt(evening, 120);
    expect(isQuietAt(waited)).toBe(false);
    expect(waited.getTime()).toBeGreaterThan(evening.getTime() + 120 * 60_000);
    expect(waited.toISOString()).toBe('2026-12-01T03:30:00.000Z');
    // A different zone moves the same instant in or out of the quiet window.
    expect(stepRunAt(evening, 0, 'Asia/Dubai').toISOString()).toBe(evening.toISOString());
  });

  it('TEST-MSG-DRP-042 one job and one message key per enrolment and step, always the same, and safe for the database', () => {
    const e = 'dre_01JTESTENROLMENT00000001';
    expect(dripJobId(e, 1, 0)).toBe(dripJobId(e, 1, 0));
    expect(dripJobId(e, 1, 0)).not.toBe(dripJobId(e, 1, 1));
    expect(dripJobId(e, 1, 0)).not.toBe(dripJobId(e, 2, 0));
    expect(dripJobId(e, 3, 2)).toMatch(/^job_[A-Za-z0-9_-]+$/);
    expect(dripIdempotencyKey(e, 4)).toBe(`drip_${e}_p4`);
    expect(dripIdempotencyKey(e, 4)).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
    expect(dripIdempotencyKey(e, 1)).not.toBe(dripIdempotencyKey(e, 2));
    // The message key is shared with no stage message: they never name the same message.
    expect(dripIdempotencyKey(e, 1).startsWith('stage_')).toBe(false);
  });
});

describe('P4-08 drip: what the routes check before they reach the service', () => {
  const stub = {
    calls: 0,
    create: async () => {
      stub.calls += 1;
      throw new Error('should not be reached');
    },
    update: async () => {
      stub.calls += 1;
      throw new Error('should not be reached');
    },
    activate: async () => {
      stub.calls += 1;
      throw new Error('should not be reached');
    },
    pause: async () => {
      stub.calls += 1;
      throw new Error('should not be reached');
    },
    list: async () => {
      stub.calls += 1;
      throw new Error('should not be reached');
    },
  };
  const app = () => {
    const a = express();
    a.use(express.json());
    a.use(
      fakeAuth(
        testPrincipal({
          tenantId: TENANT,
          grants: [{ code: 'message_template.manage', scope: 'TENANT', branchIds: [] }],
        }),
      ),
    );
    a.use('/v1', createDripRouter(createTestDeps(), stub as unknown as DripService));
    a.use(errorHandler());
    return a;
  };
  const valid = {
    code: 'new-lead-nudge',
    name: 'Nudge',
    steps: [{ delayMinutes: 0, channel: 'SMS', templateCode: 'follow-up-one' }],
  };

  it('TEST-MSG-DRP-043 a create needs an Idempotency-Key and a valid body, a change needs If-Match, and none of that reaches the service', async () => {
    stub.calls = 0;
    expect((await request(app()).post('/v1/drip-campaigns').send(valid)).status).toBe(400);
    const key = 'idem_drip_unit_0001';
    expect(
      (await request(app()).post('/v1/drip-campaigns').set('Idempotency-Key', 'short').send(valid)).status,
    ).toBe(400);
    for (const bad of [
      { ...valid, steps: [] },
      { ...valid, code: 'AB' },
      { ...valid, steps: Array.from({ length: 8 }, () => valid.steps[0]) },
      { ...valid, steps: [{ ...valid.steps[0], channel: 'FAX' }] },
      { ...valid, entryEventType: 'lead.updated' },
    ]) {
      const res = await request(app()).post('/v1/drip-campaigns').set('Idempotency-Key', key).send(bad);
      expect(res.status, JSON.stringify(bad).slice(0, 80)).toBe(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect((await request(app()).patch('/v1/drip-campaigns/drp_x').send({ name: 'x' })).status).toBe(400);
    expect(
      (await request(app()).patch('/v1/drip-campaigns/drp_x').set('If-Match', '"1"').send({})).status,
    ).toBe(422);
    expect((await request(app()).post('/v1/drip-campaigns/drp_x/activation')).status).toBe(400);
    expect((await request(app()).post('/v1/drip-campaigns/drp_x/pause')).status).toBe(400);
    expect((await request(app()).get('/v1/drip-campaigns?limit=0')).status).toBe(422);
    expect(stub.calls).toBe(0);
  });

  it('TEST-MSG-DRP-044 without the audit and outbox services the routes refuse (503) rather than change a campaign unrecorded', async () => {
    const a = express();
    a.use(express.json());
    a.use(
      fakeAuth(
        testPrincipal({
          tenantId: TENANT,
          grants: [{ code: 'message_template.manage', scope: 'TENANT', branchIds: [] }],
        }),
      ),
    );
    const deps = createTestDeps();
    a.use(
      '/v1',
      createDripRouter({ ...deps, audit: undefined, outboxPort: undefined } as unknown as typeof deps),
    );
    a.use(errorHandler());
    const res = await request(a).get('/v1/drip-campaigns');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('DEPENDENCY_UNAVAILABLE');
  });
});

describe('P4-08 drip: the pieces are connected where the processes start', () => {
  const read = (file: string) => readFileSync(path.resolve(import.meta.dirname, '..', file), 'utf8');

  it('TEST-MSG-DRP-045 the step job is registered in the API process and the worker, and the relay hands events to the drip subscriber; the router is mounted', () => {
    for (const file of ['src/server.ts', 'src/worker.ts']) {
      expect(read(file), file).toMatch(/registerHandler\(DRIP_STEP_JOB, createDripStepJobHandler\(deps\)\)/);
    }
    expect(read('src/wiring.ts')).toMatch(/createDripSubscriber\(deps\)/);
    expect(read('src/modules/crm/messaging/router.ts')).toMatch(/router\.use\(createDripRouter\(deps\)\)/);
  });

  it('TEST-MSG-DRP-046 the four campaign events are registered, and an event name carries no number or text', () => {
    for (const type of [
      'drip_campaign.created',
      'drip_campaign.updated',
      'drip_campaign.activated',
      'drip_campaign.paused',
    ]) {
      expect(DOMAIN_EVENT_TYPES as readonly string[]).toContain(type);
      expect(type).toMatch(/^[a-z_]+\.[a-z_]+$/); // the outbox CHECK
    }
  });
});
