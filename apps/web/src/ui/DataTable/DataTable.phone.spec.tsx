import React from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DataCard, isActionColumn, type ColumnDef } from './DataTable';

interface Row {
  id: string;
  name: string;
  status: string;
  note: string | null;
}

const columns: ColumnDef<Row>[] = [
  { id: 'name', header: 'Name', render: (r) => r.name },
  { id: 'status', header: 'Status', render: (r) => r.status },
  { id: 'note', header: 'Note', render: (r) => r.note },
  { id: 'actions', header: 'Actions', render: (r) => <button data-testid={`view.${r.id}`}>View</button> },
];

describe('DataTable on a phone (mobile-friendly pass)', () => {
  it('TEST-UI-MOB-001 action columns are told apart from data columns', () => {
    expect(isActionColumn({ id: 'actions', header: 'Actions' })).toBe(true);
    expect(isActionColumn({ id: 'action', header: '' })).toBe(true);
    expect(isActionColumn({ id: 'actions-col', header: 'Actions' })).toBe(true);
    expect(isActionColumn({ id: 'open', header: '' })).toBe(true);
    expect(isActionColumn({ id: 'status', header: 'Status' })).toBe(false);
    expect(isActionColumn({ id: 'actionable', header: 'Actionable' })).toBe(false);
  });

  it('TEST-UI-MOB-002 a row card shows each column label beside its value, Not set for a blank, and the buttons without a label', () => {
    const html = renderToString(
      <DataCard row={{ id: 'r1', name: 'Test Lender', status: 'ACTIVE', note: null }} columns={columns} />,
    );
    expect(html).toContain('Name');
    expect(html).toContain('Test Lender');
    expect(html).toContain('Status');
    expect(html).toContain('ACTIVE');
    expect(html).toContain('Not set');
    expect(html).toContain('data-testid="view.r1"');
    expect(html).not.toContain('>Actions<');
  });
});
