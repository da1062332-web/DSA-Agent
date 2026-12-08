// apps/api/src/modules/crm/feedback/link.ts — owner: Prathamesh (task F-07; built by Bhushan). The customer's feedback link: a signed token
// in the pattern of the P3-05 status link, with a key of its own, so a status link is never accepted here and the reverse. The token names the
// tenant, the feedback request and its expiry; the request also stores the sha256 of the token, so the link is single use and a link signed
// for a request is the only one it accepts. The key is derived from HMAC_SECRET, which the API and the worker share.
import crypto from 'node:crypto';
import { blindIndexKeys } from '../../../secrets';

export interface FeedbackLinkClaims {
  /** tenant */
  t: string;
  /** feedback request id */
  r: string;
  /** expiry, epoch seconds */
  e: number;
}

/** How long a feedback link stays open after it is scheduled. */
export const FEEDBACK_LINK_TTL_DAYS = 14;

export class FeedbackLinkSigner {
  private readonly key: Buffer;

  constructor(secret: string) {
    this.key = crypto.createHmac('sha256', secret).update('dsa:feedback-links:v1').digest();
  }

  sign(claims: FeedbackLinkClaims): string {
    const body = Buffer.from(JSON.stringify({ t: claims.t, r: claims.r, e: claims.e })).toString('base64url');
    const sig = crypto.createHmac('sha256', this.key).update(body).digest('base64url');
    return `${body}.${sig}`;
  }

  /** The claims of a genuine, unexpired token, or null. One token has one spelling. */
  verify(token: string, nowSeconds: number): FeedbackLinkClaims | null {
    const [body, sig, extra] = token.split('.');
    if (!body || !sig || extra !== undefined || token.length > 600) return null;
    const expected = crypto.createHmac('sha256', this.key).update(body).digest();
    const given = Buffer.from(sig, 'base64url');
    if (given.toString('base64url') !== sig) return null;
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
    try {
      const c = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Partial<FeedbackLinkClaims>;
      if (typeof c.t !== 'string' || typeof c.r !== 'string' || typeof c.e !== 'number') return null;
      return c.e > nowSeconds ? { t: c.t, r: c.r, e: c.e } : null;
    } catch {
      return null;
    }
  }
}

/** The signer for this deployment. */
export const feedbackLinkSigner = (): FeedbackLinkSigner =>
  new FeedbackLinkSigner(blindIndexKeys('HMAC_SECRET').current);

/** What the request stores of a token. */
export const feedbackTokenHash = (token: string): string =>
  crypto.createHash('sha256').update(token).digest('hex');
