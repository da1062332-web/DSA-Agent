// API configuration from the environment (owner: Dev 1). Other lanes add their variables by PR.
import { z } from 'zod';
import { mfaMayBeDisabledHere } from './http/mfa-switch';
import { testAuthProblems } from './test-auth';
import { PRODUCTION_SECRET_VARIABLES, SECRET_MIN_LENGTH } from './secrets';
import { documentBackendProblems } from './document-guard';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const isLocalHost = (url: string) => {
  const host = new URL(url).hostname;
  return LOCAL_HOSTS.has(host) || host.endsWith('.localhost');
};

// Roles that bypass RLS; the API must never connect as them (ADR-SB-03).
const FORBIDDEN_DB_USERS = /^(postgres|supabase_admin|service_role)(\..*)?$/;

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    CORS_ALLOWED_ORIGINS: z
      .string()
      .default('')
      .transform((s) =>
        s
          .split(',')
          .map((o) => o.trim())
          .filter(Boolean),
      ),
    DATABASE_URL: z.string().url(),
    SUPABASE_URL: z.string().url(),
    /**
     * Identity binding (D5). true: a token whose subject is bound to no user may still be matched to a user by its e-mail address, as
     * before. false: a token is matched by its subject only. Set false once tools/identity-binding.ts reports every account bound.
     */
    // Unset means the default for the environment: on in development and test, off in production (see the transform at the end of this
    // schema). Turning it on in production can bind an account by e-mail address, so the owner checks the bindings first.
    IDENTITY_EMAIL_FALLBACK: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => (v === undefined ? undefined : v === 'true')),
    // Empty means unset: hosted projects sign tokens with asymmetric keys and leave this blank.
    SUPABASE_JWT_SECRET: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
    /**
     * Key material for what the API signs or encrypts itself: document view and download links, document archives, webhook signing
     * secrets at rest. At least 32 characters, the same on every API instance, required in production. Generate one with
     * `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
     */
    APP_SIGNING_SECRET: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(32).optional()),
    // Secrets for data at rest and blind indexes (src/secrets.ts). Each is required in production and checked below; development and test
    // use the labelled values in secrets.ts. Empty means unset.
    ENCRYPTION_KEY: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
    HMAC_SECRET: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
    MOBILE_HMAC_SECRET: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
    REC_HMAC_SALT: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
    DOCUMENT_UPLOAD_SESSION_SECRET: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
    TEST_TOKENS: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    /**
     * Turns on the background worker (outbox relay and job queue).
     * Set to false in multi-replica deployments where dedicated worker processes run instead.
     * Default: true (for single-instance or local dev).
     */
    BACKGROUND_WORKER_ENABLED: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    /**
     * In-memory cache TTL for resolved principals in milliseconds.
     * Eliminates redundant db transactions on every request. Default: 30000 (30 seconds).
     */
    PRINCIPAL_CACHE_TTL_MS: z.coerce.number().int().nonnegative().default(30_000),
    /** Development switch: skip MFA. Refused unless this is a local Supabase stack outside production (see http/mfa-switch.ts). */
    DISABLE_MFA: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    /** Set to false only while authenticator sign-in is off in the Supabase project: then no second factor can be asked for. */
    SUPABASE_MFA_ENABLED: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    /** Test login only: the fixed one-time code. Has no effect unless TEST_AUTH_ENABLED is true. */
    TEST_BYPASS_OTP: z.string().default('000000'),
    /**
     * Test login (the fixed one-time code, test users and test tokens). Off unless set to true, and then only against the local Supabase
     * stack, a local or approved test database, and a unique BYPASS_JWT_SECRET (see test-auth.ts). Never in production.
     */
    TEST_AUTH_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    /** Hosts of isolated test databases approved for test login, comma-separated. Local hosts need no entry. */
    TEST_DATABASE_HOSTS: z.string().optional(),
    /** Simulated messaging provider (email, SMS, WhatsApp). Test environments only: the server refuses to start with it in production. */
    ENABLE_MOCK_PROVIDERS: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    /** Secret for test-login tokens. Required with TEST_AUTH_ENABLED: no default, unique to the machine, never SUPABASE_JWT_SECRET. */
    BYPASS_JWT_SECRET: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
    /**
     * Where document files are kept (MOD-DOC, audit AUD-013; owner Dev 3). local: a folder on this machine, lost on a redeploy, for
     * development. s3: an S3-compatible bucket (AWS S3, the Supabase Storage S3 endpoint or MinIO) reached with its own access keys,
     * never the Supabase service-role key. Files are encrypted at rest with a key derived from APP_SIGNING_SECRET either way.
     */
    DOCUMENT_STORE: z.enum(['local', 's3']).default('local'),
    DOCUMENT_S3_ENDPOINT: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional()),
    DOCUMENT_S3_REGION: z.string().default('us-east-1'),
    DOCUMENT_S3_BUCKET: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
    DOCUMENT_S3_ACCESS_KEY_ID: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
    DOCUMENT_S3_SECRET_ACCESS_KEY: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
    /** clamd (ClamAV) that scans every document upload, as host or host:port (default port 3310). Unset: the signature check only. */
    CLAMAV_ADDRESS: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z
        .string()
        .regex(/^[A-Za-z0-9.-]+(:\d{1,5})?$/, 'must be host or host:port')
        .optional(),
    ),
    /** Allow uploads with file-signature checks only when ClamAV is not available. Defaults to false (strict) in production. */
    ALLOW_INSECURE_UPLOADS: z
      .preprocess((v) => v === 'true' || v === '1' || v === true, z.boolean())
      .default(false),
  })
  .superRefine((env, ctx) => {
    if (FORBIDDEN_DB_USERS.test(decodeURIComponent(new URL(env.DATABASE_URL).username))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['DATABASE_URL'],
        message: 'must connect as dsa_api, never as postgres or service_role (ADR-SB-03)',
      });
    }
    if (
      env.DISABLE_MFA &&
      !mfaMayBeDisabledHere({
        NODE_ENV: env.NODE_ENV,
        SUPABASE_URL: env.SUPABASE_URL,
        DATABASE_URL: env.DATABASE_URL,
        TEST_DATABASE_HOSTS: env.TEST_DATABASE_HOSTS,
      })
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['DISABLE_MFA'],
        message:
          'MFA can be disabled only against the local Supabase stack and a local or approved test database, and never in production; remove DISABLE_MFA',
      });
    }
    if (env.NODE_ENV === 'production' && !env.APP_SIGNING_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['APP_SIGNING_SECRET'],
        message:
          'is required in production (document links, archives and webhook secrets are signed or encrypted with it)',
      });
    }
    if (env.ENABLE_MOCK_PROVIDERS && env.NODE_ENV === 'production') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ENABLE_MOCK_PROVIDERS'],
        message: 'the simulated messaging provider is not allowed in production',
      });
    }
    if (env.TEST_TOKENS && !isLocalHost(env.SUPABASE_URL)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['TEST_TOKENS'],
        message: 'test tokens are allowed only against the local Supabase stack (Contracts §7)',
      });
    }
    if (env.DOCUMENT_STORE === 's3') {
      for (const name of [
        'DOCUMENT_S3_ENDPOINT',
        'DOCUMENT_S3_BUCKET',
        'DOCUMENT_S3_ACCESS_KEY_ID',
        'DOCUMENT_S3_SECRET_ACCESS_KEY',
      ] as const) {
        if (!env[name]) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [name],
            message: 'is required when DOCUMENT_STORE is s3',
          });
        }
      }
    }
    // P4-07: production keeps documents in a bucket and scans every upload; it does not start otherwise (document-guard.ts).
    for (const problem of documentBackendProblems(env)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [problem.name], message: problem.message });
    }
    if (env.TEST_AUTH_ENABLED) {
      for (const message of testAuthProblems(env)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['TEST_AUTH_ENABLED'], message });
      }
    }
    // Names only in the messages: a value is never echoed back in an error.
    if (env.NODE_ENV === 'production') {
      for (const name of PRODUCTION_SECRET_VARIABLES) {
        const value = env[name];
        if (value === undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [name],
            message: `is required in production (at least ${SECRET_MIN_LENGTH} characters)`,
          });
        } else if (value.length < SECRET_MIN_LENGTH) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [name],
            message: `must be at least ${SECRET_MIN_LENGTH} characters`,
          });
        }
      }
    }
  })
  .transform((env) => ({
    ...env,
    IDENTITY_EMAIL_FALLBACK: env.IDENTITY_EMAIL_FALLBACK ?? env.NODE_ENV !== 'production',
  }));

export type ApiConfig = z.infer<typeof EnvSchema>;

/**
 * Secrets the HTTP API never uses (ADR-SB-02, Architecture B). The service-role key belongs to the provisioning worker only. The local
 * apps/api/.env may still hold it for the provisioning tools, so the API removes it from its own process environment at start-up.
 */
export const PROVISIONING_ONLY_SECRETS = ['SUPABASE_SERVICE_ROLE_KEY'] as const;

/**
 * Owner decision 2026-12-10: when ACCOUNT_PROVISIONING=TEMP_PASSWORD the API itself creates sign-in accounts with a random temporary
 * password (accounts/supabase-accounts.ts). Only then does it keep the service-role key, in memory and never in process.env: this
 * returns the key to hold, and the scrub that follows removes it from the environment as before. Off (the default), it returns undefined.
 */
export function takeAccountProvisioningKey(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (env.ACCOUNT_PROVISIONING !== 'TEMP_PASSWORD') return undefined;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  return key && key.length >= 20 ? key : undefined;
}

/** Deletes the provisioning-only secrets from `env` and returns the names that were present. Never returns values. */
export function scrubProvisioningSecrets(env: NodeJS.ProcessEnv = process.env): string[] {
  const removed: string[] = [];
  for (const name of PROVISIONING_ONLY_SECRETS) {
    if (env[name] !== undefined) {
      delete env[name];
      removed.push(name);
    }
  }
  return removed;
}

/** Parses the environment. The error lists variable names and reasons only, never values. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid API configuration:\n${lines.join('\n')}`);
  }
  return parsed.data;
}
