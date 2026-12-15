// Temporary-password accounts (owner: platform; decision 2026-12-10, replacing e-mail delivery for new tenants and staff when it is
// switched on with ACCOUNT_PROVISIONING=TEMP_PASSWORD). This file holds the port and the password generator only: it makes no network
// call and reads no secret, so any module may import it. The Supabase implementation is supabase-accounts.ts, imported by server.ts only.
import { randomInt } from 'node:crypto';

/** How long a temporary password stays usable for a first sign-in. The user must set their own password at that sign-in. */
export const TEMP_PASSWORD_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface TemporaryAccount {
  /** The Supabase Auth user id: the immutable subject of every token the account receives. */
  subject: string;
  /** Shown once to the administrator who created the account. Never stored, logged or audited. */
  temporaryPassword: string;
  /** True when an account with this e-mail already existed with this tenant's claim and was given a new password. */
  reused: boolean;
}

export interface AccountProvisionerPort {
  /**
   * Creates the sign-in account with a random password, the tenant claim and a "must change password" flag. An account that already
   * exists for the e-mail is reused only when it carries this tenant's claim; any other account is refused (EMAIL_NOT_AVAILABLE).
   */
  createWithTemporaryPassword(input: {
    email: string;
    displayName: string;
    tenantId: string;
  }): Promise<TemporaryAccount>;
  /** Sets a new random password on an account of this tenant and raises the "must change password" flag again. */
  resetTemporaryPassword(input: {
    subject: string;
    tenantId: string;
  }): Promise<{ temporaryPassword: string }>;
  /**
   * Changes the sign-in e-mail of the person's own account, after checking their current password. The new address is marked confirmed
   * (no e-mail is sent: delivery is unreliable, and the person is signed in and has just proved their password). Refused when another
   * account already uses the address.
   */
  changeEmail(input: {
    subject: string;
    tenantId: string;
    currentPassword: string;
    newEmail: string;
  }): Promise<void>;
  /** Deletes an account (used to undo a creation whose database step failed). A missing account counts as deleted. */
  deleteAccount(subject: string): Promise<void>;
}

const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER = 'abcdefghijkmnpqrstuvwxyz';
const DIGIT = '23456789';
const ALL = UPPER + LOWER + DIGIT;

const pick = (set: string): string => set[randomInt(set.length)]!;

/**
 * A random password of 16 letters and digits in four dash-separated groups (19 characters, about 90 bits), easy to read out and type:
 * no 0/O, 1/l/I. Always has an upper-case letter, a lower-case letter and a digit.
 */
export function generateTemporaryPassword(): string {
  for (;;) {
    const chars = Array.from({ length: 16 }, () => pick(ALL));
    const joined = chars.join('');
    if (/[A-Z]/.test(joined) && /[a-z]/.test(joined) && /\d/.test(joined)) {
      return [0, 4, 8, 12].map((i) => joined.slice(i, i + 4)).join('-');
    }
  }
}
