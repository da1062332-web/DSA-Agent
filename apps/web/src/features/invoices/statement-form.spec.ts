// apps/web/src/features/invoices/statement-form.spec.ts
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const page = readFileSync(fileURLToPath(new URL('./InvoicesPage.tsx', import.meta.url)), 'utf8');

describe('Statement generator form', () => {
  // The signed-in user's id (usr_…) is never a connector (con_…), so pre-filling it made the first Generate answer 404.
  it('TEST-UI-INV-STMT-002 starts with no connector chosen', () => {
    expect(page).toContain("const [statementConnectorId, setStatementConnectorId] = useState('');");
  });
});
