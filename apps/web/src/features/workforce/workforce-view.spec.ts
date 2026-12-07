// apps/web/src/features/workforce/workforce-view.spec.ts — P3-04 (Devyani).
// The screen's own logic, tested without a DOM: this repo's web specs render to a string, so anything inside a
// component body is out of reach of a test and lives in workforce-view.ts instead.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  accuracyLabel,
  attemptMessage,
  fixQuality,
  locationLabel,
  mapHref,
  requestLocation,
} from './workforce-view';

const row = (over: Partial<Parameters<typeof locationLabel>[0]> = {}) => ({
  latitude: null,
  longitude: null,
  accuracyM: null,
  locationConsentAt: null,
  ...over,
});

describe('P3-04 attendance location display', () => {
  it('TEST-WRK-VIEW-01 tells the three states apart, because they mean different things', () => {
    // No consent at all.
    expect(locationLabel(row())).toBe('Not shared');
    // Consented, but the browser produced no fix — a basement, not a refusal. Worth distinguishing: the first is a
    // choice the staff member made, the second is a limitation nobody chose.
    expect(locationLabel(row({ locationConsentAt: '2026-12-01T04:00:00.000Z' }))).toBe('Shared, no fix');
    expect(
      locationLabel(
        row({
          latitude: 19.07609,
          longitude: 72.87769,
          accuracyM: 18.4,
          locationConsentAt: '2026-12-01T04:00:00.000Z',
        }),
      ),
    ).toBe('19.07609, 72.87769 (±18 m)');
  });

  it('TEST-WRK-VIEW-02 reads a rough fix in kilometres, so it cannot pass for a precise one', () => {
    expect(accuracyLabel(18.4)).toBe('18 m');
    expect(accuracyLabel(999)).toBe('999 m');
    // 3,000 m would read as a precise-looking number; 3.0 km does not.
    expect(accuracyLabel(3000)).toBe('3.0 km');
    expect(accuracyLabel(null)).toBeNull();
  });

  it('TEST-WRK-VIEW-03 flags a fix too rough to place somebody at a building', () => {
    expect(fixQuality(18)).toBe('good');
    expect(fixQuality(50)).toBe('good');
    expect(fixQuality(51)).toBe('rough');
    expect(fixQuality(null)).toBe('unknown');
  });

  it('TEST-WRK-VIEW-04 links a located row to a map and an unlocated one to nothing', () => {
    expect(mapHref(row({ latitude: 19.076, longitude: 72.8777 }))).toContain('mlat=19.076');
    expect(mapHref(row())).toBeNull();
  });
});

describe('P3-04 asking the browser where we are', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('TEST-WRK-VIEW-05 returns the fix when the browser gives one', async () => {
    vi.stubGlobal('navigator', {
      geolocation: {
        getCurrentPosition: (ok: (p: unknown) => void) =>
          ok({ coords: { latitude: 19.076, longitude: 72.8777, accuracy: 18.4 } }),
      },
    });

    const attempt = await requestLocation();
    expect(attempt).toEqual({
      ok: true,
      location: { latitude: 19.076, longitude: 72.8777, accuracyM: 18.4 },
    });
  });

  it('TEST-WRK-VIEW-06 never rejects, so a refused permission cannot stop a check-in', async () => {
    vi.stubGlobal('navigator', {
      geolocation: {
        getCurrentPosition: (_ok: unknown, fail: (e: unknown) => void) =>
          fail({ code: 1, PERMISSION_DENIED: 1, TIMEOUT: 3 }),
      },
    });

    // A rejected promise here would surface as a failed check-in, which is the one outcome that must not happen:
    // someone who declines to share their location still has to be able to start their day.
    const attempt = await requestLocation();
    expect(attempt).toEqual({ ok: false, reason: 'DENIED' });
    expect(attemptMessage('DENIED')).toContain('Checked in');
  });

  it('TEST-WRK-VIEW-07 handles a browser with no geolocation at all', async () => {
    vi.stubGlobal('navigator', {});
    expect(await requestLocation()).toEqual({ ok: false, reason: 'UNSUPPORTED' });
  });

  it('TEST-WRK-VIEW-08 every failure says the check-in went through', () => {
    // The message is the only thing that stops someone believing their visit was proved when it was not.
    for (const reason of ['DENIED', 'UNSUPPORTED', 'TIMEOUT', 'UNAVAILABLE'] as const) {
      expect(attemptMessage(reason)).toMatch(/^Checked in/);
    }
  });

  it('TEST-WRK-VIEW-09 drops an accuracy the browser reports as not a number', async () => {
    vi.stubGlobal('navigator', {
      geolocation: {
        getCurrentPosition: (ok: (p: unknown) => void) =>
          ok({ coords: { latitude: 19.076, longitude: 72.8777, accuracy: Number.NaN } }),
      },
    });

    const attempt = await requestLocation();
    // undefined, not NaN: NaN would fail the schema at the API and lose the whole location.
    expect(attempt).toEqual({
      ok: true,
      location: { latitude: 19.076, longitude: 72.8777, accuracyM: undefined },
    });
  });
});
