// The View button on list rows: the one way a row opens its record (the name is plain text and the row does not open on click).
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { ViewButton } from './ViewButton';

const html = (node: React.ReactNode) => renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);

describe('ViewButton', () => {
  it('TEST-UI-VIEW-001 links to the record, says View, and carries its test id', () => {
    const out = html(<ViewButton to="/applications/app_1" data-testid="applications.view.app_1" />);
    expect(out).toContain('href="/applications/app_1"');
    expect(out).toContain('>View<');
    expect(out).toContain('data-testid="applications.view.app_1"');
  });

  it('TEST-UI-VIEW-002 without a link it is a plain button, for records that open in place', () => {
    const out = html(<ViewButton onClick={() => undefined} />);
    expect(out).toContain('<button');
    expect(out).not.toContain('href=');
  });
});
