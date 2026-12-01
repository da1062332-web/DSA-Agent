// apps/web/src/features/integrations/whatsapp-setup.ts — P3-03. What the Integrations screen needs to set a WhatsApp connection up: the
// starting configuration, and the callback URL a provider (Twilio) has to be told. React-free so plain tests can check it.
//
// The callback path is created by the server when the connection is saved (it is unguessable and not known before), so the first save has no
// statusCallbackUrl; the screen then shows the full URL and says whether the saved configuration already names it. The provider signs its
// callbacks over that exact URL, so the two must be the same text.
import type { IntegrationConnection } from '@dsa/contracts';

export const WHATSAPP_CAPABILITY = 'MESSAGING.WHATSAPP';
export const SMS_CAPABILITY = 'MESSAGING.SMS';

const SMS_CONFIG = '{\n  "senderId": "DSACRM",\n  "timeoutMs": 5000\n}';

/** The starting configuration for a capability. WhatsApp starts from the sender and the callback URL (empty until the first save). */
export function defaultConfigJson(capability: string, callbackUrl?: string | null): string {
  if (capability !== WHATSAPP_CAPABILITY) return SMS_CONFIG;
  return JSON.stringify(
    { whatsappFrom: '+14155238886', statusCallbackUrl: callbackUrl ?? '', timeoutMs: 10000 },
    null,
    2,
  );
}

/** The full URL for a callback path: the API's address followed by the path. Without an address only the path is known. */
export function callbackUrlOf(
  apiBase: string | undefined,
  webhookPath: string | null | undefined,
): string | null {
  if (!webhookPath) return null;
  const base = (apiBase ?? '').trim().replace(/\/+$/, '');
  return `${base}${webhookPath}`;
}

export type CallbackState =
  /** Not a WhatsApp connection: nothing to show. */
  | 'NOT_WHATSAPP'
  /** A WhatsApp connection with no callback path: it is not active (the path stops while the connection is inactive). */
  | 'NO_PATH'
  /** The saved statusCallbackUrl is the callback URL. */
  | 'MATCHES'
  /** No statusCallbackUrl is saved yet. */
  | 'MISSING'
  /** A statusCallbackUrl is saved but it is not this connection's callback URL. */
  | 'DIFFERS';

export function checkCallbackSetting(
  connection: Pick<IntegrationConnection, 'capability' | 'config' | 'webhookPath'>,
  apiBase: string | undefined,
): { state: CallbackState; url: string | null } {
  if (connection.capability.toUpperCase() !== WHATSAPP_CAPABILITY)
    return { state: 'NOT_WHATSAPP', url: null };
  const url = callbackUrlOf(apiBase, connection.webhookPath);
  if (url === null) return { state: 'NO_PATH', url: null };
  const saved = connection.config.statusCallbackUrl;
  if (typeof saved !== 'string' || saved.trim() === '') return { state: 'MISSING', url };
  return { state: saved.trim() === url ? 'MATCHES' : 'DIFFERS', url };
}

/** What the screen tells the person about the callback URL. */
export function callbackNotice(state: CallbackState): string | null {
  switch (state) {
    case 'MATCHES':
      return 'The provider is told this URL. Paste it into the provider as the callback for delivery receipts and replies.';
    case 'MISSING':
      return 'Edit the connection and set statusCallbackUrl to this URL, then paste it into the provider. Receipts and replies are rejected until both are done.';
    case 'DIFFERS':
      return 'statusCallbackUrl is not this URL. Receipts and replies are rejected until it is the same text the provider is calling.';
    case 'NO_PATH':
      return 'This connection has no callback path: it is not active.';
    case 'NOT_WHATSAPP':
      return null;
  }
}
