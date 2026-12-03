// "Sign out other devices" on the Security page (owner: Dev 1, SUB-AUTH.03). Re-test 2 of the manual test report (2026-12-03), AUTH-03:
// the page said "Signed out of every other device." whatever happened. Supabase reports a failed sign-out in `error` rather than by
// throwing, and the page also turned a thrown error into the same success text, so a person could believe a lost or shared device was
// signed out when it was not. Only this device's other sessions are ended; this session and its stored copy stay.

export const OTHERS_SIGNED_OUT = 'Signed out of every other device.';
export const OTHERS_SIGN_OUT_FAILED =
  'Your other devices could not be signed out. Check your connection and try again.';

/** The part of the Supabase auth client this needs. */
export interface OthersSignOutClient {
  signOut(options: { scope: 'others' }): Promise<{ error: { message: string } | null }>;
}

/** Ends every other session of this account. Says it worked only when Supabase confirms it. */
export async function signOutOtherDevices(auth: OthersSignOutClient): Promise<{ ok: boolean; text: string }> {
  try {
    const { error } = await auth.signOut({ scope: 'others' });
    return error ? { ok: false, text: OTHERS_SIGN_OUT_FAILED } : { ok: true, text: OTHERS_SIGNED_OUT };
  } catch {
    return { ok: false, text: OTHERS_SIGN_OUT_FAILED };
  }
}
