// /v1 authentication (owner: Dev 1, TASK-102). Verifies the Supabase access token, resolves the Principal and
// sets req.ctx. The tenant comes only from the token (FR-TEN-007); tenant ids in path, query or body are ignored.
// Mandatory two-step verification (SUB-AUTH.02): a principal whose role requires MFA must present an aal2 token on
// every /v1 call except GET /v1/me, which the web app uses to find out where to send them.
import { AppError } from '@dsa/contracts';
import { requiresMfa, type PrincipalResolver, type TokenVerifier } from '@dsa/kernel';
import type { RequestHandler } from 'express';
import { secondFactorSkipped } from './mfa-switch';
import type { SessionChecker } from './session-check';

const BEARER = /^Bearer ([A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+)$/;

export function supabaseAuth(deps: {
  verifier: TokenVerifier;
  resolver: PrincipalResolver;
  /** Refuses the token of a signed-out session (manual test re-test 7, AUTH-03, DEF-23). Optional so route tests need no database. */
  sessions?: SessionChecker;
}): RequestHandler {
  return async (req, _res, next) => {
    try {
      // AUD-021: the token is read from the Authorization header only. A token in the query string would leak through proxies,
      // browser history and referrers; file links use their own signed URLs under /public/v1 instead.
      const raw = BEARER.exec(req.get('authorization') ?? '')?.[1];
      if (!raw) throw AppError.of('UNAUTHENTICATED', 'Missing or invalid access token.');

      const now = new Date();
      const token = await deps.verifier.verify(raw);
      // A signed-out session ("Sign out other devices", sign-out) keeps a valid token for up to an hour: refuse it now. The web app signs
      // the person out on this 401. A token without a session id (local test tools) has nothing to check.
      if (
        deps.sessions &&
        token.sessionId &&
        (await deps.sessions.isActive(token.sessionId, token.subject)) === false
      ) {
        throw AppError.of('UNAUTHENTICATED', 'This session has been signed out. Sign in again.');
      }
      const principal = await deps.resolver.resolve(token, { correlationId: req.correlationId, now });
      const profileOnly = req.method === 'GET' && (req.path === '/me' || req.path === '/v1/me');
      // The developer switch is honoured only against a local stack; the project setting applies to any project (see mfa-switch.ts).
      const skipMfa = secondFactorSkipped();
      if (!skipMfa && requiresMfa(principal) && token.aal !== 'aal2' && !profileOnly) {
        throw AppError.of(
          'STEP_UP_REQUIRED',
          'Two-step verification is required for your role. Enter a code from your authenticator app.',
        );
      }
      req.ctx = {
        principal,
        correlationId: req.correlationId,
        now,
        ip: req.ip,
        userAgent: req.get('user-agent'),
      };
      next();
    } catch (err) {
      next(err);
    }
  };
}
