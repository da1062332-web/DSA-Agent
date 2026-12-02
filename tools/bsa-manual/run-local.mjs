// P4-15 manual test launcher. LOCAL ONLY. Synthetic data only.
// Starts one process against the local Supabase stack, never the hosted one:
//   node tools/bsa-manual/run-local.mjs api      # API on :3100 (apps/api/.env.e2e + test sign-in)
//   node tools/bsa-manual/run-local.mjs worker   # background worker (BANK_ANALYSIS_POLL, outbox relay)
//   node tools/bsa-manual/run-local.mjs web      # web on :5180 (Vite mode e2e + test sign-in, code 000000)
// apps/api/.env points at the hosted database, so this launcher reads apps/api/.env.e2e instead and refuses a non-local DATABASE_URL.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const which = process.argv[2];
const apiEnvFile = path.join(root, 'apps/api/.env.e2e');

function readEnvFile(file) {
  const out = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

const fileEnv = readEnvFile(apiEnvFile);
const dbHost = new URL(fileEnv.DATABASE_URL).hostname;
if (!['127.0.0.1', 'localhost', '::1'].includes(dbHost)) throw new Error(`Refusing: DATABASE_URL host ${dbHost} is not local`);

// A per-run secret for test sign-in tokens. Generated here, never stored.
const bypassSecret = process.env.BYPASS_JWT_SECRET ?? crypto.randomBytes(32).toString('hex');
const apiEnv = {
  ...process.env,
  ...fileEnv,
  NODE_ENV: 'development',
  PORT: '3100',
  CORS_ALLOWED_ORIGINS: 'http://localhost:5180',
  TEST_AUTH_ENABLED: 'true',
  BYPASS_JWT_SECRET: bypassSecret,
  ENABLE_MOCK_PROVIDERS: 'true',
};

const cmds = {
  api: { cwd: 'apps/api', cmd: 'npx', args: ['tsx', 'src/server.ts'], env: apiEnv },
  worker: { cwd: 'apps/api', cmd: 'npx', args: ['tsx', 'src/worker.ts'], env: apiEnv },
  web: {
    cwd: 'apps/web',
    cmd: 'npx',
    args: ['vite', '--mode', 'e2e', '--port', '5180', '--strictPort'],
    env: { ...process.env, VITE_TEST_AUTH: 'true', VITE_DISABLE_MFA: 'true', VITE_API_BASE_URL: 'http://localhost:3100' },
  },
};
const c = cmds[which];
if (!c) throw new Error('usage: run-local.mjs api|worker|web');
const child = spawn(c.cmd, c.args, { cwd: path.join(root, c.cwd), env: c.env, stdio: 'inherit', shell: process.platform === 'win32' });
child.on('exit', (code) => process.exit(code ?? 0));
