// apps/web/src/features/workforce/workforce-view.ts — P3-04 (Devyani).
// The parts of the attendance screen worth testing without a DOM: what the browser's fix is called, how a located
// row reads, and asking for a position at all. This repo's web specs render to a string (no @testing-library/react),
// so logic that lives in a component body cannot be reached by a test; logic here can.
import type { AttendanceRecord, CheckInLocation } from './types';

/** How precise a fix has to be before it says anything about which building someone is in. */
const GOOD_FIX_METRES = 50;

export type FixQuality = 'good' | 'rough' | 'unknown';

export function fixQuality(accuracyM: number | null | undefined): FixQuality {
  if (accuracyM === null || accuracyM === undefined) return 'unknown';
  return accuracyM <= GOOD_FIX_METRES ? 'good' : 'rough';
}

/** "18 m" / "1.4 km": metres below a kilometre, because a 3,000 m fix reads as precise and is not. */
export function accuracyLabel(accuracyM: number | null | undefined): string | null {
  if (accuracyM === null || accuracyM === undefined) return null;
  return accuracyM < 1000 ? `${Math.round(accuracyM)} m` : `${(accuracyM / 1000).toFixed(1)} km`;
}

/**
 * What the Location column shows. Three distinct states, because they mean different things to whoever reads the log:
 * a coordinate, a consent that produced no fix, and no consent at all.
 */
export function locationLabel(
  row: Pick<AttendanceRecord, 'latitude' | 'longitude' | 'accuracyM' | 'locationConsentAt'>,
): string {
  if (row.latitude === null || row.longitude === null) {
    return row.locationConsentAt ? 'Shared, no fix' : 'Not shared';
  }
  const accuracy = accuracyLabel(row.accuracyM);
  const at = `${row.latitude.toFixed(5)}, ${row.longitude.toFixed(5)}`;
  return accuracy ? `${at} (±${accuracy})` : at;
}

/** A map link for a located row, so a manager can see where it was rather than read two numbers. */
export function mapHref(row: Pick<AttendanceRecord, 'latitude' | 'longitude'>): string | null {
  if (row.latitude === null || row.longitude === null) return null;
  return `https://www.openstreetmap.org/?mlat=${row.latitude}&mlon=${row.longitude}#map=17/${row.latitude}/${row.longitude}`;
}

export type LocationAttempt =
  | { ok: true; location: CheckInLocation }
  | { ok: false; reason: 'UNSUPPORTED' | 'DENIED' | 'UNAVAILABLE' | 'TIMEOUT' };

/**
 * Asks the browser where we are. Never throws and never rejects: a check-in must go through whether or not a fix
 * came back, so every failure is a value the caller can carry on from.
 */
export function requestLocation(timeoutMs = 10_000): Promise<LocationAttempt> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      resolve({ ok: false, reason: 'UNSUPPORTED' });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          ok: true,
          location: {
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracyM: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : undefined,
          },
        }),
      (err) =>
        resolve({
          ok: false,
          reason:
            err.code === err.PERMISSION_DENIED
              ? 'DENIED'
              : err.code === err.TIMEOUT
                ? 'TIMEOUT'
                : 'UNAVAILABLE',
        }),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 },
    );
  });
}

/** What to tell someone whose check-in was recorded without the location they agreed to share. */
export function attemptMessage(reason: Exclude<LocationAttempt, { ok: true }>['reason']): string {
  switch (reason) {
    case 'DENIED':
      return 'Checked in. Location was not shared because the browser refused the permission.';
    case 'UNSUPPORTED':
      return 'Checked in. This browser cannot report a location.';
    case 'TIMEOUT':
      return 'Checked in. The location took too long to arrive, so none was recorded.';
    default:
      return 'Checked in. No location was available, so none was recorded.';
  }
}
