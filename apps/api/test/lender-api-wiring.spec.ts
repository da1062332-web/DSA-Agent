// P4-11: the pieces are connected where the processes start, the lender API module never writes a lender case itself, and the rules of the status map and
// of the text it stores hold. Synthetic data only.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { mapLenderStatus, safeLenderText } from '../src/modules/integrations/lender-api/apply-update';

const root = path.resolve(import.meta.dirname, '..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
const code = (text: string) =>
  text
    .split('\n')
    .filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*') && !l.trim().startsWith('/**'))
    .join('\n');

describe('P4-11 wiring', () => {
  it('TEST-LAC-040 both the API process and the worker register the push job, and the relay hands a submitted case to the connector', () => {
    for (const file of ['src/server.ts', 'src/worker.ts']) {
      expect(read(file), file).toMatch(
        /registerHandler\(LENDER_API_PUSH_JOB, createLenderApiPushHandler\(deps\)\)/,
      );
    }
    expect(read('src/wiring.ts')).toMatch(/createLenderApiPushSubscriber\(deps\)/);
  });

  it('TEST-LAC-046 the sweep job is registered in both processes, the relay hands a stored lender call to the connector, and the routes and the public webhook are mounted', () => {
    for (const file of ['src/server.ts', 'src/worker.ts']) {
      expect(read(file), file).toContain(
        'registerHandler(LENDER_API_SWEEP_JOB, createLenderApiSweepHandler(deps))',
      );
    }
    expect(read('src/wiring.ts')).toContain('createLenderApiWebhookSubscriber(deps)');
    expect(read('src/modules/integrations/router.ts')).toContain('registerLenderApiRoutes(router, deps)');
    expect(read('src/modules/integrations/inbound-webhooks.ts')).toContain(
      "router.post('/lender-api/webhooks/:pathId'",
    );
  });

  it('TEST-LAC-047 the webhook secret is read from the vault when a call arrives and from nowhere else: no column, no setting, no log', () => {
    const port = code(read('src/modules/integrations/lender-api-port.ts'));
    expect(port).toContain('registry.resolveCredentialsFor(');
    expect(port).toContain('credentials.apiSecret');
    // The secret never leaves the port: it is not returned, not stored, not passed on.
    expect(port.match(/apiSecret/g)).toHaveLength(2);
    for (const file of [
      'webhook.ts',
      'routes.ts',
      'poll.ts',
      'push.ts',
      'apply-update.ts',
      'connection-store.ts',
    ]) {
      expect(code(read(`src/modules/integrations/lender-api/${file}`)), file).not.toMatch(
        /apiSecret|apiKey|resolveSecret|console\./,
      );
    }
  });

  it('TEST-LAC-041 production wiring supplies the lender API port, the lender case port and the pack port', () => {
    const wiring = read('src/wiring.ts');
    expect(wiring).toMatch(/lenderApiPort: createLenderApiPort\(/);
    expect(wiring).toMatch(/lenderCaseApiPort: createLenderCaseApiPort\(/);
    expect(wiring).toMatch(/deps\.lenderPackPort = createLenderPackPort\(deps\)/);
  });

  it('TEST-LAC-042 the lender API module moves a case and reads its package only through ports: it never writes lender_case, document or the document store', () => {
    const dir = path.join(root, 'src/modules/integrations/lender-api');
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.ts'))) {
      const body = code(readFileSync(path.join(dir, file), 'utf8'));
      expect(body, file).not.toMatch(
        /(update|insert\s+into|delete\s+from)\s+(app\.)?(lender_case|lender_query|document|document_version|loan_application|task)\b/i,
      );
      expect(body, file).not.toMatch(/documentDeps|document-store|applications\/documents/);
    }
    // The status port is the one that calls the case service.
    expect(code(read('src/modules/origination/lender-cases/api-port.ts'))).toMatch(/service\.updateStatus\(/);
    expect(code(read('src/modules/origination/lender-cases/api-port.ts'))).toMatch(
      /statusSource: 'LENDER_API'/,
    );
  });

  it('TEST-LAC-043 the push never records a push that was not accepted: the lender reference is applied only in the ACCEPTED branch', () => {
    const push = code(read('src/modules/integrations/lender-api/push.ts'));
    const accepted = push.indexOf('outcome.reference');
    expect(accepted).toBeGreaterThan(0);
    expect(push.indexOf("outcome.kind === 'UNKNOWN'")).toBeLessThan(accepted);
    expect(push.indexOf("outcome.kind === 'REFUSED'")).toBeLessThan(accepted);
    expect(push.indexOf("'lender_api.pushed'")).toBeGreaterThan(push.indexOf("outcome.kind === 'REFUSED'"));
  });
});

describe('P4-11 status words and text', () => {
  const map = { Approved: 'SANCTIONED', 'In Process': 'UNDER_PROCESSING', Declined: 'REJECTED' };

  it('TEST-LAC-044 a lender word is mapped ignoring case and surrounding spaces, and a word the map does not know is not a status', () => {
    expect(mapLenderStatus(map, 'approved')).toBe('SANCTIONED');
    expect(mapLenderStatus(map, '  IN PROCESS ')).toBe('UNDER_PROCESSING');
    expect(mapLenderStatus(map, 'Declined')).toBe('REJECTED');
    for (const word of ['Mystery', '', 'in-process', 'Approved!'])
      expect(mapLenderStatus(map, word), word).toBeNull();
    expect(mapLenderStatus({}, 'Approved')).toBeNull();
  });

  it('TEST-LAC-045 a text from the lender is bounded and never an identity or account number: such a text is replaced by a fixed sentence', () => {
    expect(safeLenderText('Send the latest utility bill')).toBe('Send the latest utility bill');
    expect(safeLenderText('  padded  ')).toBe('padded');
    expect(safeLenderText('x'.repeat(2000))).toHaveLength(1000);
    expect(safeLenderText('', 100)).toBeUndefined();
    expect(safeLenderText(null)).toBeUndefined();
    for (const text of [
      'Send ABCDE1234F again',
      'Aadhaar 1234 5678 9012',
      'Account 123456789012',
      'dob 01/01/1990 is wrong',
    ]) {
      const safe = safeLenderText(text);
      expect(safe, text).toMatch(/withheld/);
      expect(safe, text).not.toMatch(/ABCDE1234F|1234 5678 9012|123456789012|01\/01\/1990/);
    }
  });
});
