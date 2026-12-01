// P3-03: what the Integrations screen needs to set a WhatsApp connection up: the starting settings and the callback URL.
import { describe, expect, it } from 'vitest';
import { callbackNotice, callbackUrlOf, checkCallbackSetting, defaultConfigJson } from './whatsapp-setup';

const PATH = '/public/v1/webhooks/messaging/twilio/wa_AbCdEfGhIjKlMnOpQrStUvWx';
const BASE = 'https://api.example.test';
const conn = (
  config: Record<string, unknown>,
  webhookPath: string | null = PATH,
  capability = 'MESSAGING.WHATSAPP',
) => ({
  capability,
  config,
  webhookPath,
});

describe('P3-03 WhatsApp setup on the Integrations screen', () => {
  it('TEST-MSG-WA-080 a WhatsApp connection starts from the sender and the callback URL; any other capability keeps its own starting settings', () => {
    expect(JSON.parse(defaultConfigJson('MESSAGING.WHATSAPP'))).toEqual({
      whatsappFrom: '+14155238886',
      statusCallbackUrl: '',
      timeoutMs: 10000,
    });
    expect(JSON.parse(defaultConfigJson('MESSAGING.WHATSAPP', `${BASE}${PATH}`)).statusCallbackUrl).toBe(
      `${BASE}${PATH}`,
    );
    expect(JSON.parse(defaultConfigJson('MESSAGING.SMS'))).toEqual({ senderId: 'DSACRM', timeoutMs: 5000 });
    expect(JSON.parse(defaultConfigJson('VERIFICATION.PAN'))).toEqual({
      senderId: 'DSACRM',
      timeoutMs: 5000,
    });
    // A starting setting never holds a secret.
    expect(defaultConfigJson('MESSAGING.WHATSAPP')).not.toMatch(/token|secret|password|key/i);
  });

  it('TEST-MSG-WA-081 the callback URL is the API address followed by the path, with one slash between them', () => {
    expect(callbackUrlOf(BASE, PATH)).toBe(`${BASE}${PATH}`);
    expect(callbackUrlOf(`${BASE}/`, PATH)).toBe(`${BASE}${PATH}`);
    expect(callbackUrlOf(undefined, PATH)).toBe(PATH);
    expect(callbackUrlOf(BASE, null)).toBeNull();
    expect(callbackUrlOf(BASE, '')).toBeNull();
  });

  it('TEST-MSG-WA-082 the screen says whether the saved settings name the callback URL: matching, missing, different, or no path', () => {
    const url = `${BASE}${PATH}`;
    expect(checkCallbackSetting(conn({ statusCallbackUrl: url }), BASE)).toEqual({ state: 'MATCHES', url });
    expect(checkCallbackSetting(conn({ statusCallbackUrl: ` ${url} ` }), BASE).state).toBe('MATCHES');
    expect(checkCallbackSetting(conn({}), BASE)).toEqual({ state: 'MISSING', url });
    expect(checkCallbackSetting(conn({ statusCallbackUrl: '' }), BASE).state).toBe('MISSING');
    expect(
      checkCallbackSetting(conn({ statusCallbackUrl: 'https://other.example.test/x' }), BASE).state,
    ).toBe('DIFFERS');
    expect(checkCallbackSetting(conn({}, null), BASE)).toEqual({ state: 'NO_PATH', url: null });
    expect(checkCallbackSetting(conn({}, PATH, 'MESSAGING.SMS'), BASE)).toEqual({
      state: 'NOT_WHATSAPP',
      url: null,
    });
  });

  it('TEST-MSG-WA-083 every state has words for the person, and a state that is not a problem says what to do next', () => {
    expect(callbackNotice('NOT_WHATSAPP')).toBeNull();
    for (const state of ['MATCHES', 'MISSING', 'DIFFERS', 'NO_PATH'] as const)
      expect(callbackNotice(state)).toEqual(expect.any(String));
    expect(callbackNotice('MISSING')).toContain('statusCallbackUrl');
    expect(callbackNotice('DIFFERS')).toContain('rejected');
    expect(callbackNotice('MATCHES')).toContain('Paste it into the provider');
  });
});
