// apps/api/src/document-guard.ts — owner: Prathamesh (P4-07, documents lane); config.ts and server.ts call it (Dev 1's files, minimal additive edits).
// Documents are safe at volume only when the files are kept in a bucket and every upload is scanned for malware. In production the API therefore
// refuses to start unless:
//   * DOCUMENT_STORE is s3 (a file on local disk is lost on a redeploy and is not shared by the instances), and its S3 settings are complete
//     (config.ts already checks the settings; this adds the production rule);
//   * CLAMAV_ADDRESS names a malware scanner, and ALLOW_INSECURE_UPLOADS is off (that switch lets a file through on its signature alone);
//   * the scanner answers PING when the process starts (documentScannerBootProblem).
// Outside production nothing changes: local disk and the signature check stay available for development and tests. Messages name the setting,
// never its value.
import { clamdPing } from './modules/origination/applications/document-backends';

export interface DocumentGuardEnv {
  NODE_ENV: 'development' | 'test' | 'production';
  DOCUMENT_STORE: 'local' | 's3';
  CLAMAV_ADDRESS?: string | undefined;
  ALLOW_INSECURE_UPLOADS: boolean;
}

export interface DocumentGuardProblem {
  /** The environment variable that is wrong. */
  name: string;
  message: string;
}

/** What is wrong with the document settings for this environment. Empty outside production. */
export function documentBackendProblems(env: DocumentGuardEnv): DocumentGuardProblem[] {
  if (env.NODE_ENV !== 'production') return [];
  const problems: DocumentGuardProblem[] = [];
  if (env.DOCUMENT_STORE !== 's3') {
    problems.push({
      name: 'DOCUMENT_STORE',
      message:
        'must be s3 in production: document files on local disk are lost on a redeploy and are not shared by the instances',
    });
  }
  if (!env.CLAMAV_ADDRESS) {
    problems.push({
      name: 'CLAMAV_ADDRESS',
      message: 'is required in production: every document upload is scanned for malware by clamd',
    });
  }
  if (env.ALLOW_INSECURE_UPLOADS) {
    problems.push({
      name: 'ALLOW_INSECURE_UPLOADS',
      message:
        'must not be set in production: it lets files through on their signature alone, without a malware scan',
    });
  }
  return problems;
}

/**
 * In production: null when the malware scanner answers PING, otherwise one sentence saying it does not (the process then exits). Outside
 * production, or with no address configured (config.ts has already refused that in production), null. `ping` is replaceable for tests.
 */
export async function documentScannerBootProblem(
  env: Pick<DocumentGuardEnv, 'NODE_ENV' | 'CLAMAV_ADDRESS'>,
  ping: (host: string, port: number, timeoutMs: number) => Promise<string> = clamdPing,
): Promise<string | null> {
  if (env.NODE_ENV !== 'production' || !env.CLAMAV_ADDRESS) return null;
  const [host, port] = env.CLAMAV_ADDRESS.split(':');
  try {
    const answer = await ping(host!, port ? Number(port) : 3310, 5_000);
    if (answer === 'PONG') return null;
  } catch {
    // Falls through to the same message: the reason (refused, timed out, unresolved) is not something to print.
  }
  return 'The malware scanner named by CLAMAV_ADDRESS did not answer PING, so the API will not start: no document upload can be accepted without a verdict. Start clamd, or correct CLAMAV_ADDRESS.';
}
