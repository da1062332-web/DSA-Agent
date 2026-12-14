import { describe, expect, it } from 'vitest';
import { redactSensitivePayload } from './audit';

describe('audit payload redaction (TASK-105 / MOD-AUD)', () => {
  it('redacts sensitive keys such as password, token, secret, otp, pan, aadhaar', () => {
    const raw = {
      name: 'John Doe',
      password: 'superSecretPassword123',
      token: 'jwt.token.here',
      otp: '123456',
      nested: {
        api_key: 'sk_live_12345',
        client_secret: 'top_secret',
        status: 'ACTIVE',
      },
      list: [{ secret: 'nestedSecret' }, { safe: 42 }],
    };

    const redacted = redactSensitivePayload(raw) as Record<string, unknown>;
    expect(redacted.password).toBe('[REDACTED]');
    expect(redacted.token).toBe('[REDACTED]');
    expect(redacted.otp).toBe('[REDACTED]');
    expect((redacted.nested as Record<string, unknown>).api_key).toBe('[REDACTED]');
    expect((redacted.nested as Record<string, unknown>).client_secret).toBe('[REDACTED]');
    expect((redacted.nested as Record<string, unknown>).status).toBe('ACTIVE');
    expect(redacted.name).toBe('John Doe');

    const list = redacted.list as Array<Record<string, unknown>>;
    expect(list[0]!.secret).toBe('[REDACTED]');
    expect(list[1]!.safe).toBe(42);
  });

  it('redacts string values matching PAN and Aadhaar patterns', () => {
    const raw = {
      referenceCode: 'ABCDE1234F', // PAN pattern
      idNumber: '123456789012', // Aadhaar 12-digit pattern
      normalText: 'Regular text value',
    };

    const redacted = redactSensitivePayload(raw) as Record<string, unknown>;
    expect(redacted.referenceCode).toBe('[REDACTED]');
    expect(redacted.idNumber).toBe('[REDACTED]');
    expect(redacted.normalText).toBe('Regular text value');
  });

  it('handles null, undefined and primitive values safely', () => {
    expect(redactSensitivePayload(null)).toBeNull();
    expect(redactSensitivePayload(undefined)).toBeUndefined();
    expect(redactSensitivePayload(100)).toBe(100);
    expect(redactSensitivePayload(true)).toBe(true);
  });

  it('AUD-017 / DEF-R11-09 matches whole words of the key, so pincode and authorizedBy are kept', () => {
    const raw = {
      pincode: '400008',
      authorizedBy: 'usr_01',
      companyName: 'Synthetic Pvt Ltd',
      spanCount: 3,
      pin: '1234',
      pinHash: 'abc',
      authToken: 'x',
      accessToken: 'x',
      refresh_token: 'x',
      apiKey: 'x',
      private_key: 'x',
      accountNumber: '000000000001',
      card_number: '4111',
      panMasked: 'XXXXX1234X',
      clientSecret: 'x',
    };
    const r = redactSensitivePayload(raw) as Record<string, unknown>;
    expect(r.pincode).toBe('400008');
    expect(r.authorizedBy).toBe('usr_01');
    expect(r.companyName).toBe('Synthetic Pvt Ltd');
    expect(r.spanCount).toBe(3);
    for (const k of [
      'pin',
      'pinHash',
      'authToken',
      'accessToken',
      'refresh_token',
      'apiKey',
      'private_key',
      'accountNumber',
      'card_number',
      'panMasked',
      'clientSecret',
    ]) {
      expect(r[k], k).toBe('[REDACTED]');
    }
  });
});

describe('ADR-4D-10 S3 data embedded in free text', () => {
  // Before this, the value patterns were anchored, so they fired only when the sensitive value was the WHOLE field. A note or a
  // rejection reason carrying a PAN went into audit_event in clear — append-only, kept 365 days. The patterns now come from the one
  // definition in packages/contracts/src/s3-text.ts, which matches in text.

  it('AUD-S3-01 redacts a PAN inside a sentence and keeps the rest of the sentence', () => {
    expect(redactSensitivePayload('Verified PAN ABCDE1234F against bureau')).toBe(
      'Verified PAN [REDACTED] against bureau',
    );
  });

  it('AUD-S3-02 redacts an Aadhaar-shaped number, spaced or hyphenated', () => {
    expect(redactSensitivePayload('Aadhaar 1234 5678 9012 on file')).toBe('Aadhaar [REDACTED] on file');
    expect(redactSensitivePayload('id 1234-5678-9012 seen')).toBe('id [REDACTED] seen');
  });

  it('AUD-S3-03 redacts a bare 12-digit Aadhaar-shaped number', () => {
    expect(redactSensitivePayload('id 123456789012 on file')).toBe('id [REDACTED] on file');
  });

  it('AUD-S3-08 keeps a mobile number, which an audit payload exists to record', () => {
    // The generic 9-to-18-digit account pattern is not applied here on purpose: it cannot tell a bank account from a mobile, and a
    // customer.updated event recording "phone changed from X to Y" is exactly what audit_event is for. Account-shaped FIELDS are still
    // redacted by key (accountNumber, card_number). See the note on S3_GLOBAL_PATTERNS.
    expect(redactSensitivePayload('9876543210')).toBe('9876543210');
    expect(redactSensitivePayload('called 9876543210 twice')).toBe('called 9876543210 twice');
    expect((redactSensitivePayload({ phone: '9876543210' }) as { phone: string }).phone).toBe('9876543210');
    expect(
      (redactSensitivePayload({ accountNumber: '9876543210' }) as { accountNumber: string }).accountNumber,
    ).toBe('[REDACTED]');
  });

  it('AUD-S3-04 redacts a date of birth written after its key', () => {
    expect(redactSensitivePayload('dob: 1990-01-31 recorded')).toBe('[REDACTED] recorded');
  });

  it('AUD-S3-05 redacts the whole value when it carries a credential, not just the label', () => {
    expect(redactSensitivePayload('Authorization: Bearer abc.def.ghi')).toBe('[REDACTED]');
    expect(redactSensitivePayload('token eyJhbGciOi.eyJzdWIi.sIG5hbWUi')).toBe('[REDACTED]');
  });

  it('AUD-S3-06 leaves ordinary text and short numbers alone', () => {
    expect(redactSensitivePayload('Loan approved for 50000')).toBe('Loan approved for 50000');
    expect(redactSensitivePayload('pincode 400008')).toBe('pincode 400008');
    expect(redactSensitivePayload('Status moved to SANCTIONED')).toBe('Status moved to SANCTIONED');
  });

  it('AUD-S3-07 reaches S3 data nested in objects and arrays', () => {
    const raw = { note: 'PAN ABCDE1234F', items: [{ comment: 'see dob: 1990-01-31' }] };
    const r = redactSensitivePayload(raw) as { note: string; items: Array<{ comment: string }> };
    expect(r.note).toBe('PAN [REDACTED]');
    expect(r.items[0]!.comment).toBe('see [REDACTED]');
  });
});

describe('record IDs in audit payloads', () => {
  it('TEST-AUD-ID keeps a record ID whose random part looks like a PAN, and still masks a PAN in text', () => {
    // Synthetic: the ID's random part spells the shape AAAAA9999A.
    const id = 'fdc_01M9SFT5WWNF4DNGYK6754M93Z';
    expect(redactSensitivePayload({ disclosureId: id })).toEqual({ disclosureId: id });
    expect(redactSensitivePayload('Verified ABCDE1234F today')).toBe('Verified [REDACTED] today');
  });
});
