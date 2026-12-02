// Where a product's terms version stands (owner: Dev 3; MOD-PRD). Pure, no React. Manual test re-test 2026-12-02, LND-04 / DEF-21: a version
// that starts tomorrow was labelled HISTORICAL while the toast said "pinned as active", and a date clash showed "effectiveFrom: not_after_latest".
// The API decides what is in force (isCurrent: the ACTIVE version with the latest effective date already reached); this file only words it.
import { ApiError, errorText } from '../../api/client';
import type { ProductVersion } from './types';

export type VersionStanding = 'IN_FORCE' | 'SCHEDULED' | 'RETIRED' | 'SUPERSEDED';

export const STANDING_LABEL: Record<VersionStanding, string> = {
  IN_FORCE: 'In force',
  SCHEDULED: 'Scheduled',
  RETIRED: 'Retired',
  SUPERSEDED: 'Superseded',
};

export const STANDING_COLOR: Record<VersionStanding, 'success' | 'info' | 'default'> = {
  IN_FORCE: 'success',
  SCHEDULED: 'info',
  RETIRED: 'default',
  SUPERSEDED: 'default',
};

type VersionLike = Pick<ProductVersion, 'effectiveFrom' | 'isCurrent' | 'status'>;

/** In force (the API says so), scheduled (ACTIVE, starts later), retired, or superseded by a later version already in force. */
export function versionStanding(v: VersionLike, now: Date): VersionStanding {
  if (v.isCurrent) return 'IN_FORCE';
  if (v.status === 'RETIRED') return 'RETIRED';
  if (new Date(v.effectiveFrom).getTime() > now.getTime()) return 'SCHEDULED';
  return 'SUPERSEDED';
}

/** The version in force, or null when none has started yet (only a scheduled one exists). Never the newest by default. */
export function versionInForce<T extends VersionLike>(versions: readonly T[]): T | null {
  return versions.find((v) => v.isCurrent) ?? null;
}

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** What the person is told after saving a version: in force now, or from which date (and what stays in force until then). */
export function versionSavedMessage(
  saved: Pick<ProductVersion, 'versionNo' | 'effectiveFrom'>,
  now: Date,
  inForce: Pick<ProductVersion, 'versionNo'> | null,
): string {
  if (new Date(saved.effectiveFrom).getTime() > now.getTime()) {
    const until = inForce ? ` Version ${inForce.versionNo} stays in force until then.` : '';
    return `Version ${saved.versionNo} saved. It comes into force on ${day(saved.effectiveFrom)}.${until}`;
  }
  return `Version ${saved.versionNo} saved and now in force.`;
}

/** A refused version in words. A start date not after the latest version's names that date instead of "not_after_latest". */
export function versionErrorText(
  err: unknown,
  versions: readonly Pick<ProductVersion, 'effectiveFrom'>[],
): string {
  if (err instanceof ApiError && err.details.some((d) => d.issue === 'NOT_AFTER_LATEST')) {
    const latest = versions
      .map((v) => v.effectiveFrom)
      .sort()
      .at(-1);
    return latest
      ? `A new version must start after the latest one, which starts on ${day(latest)}. Pick a later date.`
      : 'A new version must start after the latest one. Pick a later date.';
  }
  return errorText(err);
}

/** Today's date in the person's own time zone, as a date input holds it (YYYY-MM-DD). */
export function localDate(now: Date): string {
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

/**
 * The effective start sent for a date picked in the form. Today means "from now" (the day's midnight would fall before a version made
 * earlier today, and be refused); any other date means the start of that day in the person's time zone.
 */
export function effectiveFromFor(date: string, now: Date): string {
  return date === localDate(now) ? now.toISOString() : new Date(`${date}T00:00:00`).toISOString();
}
