// Unit tests: the owner picker offers only internal staff, and a partner portal login is never offered as a relationship owner.
import { describe, expect, it } from 'vitest';
import { isInternalStaff, USER_LOAD_ERROR, userListText } from './selectors';

describe('internal staff in pickers (TEST-PICK)', () => {
  it('TEST-PICK-001 a staff user can be picked as a relationship owner', () => {
    expect(isInternalStaff({ userType: 'STAFF' })).toBe(true);
  });

  it('TEST-PICK-002 a partner portal login cannot be picked as a relationship owner', () => {
    expect(isInternalStaff({ userType: 'CONNECTOR' })).toBe(false);
  });

  it('TEST-PICK-003 a user whose kind the API did not send is not treated as staff', () => {
    expect(isInternalStaff({})).toBe(false);
  });
});

describe('a user list that did not load (TEST-PICK)', () => {
  it('TEST-PICK-004 a failed load says so, and is not shown as an empty list', () => {
    expect(userListText(true, 'Who answers for this partner.')).toEqual({
      noOptions: USER_LOAD_ERROR,
      helper: USER_LOAD_ERROR,
    });
    expect(userListText(false, 'Who answers for this partner.')).toEqual({
      noOptions: 'No options',
      helper: 'Who answers for this partner.',
    });
  });
});
