// TOTP checks in each kind of build (owner: Dev 1). A production build must never accept the fixed code, a stand-in factor or a
// stand-in enrolment, whatever the browser holds. Supabase is mocked: these tests say what the app does with its answers.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSupabase, isBypassActive } from './supabase';
import { enrolmentErrorMessage, startTotpEnrolment, verifiedTotpFactors, verifyTotp } from './totp';

vi.mock('./supabase', () => ({
  getSupabase: vi.fn(),
  isBypassActive: vi.fn(() => false),
}));

const invalidJwt = { message: 'invalid JWT: signature is invalid', status: 401 };

function supabaseWith(auth: Record<string, unknown>) {
  vi.mocked(getSupabase).mockReturnValue({ auth } as unknown as ReturnType<typeof getSupabase>);
}

afterEach(() => {
  vi.clearAllMocks();
  vi.mocked(isBypassActive).mockReturnValue(false);
  vi.unstubAllEnvs();
});

describe('TOTP in a production build', () => {
  beforeEach(() => {
    vi.stubEnv('PROD', true);
    vi.stubEnv('VITE_TEST_AUTH', 'true');
  });

  it('TEST-WEB-06 the fixed code is checked with Supabase like any other code', async () => {
    const challengeAndVerify = vi.fn().mockResolvedValue({ error: { message: 'Invalid TOTP code entered' } });
    supabaseWith({ mfa: { challengeAndVerify } });
    await expect(verifyTotp('factor-1', '000000')).rejects.toThrow(/did not match/);
    expect(challengeAndVerify).toHaveBeenCalledWith({ factorId: 'factor-1', code: '000000' });
  });

  it('TEST-WEB-07 a leftover test sign-in in the browser is not honoured', async () => {
    vi.mocked(isBypassActive).mockReturnValue(true);
    const challengeAndVerify = vi.fn().mockResolvedValue({ error: { message: 'Invalid TOTP code entered' } });
    supabaseWith({ mfa: { challengeAndVerify } });
    await expect(verifyTotp('factor-1', '123456')).rejects.toThrow(/did not match/);
    expect(challengeAndVerify).toHaveBeenCalled();
  });

  it('TEST-WEB-08 a real authenticator code is verified with Supabase', async () => {
    const challengeAndVerify = vi.fn().mockResolvedValue({ error: null });
    supabaseWith({ mfa: { challengeAndVerify } });
    await expect(verifyTotp('factor-1', '123456')).resolves.toBeUndefined();
    expect(challengeAndVerify).toHaveBeenCalledWith({ factorId: 'factor-1', code: '123456' });
  });

  it('TEST-WEB-09 an invalid session is an error, not a stand-in authenticator', async () => {
    supabaseWith({ mfa: { listFactors: vi.fn().mockResolvedValue({ data: null, error: invalidJwt }) } });
    await expect(verifiedTotpFactors()).rejects.toMatchObject({
      message: expect.stringMatching(/invalid JWT/),
    });
  });

  it('TEST-WEB-10 enrolment with an invalid session fails rather than showing a stand-in secret', async () => {
    supabaseWith({
      mfa: {
        listFactors: vi.fn().mockResolvedValue({ data: { all: [] }, error: null }),
        enroll: vi.fn().mockResolvedValue({ data: null, error: invalidJwt }),
      },
    });
    await expect(startTotpEnrolment('Authenticator')).rejects.toMatchObject({
      message: expect.stringMatching(/invalid JWT/),
    });
  });
});

describe('TOTP in a test build', () => {
  beforeEach(() => {
    vi.stubEnv('PROD', false);
    vi.stubEnv('VITE_TEST_AUTH', 'true');
  });

  it('TEST-WEB-11 the fixed code verifies without Supabase', async () => {
    const challengeAndVerify = vi.fn();
    supabaseWith({ mfa: { challengeAndVerify } });
    await expect(verifyTotp('factor-1', '000000')).resolves.toBeUndefined();
    expect(challengeAndVerify).not.toHaveBeenCalled();
  });

  it('TEST-WEB-13 enrolment picks a name no kept factor has', async () => {
    const enroll = vi.fn().mockResolvedValue({
      data: { id: 'factor-2', totp: { qr_code: 'qr', secret: 's' } },
      error: null,
    });
    supabaseWith({
      mfa: {
        listFactors: vi.fn().mockResolvedValue({
          data: {
            all: [
              {
                id: 'factor-1',
                factor_type: 'totp',
                status: 'verified',
                friendly_name: 'Authenticator 2026-11-24',
              },
            ],
          },
          error: null,
        }),
        unenroll: vi.fn(),
        enroll,
      },
    });
    await startTotpEnrolment('Authenticator 2026-11-24');
    expect(enroll).toHaveBeenCalledWith({
      factorType: 'totp',
      friendlyName: 'Authenticator 2026-11-24 (2)',
      issuer: 'DSA',
    });
  });

  it('TEST-WEB-14 the barcode carries the DSA-name-role label, not the site host, and keeps the secret', async () => {
    const enroll = vi.fn().mockResolvedValue({
      data: {
        id: 'factor-3',
        totp: {
          qr_code: 'data:image/svg+xml;utf-8,<svg>supabase</svg>',
          secret: 'JBSWY3DPEHPK3PXP',
          uri: 'otpauth://totp/DSA:sneha%40example.test?issuer=DSA&secret=JBSWY3DPEHPK3PXP',
        },
      },
      error: null,
    });
    supabaseWith({
      mfa: { listFactors: vi.fn().mockResolvedValue({ data: { all: [] }, error: null }), enroll },
    });
    const result = await startTotpEnrolment('DSA-Sneha Pawar-Finance Executive');
    expect(enroll).toHaveBeenCalledWith({
      factorType: 'totp',
      friendlyName: 'DSA-Sneha Pawar-Finance Executive',
      issuer: 'DSA',
    });
    expect(result.secret).toBe('JBSWY3DPEHPK3PXP');
    expect(result.qrCode).toMatch(/^<svg/);
    expect(result.qrCode).not.toContain('supabase');
  });

  it('TEST-WEB-15 the phone label does not carry the " (2)" that keeps factor names apart', async () => {
    const enroll = vi.fn().mockResolvedValue({
      data: {
        id: 'factor-4',
        totp: { qr_code: 'qr', secret: 's', uri: 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP' },
      },
      error: null,
    });
    supabaseWith({
      mfa: {
        listFactors: vi.fn().mockResolvedValue({
          data: {
            all: [
              { id: 'f1', factor_type: 'totp', status: 'verified', friendly_name: 'DSA-Sneha Pawar-Owner' },
            ],
          },
          error: null,
        }),
        unenroll: vi.fn(),
        enroll,
      },
    });
    const result = await startTotpEnrolment('DSA-Sneha Pawar-Owner');
    expect(enroll).toHaveBeenCalledWith(
      expect.objectContaining({ friendlyName: 'DSA-Sneha Pawar-Owner (2)' }),
    );
    expect(result.qrCode).toMatch(/^<svg/);
  });

  it('TEST-WEB-16 when no address comes back, Supabase’s own barcode is shown as sent', async () => {
    const enroll = vi.fn().mockResolvedValue({
      data: { id: 'factor-5', totp: { qr_code: 'data:image/svg+xml;utf-8,<svg>sent</svg>', secret: 's' } },
      error: null,
    });
    supabaseWith({
      mfa: { listFactors: vi.fn().mockResolvedValue({ data: { all: [] }, error: null }), enroll },
    });
    const result = await startTotpEnrolment('DSA-x');
    expect(result.qrCode).toBe('data:image/svg+xml;utf-8,<svg>sent</svg>');
  });

  it('TEST-WEB-12the stand-in factor is offered only while a test sign-in is active', async () => {
    supabaseWith({ mfa: { listFactors: vi.fn().mockResolvedValue({ data: { totp: [] }, error: null }) } });
    await expect(verifiedTotpFactors()).resolves.toEqual([]);

    vi.mocked(isBypassActive).mockReturnValue(true);
    await expect(verifiedTotpFactors()).resolves.toEqual([
      expect.objectContaining({ id: 'bypass-totp-factor', status: 'verified' }),
    ]);
  });
});

describe('set-up errors shown on the authenticator screen', () => {
  it('a session problem asks the person to sign in again, without showing token details', () => {
    const message = enrolmentErrorMessage(invalidJwt);
    expect(message).toMatch(/session has expired/);
    expect(message).not.toMatch(/JWT|signature/);
  });

  it('any other failure is shown as Supabase reports it', () => {
    expect(enrolmentErrorMessage({ message: 'MFA enrolment is not enabled for this project' })).toBe(
      'MFA enrolment is not enabled for this project',
    );
  });

  it('a failure with no message still tells the person what to do next', () => {
    expect(enrolmentErrorMessage(undefined)).toMatch(/Try again/);
    expect(enrolmentErrorMessage({})).toMatch(/Try again/);
  });
});
