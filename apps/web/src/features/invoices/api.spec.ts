// apps/web/src/features/invoices/api.spec.ts
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as Client from '../../api/client';

const apiRequest = vi.fn(async (_path: string) => ({ data: {} }));
vi.mock('../../api/client', async (original) => ({
  ...(await original<typeof Client>()),
  apiRequest,
}));

const { getConnectorStatements } = await import('./api');

afterEach(() => apiRequest.mockClear());

describe('Connector statement call', () => {
  // GET /v1/connectors/:id/statements was the ledger's route and does not exist; the invoice statement is the one the API serves.
  it('TEST-UI-INV-STMT-001 asks for the invoice statement of the connector', async () => {
    await getConnectorStatements('con_1', { fromDate: '2026-11-01', toDate: '2026-11-30' });
    expect(apiRequest.mock.calls[0]?.[0]).toBe(
      '/v1/connectors/con_1/invoice-statements?fromDate=2026-11-01&toDate=2026-11-30',
    );
  });
});
