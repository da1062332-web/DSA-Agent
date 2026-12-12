// TEST-CON-SPLIT-UI: the commission share panel on a connector's overview (P2-03). Server-rendered, so no network.
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ConnectorResource } from '@dsa/contracts';
import { ConnectorShareSection } from './ConnectorShareSection';

const connector = (splitShareRate: number | null): ConnectorResource =>
  ({
    id: 'con_rao',
    legalName: 'Rao Agency',
    status: 'DRAFT',
    splitShareRate,
    lockVersion: 0,
  }) as unknown as ConnectorResource;

function render(c: ConnectorResource, canManage = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToString(
    <QueryClientProvider client={client}>
      <ConnectorShareSection connector={c} canManage={canManage} />
    </QueryClientProvider>,
  ).replace(/<!-- -->/g, '');
}

describe('TEST-CON-SPLIT-UI commission share panel', () => {
  it('TEST-CON-SPLIT-UI-06 a configured share shows what the partner earns and what the DSA keeps', () => {
    expect(render(connector(0.6))).toContain('Earns 60% of the banking partner commission. The DSA keeps 40%.');
  });

  it('TEST-CON-SPLIT-UI-07 with no share set the standard share is shown', () => {
    expect(render(connector(null))).toContain('Standard share (70%). The DSA keeps 30%.');
  });

  it('TEST-CON-SPLIT-UI-08 only a manager is offered the edit button', () => {
    expect(render(connector(0.6), true)).toContain('Edit share');
    expect(render(connector(0.6), false)).not.toContain('Edit share');
  });
});
