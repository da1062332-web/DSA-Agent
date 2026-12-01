// apps/web/src/features/verifications/VerificationCreateDialog.spec.tsx — P0-04: the New verification dialog no longer offers the three
// field-check types. The web workspace tests screens with react-dom/server (no browser). A closed MUI Select does not render its items on
// the server, so the options are checked through the helper the dialog uses, plus a source check that no removed value is hard-coded.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import * as useMeModule from '../../api/useMe';
import { VerificationCreateDialog } from './VerificationCreateDialog';

vi.mock('../../api/useMe', async () => {
  const actual = await vi.importActual<typeof useMeModule>('../../api/useMe');
  return { ...actual, useMe: vi.fn() };
});

function renderDialog(open = true): string {
  vi.mocked(useMeModule.useMe).mockReturnValue({
    data: {
      id: 'usr_test',
      tenantId: 'ten_test',
      email: 'test@example.com',
      displayName: 'Test User',
      primaryBranchId: null,
      queueIds: [],
      grants: [{ code: 'verification.perform', scope: 'TENANT', branchIds: [] }],
      mfaVerifiedAt: null,
    },
    isLoading: false,
    isError: false,
  } as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToString(
    <QueryClientProvider client={client}>
      <VerificationCreateDialog open={open} onClose={() => undefined} onSuccess={() => undefined} />
    </QueryClientProvider>,
  );
}

describe('P0-04 the New verification dialog', () => {
  it('P0-04 opens on Document Review with the same test ids, and mentions no field check', () => {
    const html = renderDialog();
    expect(html).toContain('Initiate Verification Case');
    expect(html).toContain('data-testid="verification.create.type"');
    expect(html).toContain('data-testid="verification.create.submit"');
    expect(html).toContain('Document Review');
    for (const text of [
      'Residence Field',
      'Office Field',
      'Employment Verification',
      'RESIDENCE_FI',
      'OFFICE_FI',
    ]) {
      expect(html).not.toContain(text);
    }
  });

  it('P0-04 the dialog builds its type list from the helper and hard-codes no removed value', () => {
    const source = fs.readFileSync(path.join(__dirname, 'VerificationCreateDialog.tsx'), 'utf8');
    expect(source).toContain('CREATE_TYPE_OPTIONS');
    expect(source).toContain('CreatableVerificationType');
    expect(source).not.toMatch(/RESIDENCE_FI|OFFICE_FI|EMPLOYMENT/);
    expect(source).not.toMatch(/Field Investigation/i);
  });

  it('P0-04 the list page builds its type filter from the helper that keeps the historic values', () => {
    const source = fs.readFileSync(path.join(__dirname, 'VerificationListPage.tsx'), 'utf8');
    expect(source).toContain('FILTER_TYPE_OPTIONS');
    expect(source).not.toMatch(/RESIDENCE_FI|OFFICE_FI|EMPLOYMENT/);
  });
});
