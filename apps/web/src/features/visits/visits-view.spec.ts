// F-06 field visits: the plain rules the screens show.
import { describe, expect, it } from 'vitest';
import {
  addDays,
  canCancel,
  canMark,
  dayLabel,
  istToday,
  progressLabel,
  statusColor,
  totals,
  visitMapHref,
} from './visits-view';

describe('TEST-VIS-WEB visit view rules', () => {
  it('TEST-VIS-WEB-01 today is the calendar date in India, not in UTC', () => {
    // 20:00 UTC on 6 Dec is 01:30 on 7 Dec in India.
    expect(istToday(new Date('2026-12-06T20:00:00.000Z'))).toBe('2026-12-07');
    expect(istToday(new Date('2026-12-06T10:00:00.000Z'))).toBe('2026-12-06');
  });

  it('TEST-VIS-WEB-02 days are added without time-zone drift', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(dayLabel('2026-12-07')).toContain('7');
  });

  it('TEST-VIS-WEB-03 a visit can be marked only while planned and once its day has come', () => {
    expect(canMark({ status: 'PLANNED', visitDate: '2026-12-07' }, '2026-12-07')).toBe(true);
    expect(canMark({ status: 'PLANNED', visitDate: '2026-12-06' }, '2026-12-07')).toBe(true);
    expect(canMark({ status: 'PLANNED', visitDate: '2026-12-08' }, '2026-12-07')).toBe(false);
    expect(canMark({ status: 'DONE', visitDate: '2026-12-07' }, '2026-12-07')).toBe(false);
    expect(canCancel({ status: 'PLANNED' })).toBe(true);
    expect(canCancel({ status: 'MISSED' })).toBe(false);
  });

  it('TEST-VIS-WEB-04 a map link exists only for a visit with a recorded location', () => {
    expect(visitMapHref({ latitude: null, longitude: null })).toBeNull();
    expect(visitMapHref({ latitude: 19.076, longitude: null })).toBeNull();
    expect(visitMapHref({ latitude: 19.076, longitude: 72.8777 })).toContain('mlat=19.076&mlon=72.8777');
  });

  it('TEST-VIS-WEB-05 progress counts visited out of the visits that count, and totals add up', () => {
    expect(progressLabel({ planned: 1, done: 2, missed: 1 })).toBe('2 of 4');
    expect(
      totals([
        { ownerUserId: 'a', planned: 1, done: 2, missed: 0, cancelled: 1 },
        { ownerUserId: 'b', planned: 0, done: 1, missed: 3, cancelled: 0 },
      ]),
    ).toEqual({ planned: 1, done: 3, missed: 3, cancelled: 1 });
    expect(statusColor('DONE')).toBe('success');
    expect(statusColor('MISSED')).toBe('error');
  });
});
