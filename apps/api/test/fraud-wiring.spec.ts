// P4-16: the pieces are connected where the processes start, the fraud module never writes an application, a customer or a verification itself, and no
// identifier is stored, logged or put in a message by it. Synthetic data only.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
const code = (text: string) =>
  text
    .split('\n')
    .filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*') && !l.trim().startsWith('/**'))
    .join('\n');
const FRAUD_DIR = path.join(root, 'src/modules/integrations/fraud');
const fraudFiles = readdirSync(FRAUD_DIR).filter((f) => f.endsWith('.ts'));

describe('P4-16 wiring', () => {
  it('TEST-FRD-060 both the API process and the worker register the check job, and the relay hands a stage change to the fraud check', () => {
    for (const file of ['src/server.ts', 'src/worker.ts']) {
      expect(read(file), file).toContain('registerHandler(FRAUD_CHECK_JOB, createFraudCheckHandler(deps))');
    }
    expect(read('src/wiring.ts')).toContain('createFraudStageSubscriber(deps)');
  });

  it('TEST-FRD-061 production wiring supplies the subject port, the vendor port and the hold port, and the routes are mounted', () => {
    const wiring = read('src/wiring.ts');
    expect(wiring).toMatch(/fraudSubjectPort: createFraudSubjectPort\(\{ authz \}\)/);
    expect(wiring).toMatch(/fraudVendorPort: createFraudVendorPort\(/);
    expect(wiring).toMatch(/applicationHoldPort: createApplicationHoldPort\(\{ audit \}\)/);
    expect(read('src/modules/integrations/router.ts')).toContain('registerFraudRoutes(router, deps)');
  });

  it('TEST-FRD-062 the fraud module changes an application, and reads a customer or a verification, only through ports: it never writes loan_application, customer, verification or consent', () => {
    for (const file of fraudFiles) {
      const body = code(readFileSync(path.join(FRAUD_DIR, file), 'utf8'));
      expect(body, file).not.toMatch(
        /(update|insert\s+into|delete\s+from)\s+(app\.)?(loan_application|customer|customer_[a-z_]+|verification|consent_record|task|lender_case)\b/i,
      );
      expect(body, file).not.toMatch(
        /from\s+(app\.)?(loan_application|customer|customer_[a-z_]+|verification)\b/i,
      );
    }
    // The hold is written by the application module's own port.
    expect(code(read('src/modules/origination/applications/application-hold-port.ts'))).toMatch(
      /update loan_application set on_hold/,
    );
  });

  it('TEST-FRD-063 nothing of the fraud module logs, and none of it holds a vendor credential: no console, no vault, no key', () => {
    for (const file of fraudFiles) {
      expect(code(read(`src/modules/integrations/fraud/${file}`)), file).not.toMatch(
        /console\.|apiKey|apiSecret|resolveSecret/,
      );
    }
    expect(code(read('src/modules/integrations/fraud-vendor-port.ts'))).not.toMatch(
      /console\.|apiKey|apiSecret|resolveSecret/,
    );
  });

  it("TEST-FRD-064 the vendor port drops the registry's masked copy of the request, which masks a mobile number but not a name or an e-mail address", () => {
    expect(code(read('src/modules/integrations/fraud-vendor-port.ts'))).toContain(
      'delete (result.metadata as { maskedPayloadSummary?: string }).maskedPayloadSummary',
    );
  });

  it('TEST-FRD-065 an entry of the negative list is written only from a hash: the SQL never receives the value, and the table has no column that could hold it', () => {
    const store = code(read('src/modules/integrations/fraud/store.ts'));
    expect(store).toMatch(
      /insert into app\.negative_list \(id, tenant_id, kind, match_key, display_hint, reason, created_by, updated_by\)/,
    );
    const service = code(read('src/modules/integrations/fraud/service.ts'));
    // The value is handed to the key function and not used again.
    expect(service.match(/input\.value/g)).toHaveLength(1);
    expect(service).toContain('negativeListKey(tenantId, input.kind, input.value)');
  });

  it("TEST-FRD-066 the hold port never replaces someone else's hold and lifts only the hold whose reason it was given", () => {
    const port = code(read('src/modules/origination/applications/application-hold-port.ts'));
    expect(port).toContain("if (current.on_hold) return 'ALREADY_HELD'");
    expect(port).toContain("if (current.hold_reason !== expectedReason) return 'HOLD_CHANGED'");
    expect(port).toContain("TERMINAL_STATUSES.includes(current.status as never)) return 'NOT_HOLDABLE'");
  });
});
