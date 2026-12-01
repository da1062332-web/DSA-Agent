// P3-02 web push transport (owner: Dipanshu; guest folder in MOD-NTF, reviewed by Dev 1). Signs with VAPID and encrypts the payload
// (aes128gcm) through the `web-push` package. The keys come from the environment (Render): VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and
// VAPID_SUBJECT (a mailto: or https: contact for the push services). Without all three, push is off: the routes still store
// subscriptions and GET /v1/me/push-config says enabled=false, so the web app does not offer the opt-in.
import type { PushPayload } from '@dsa/contracts';
import webpush from 'web-push';

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

/** The VAPID keys, or null when push is not configured. Never logged. */
export function readVapidConfig(env: NodeJS.ProcessEnv = process.env): VapidConfig | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  const subject = env.VAPID_SUBJECT?.trim();
  if (!publicKey || !privateKey || !subject) return null;
  if (!/^(mailto:|https:\/\/)/.test(subject)) return null;
  return { publicKey, privateKey, subject };
}

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** SENT: accepted by the push service. GONE: the browser unsubscribed (404/410), so the row is deleted. FAILED: anything else. */
export type PushOutcome = 'SENT' | 'GONE' | 'FAILED';

export interface PushTransport {
  send(target: PushTarget, payload: PushPayload): Promise<PushOutcome>;
}

/** Push through web-push with the given VAPID keys. A push lives 12 hours at the push service if the phone is off. */
export function webPushTransport(vapid: VapidConfig): PushTransport {
  return {
    async send(target, payload) {
      try {
        await webpush.sendNotification(
          { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
          JSON.stringify(payload),
          { vapidDetails: vapid, TTL: 12 * 3600, urgency: 'normal', timeout: 10_000 },
        );
        return 'SENT';
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        return status === 404 || status === 410 ? 'GONE' : 'FAILED';
      }
    },
  };
}

/** The production transport, or null (push off) when the VAPID variables are not all set. */
export function pushTransportFromEnv(env: NodeJS.ProcessEnv = process.env): PushTransport | null {
  const vapid = readVapidConfig(env);
  return vapid ? webPushTransport(vapid) : null;
}
