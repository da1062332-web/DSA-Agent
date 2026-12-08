// KFS receipt form rules (migration 0174).
import { describe, expect, it } from 'vitest';
import { emptyKfsForm, kfsBody, kfsFormErrors } from './KfsReceiptCard';

describe('KFS receipt form', () => {
  it('TEST-KFS-UI-01 the body leaves out an empty reference; a future day and missing proof are errors', () => {
    const f = { ...emptyKfsForm('2026-12-08'), evidenceRef: ' synthetic-kfs-mail ' };
    expect(kfsBody(f)).toEqual({
      receivedOn: '2026-12-08',
      channel: 'EMAIL',
      evidenceRef: 'synthetic-kfs-mail',
    });
    expect(kfsFormErrors(f, '2026-12-08')).toEqual({});
    expect(Object.keys(kfsFormErrors({ ...f, receivedOn: '2026-12-09' }, '2026-12-08'))).toEqual([
      'receivedOn',
    ]);
    expect(Object.keys(kfsFormErrors(emptyKfsForm('2026-12-08'), '2026-12-08'))).toEqual(['evidenceRef']);
  });
});
