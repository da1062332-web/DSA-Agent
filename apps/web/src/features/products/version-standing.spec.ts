// Manual test re-test 2026-12-02, LND-04 / DEF-21: a version starting tomorrow was labelled HISTORICAL while the toast said "pinned as
// active", and a date clash read "effectiveFrom: not_after_latest".
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/client';
import {
  effectiveFromFor,
  localDate,
  versionErrorText,
  versionInForce,
  versionSavedMessage,
  versionStanding,
} from './version-standing';

const now = new Date('2026-12-02T10:30:00Z');
const v = (
  no: number,
  effectiveFrom: string,
  isCurrent = false,
  status: 'ACTIVE' | 'RETIRED' = 'ACTIVE',
) => ({
  versionNo: no,
  effectiveFrom,
  isCurrent,
  status,
});

describe('product version standing (DEF-21)', () => {
  it('TEST-UI-PRD-VER-01 in force, scheduled, superseded and retired are told apart', () => {
    expect(versionStanding(v(1, '2026-12-01T00:00:00Z', true), now)).toBe('IN_FORCE');
    expect(versionStanding(v(2, '2026-12-03T00:00:00Z'), now)).toBe('SCHEDULED');
    expect(versionStanding(v(1, '2026-11-01T00:00:00Z'), now)).toBe('SUPERSEDED');
    expect(versionStanding(v(1, '2026-11-01T00:00:00Z', false, 'RETIRED'), now)).toBe('RETIRED');
  });

  it('TEST-UI-PRD-VER-02 the version in force is the one the API marks, never the newest by default', () => {
    const versions = [v(2, '2026-12-03T00:00:00Z'), v(1, '2026-12-01T00:00:00Z', true)];
    expect(versionInForce(versions)?.versionNo).toBe(1);
    expect(versionInForce([v(1, '2026-12-03T00:00:00Z')])).toBeNull();
  });

  it('TEST-UI-PRD-VER-03 the saved message says when a later version comes into force, and what stays until then', () => {
    expect(
      versionSavedMessage(v(2, '2026-12-03T00:00:00Z'), now, v(1, '2026-12-01T00:00:00Z', true)),
    ).toMatch(/^Version 2 saved\. It comes into force on .+\. Version 1 stays in force until then\.$/);
    expect(versionSavedMessage(v(2, '2026-12-02T10:29:00Z'), now, null)).toBe(
      'Version 2 saved and now in force.',
    );
    expect(versionSavedMessage(v(2, '2026-12-03T00:00:00Z'), now, null)).not.toMatch(/pinned|active/i);
  });

  it('TEST-UI-PRD-VER-04 a date clash names the latest start date, not "not_after_latest"', () => {
    const err = new ApiError(
      'VALIDATION_ERROR',
      422,
      'The new version must take effect after the current latest version.',
      'c1',
      [{ field: 'effectiveFrom', issue: 'NOT_AFTER_LATEST' }],
    );
    const text = versionErrorText(err, [v(1, '2026-12-01T00:00:00Z'), v(2, '2026-12-03T00:00:00Z')]);
    expect(text).toMatch(
      /^A new version must start after the latest one, which starts on .+\. Pick a later date\.$/,
    );
    expect(text).not.toMatch(/not_after_latest|effectiveFrom/i);
  });

  it('TEST-UI-PRD-VER-05 today means from now; another date means the start of that day', () => {
    expect(effectiveFromFor(localDate(now), now)).toBe(now.toISOString());
    expect(new Date(effectiveFromFor('2026-12-10', now)).getTime()).toBe(
      new Date('2026-12-10T00:00:00').getTime(),
    );
  });

  it('TEST-UI-PRD-VER-06 re-test 2 2026-12-03: the product header shows Not set for a missing rate or fee, never made-up terms', () => {
    const page = readFileSync(path.join(import.meta.dirname, 'ProductDetailPage.tsx'), 'utf8');
    expect(page).not.toContain('Variable / Floating');
    expect(page).not.toContain('As applicable');
    expect(page).toMatch(/illustrativeRateText \|\| <NotSet \/>/);
    expect(page).toMatch(/feeText \|\| <NotSet \/>/);
  });
});
