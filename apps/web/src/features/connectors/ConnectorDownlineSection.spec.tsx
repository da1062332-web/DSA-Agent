// TEST-CON-SPLIT-UI: the sub-agent chain panel on a connector's overview (P2-03). Server-rendered with the query cache filled, so no network.
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ConnectorDownlineItem, ConnectorResource } from '@dsa/contracts';
import { ConnectorDownlineSection } from './ConnectorDownlineSection';

const connector = (over: Partial<ConnectorResource> = {}): ConnectorResource =>
  ({
    id: 'con_rao',
    legalName: 'Rao Agency',
    status: 'DRAFT',
    parentConnectorId: null,
    splitShareRate: null,
    parentOverrideRate: null,
    lockVersion: 0,
    ...over,
  }) as unknown as ConnectorResource;

function render(c: ConnectorResource, downline: ConnectorDownlineItem[], canManage = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['connector-downline', c.id], { data: downline });
  client.setQueryData(['connectors', 'lookup', 'parent-name', c.parentConnectorId], {
    items: [{ id: 'con_mehta', legalName: 'Mehta Associates' }],
  });
  return renderToString(
    <QueryClientProvider client={client}>
      <ConnectorDownlineSection connector={c} canManage={canManage} />
    </QueryClientProvider>,
  ).replace(/<!-- -->/g, '');
}

describe('TEST-CON-SPLIT-UI sub-agent chain panel', () => {
  it('TEST-CON-SPLIT-UI-06 a sub-agent shows its parent by name with its share and override', () => {
    const html = render(
      connector({ parentConnectorId: 'con_mehta', splitShareRate: 0.6, parentOverrideRate: 0.1 }),
      [],
    );
    expect(html).toContain('Reports to Mehta Associates. Direct share 60%; parent override 10%.');
    expect(html).toContain('No sub-agents below this connector.');
  });

  it('TEST-CON-SPLIT-UI-07 a top-level connector says so, with the standard share when none is set', () => {
    expect(render(connector(), [])).toContain('Top-level connector. Direct share standard.');
    expect(render(connector({ splitShareRate: 0.7 }), [])).toContain(
      'Top-level connector. Direct share 70%.',
    );
  });

  it('TEST-CON-SPLIT-UI-08 the downline lists each sub-agent with its level and rates', () => {
    const html = render(connector({ id: 'con_mehta', splitShareRate: 0.7 }), [
      {
        id: 'con_rao',
        legalName: 'Rao Agency',
        status: 'ACTIVE',
        parentConnectorId: 'con_mehta',
        level: 1,
        splitShareRate: 0.6,
        parentOverrideRate: 0.1,
      },
      {
        id: 'con_x',
        legalName: 'Rao Sub',
        status: 'DRAFT',
        parentConnectorId: 'con_rao',
        level: 2,
        splitShareRate: null,
        parentOverrideRate: null,
      },
    ]);
    expect(html).toContain('Rao Agency · Direct sub-agent · ACTIVE · share 60% · override 10%');
    expect(html).toContain('Rao Sub · Level 2 below · DRAFT · share standard · override standard');
  });

  it('TEST-CON-SPLIT-UI-09 only a manager is offered the edit button', () => {
    expect(render(connector(), [], true)).toContain('Edit parent and split');
    expect(render(connector(), [], false)).not.toContain('Edit parent and split');
  });
});
