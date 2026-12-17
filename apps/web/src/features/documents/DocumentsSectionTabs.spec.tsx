// The tabs on the Documents page (TEST-DOCTABS): one menu item, the other document screens reached from tabs on top of the page.
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as useMeModule from '../../api/useMe';
import { DOCUMENT_SCREENS, ruleFor, routeAllowed, visibleDocumentScreens } from '../../shell/access';
import { DocumentsSectionTabs, documentTabFor } from './DocumentsSectionTabs';

vi.mock('../../api/useMe', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  useMe: vi.fn(),
}));

const ALL = [
  'document.view',
  'document.upload',
  'verification.read',
  'verification.perform',
  'application.review',
];
const withMe = (codes: string[], roles: string[] = [], disabledModules: string[] = []) =>
  vi.mocked(useMeModule.useMe).mockReturnValue({
    data: { roles, disabledModules, grants: codes.map((code) => ({ code })) },
  } as never);
const render = (at: string) =>
  renderToString(
    <MemoryRouter initialEntries={[at]}>
      <DocumentsSectionTabs />
    </MemoryRouter>,
  );
const tabs = (html: string) =>
  [...html.matchAll(/data-testid="documents\.section-tab\.([^"]+)"/g)].map((m) => m[1]);

describe('TEST-DOCTABS the tabs on the Documents page', () => {
  beforeEach(() => {
    vi.mocked(useMeModule.useMe).mockReset();
  });

  it('TEST-DOCTABS-01 the tab of a page is the longest tab path that holds it', () => {
    const paths = DOCUMENT_SCREENS.map((s) => s.to);
    expect(documentTabFor('/documents', paths)).toBe('/documents');
    expect(documentTabFor('/documents/types', paths)).toBe('/documents');
    expect(documentTabFor('/verifications', paths)).toBe('/verifications');
    expect(documentTabFor('/verifications/vrf_1', paths)).toBe('/verifications');
    // The check workbench is a page under Verification, not a tab of its own.
    expect(documentTabFor('/verifications/workbench', paths)).toBe('/verifications');
    expect(documentTabFor('/verifications/workbench/', paths)).toBe('/verifications');
    expect(documentTabFor('/documentsx', paths)).toBeNull();
  });

  it('TEST-DOCTABS-02 a person who may open all three screens gets three tabs, in order, and the open page is selected', () => {
    withMe(ALL);
    const html = render('/verifications/vrf_1');
    expect(tabs(html)).toEqual(['documents', 'document-sharing', 'verification']);
    expect(html).not.toContain('verification-workbench');
    expect(html).toMatch(
      /aria-selected="true"[^>]*data-testid="documents\.section-tab\.verification"|data-testid="documents\.section-tab\.verification"[^>]*aria-selected="true"/,
    );
  });

  it('TEST-DOCTABS-03 each tab links to its own page', () => {
    withMe(ALL);
    const html = render('/documents');
    for (const to of ['/documents', '/document-sharing', '/verifications'])
      expect(html).toContain(`href="${to}"`);
  });

  it('TEST-DOCTABS-04 a tab shows only for a screen the person may open', () => {
    withMe(['document.view', 'verification.read', 'application.review']);
    expect(tabs(render('/documents'))).toEqual(['documents', 'verification']);
    withMe(['document.view', 'document.upload']);
    expect(tabs(render('/documents'))).toEqual(['documents', 'document-sharing']);
  });

  it('TEST-DOCTABS-05 a person who may open one screen only gets no tab bar', () => {
    withMe(['document.view']);
    expect(render('/documents')).not.toContain('documents.section-tabs');
    withMe([]);
    expect(render('/documents')).not.toContain('documents.section-tabs');
  });

  it('TEST-DOCTABS-06 a module the tenant has switched off takes its tabs away', () => {
    withMe(ALL, [], ['MOD-VER']);
    expect(tabs(render('/documents'))).toEqual(['documents', 'document-sharing']);
    withMe(ALL, [], ['MOD-VER', 'MOD-DSH']);
    expect(render('/documents')).not.toContain('documents.section-tabs');
  });

  it('TEST-DOCTABS-07 the DSA owner is offered Document sharing only, as in the menu', () => {
    const can = () => true;
    expect(visibleDocumentScreens(can, [], ['ROLE-ORG-OWNER']).map((s) => s.label)).toEqual([
      'Document sharing',
    ]);
    expect(visibleDocumentScreens(can, [], ['ROLE-ORG-OWNER', 'ROLE-LOAN-OPS']).map((s) => s.label)).toEqual(
      DOCUMENT_SCREENS.map((s) => s.label),
    );
  });

  it('TEST-DOCTABS-08 the screens that left the menu keep their permission rules', () => {
    const none = () => false;
    expect(ruleFor('/document-sharing')?.module).toBe('MOD-DSH');
    expect(ruleFor('/verifications/workbench')?.allOf).toEqual(['verification.read', 'verification.perform']);
    expect(ruleFor('/verifications/vrf_1')?.to).toBe('/verifications');
    for (const to of ['/documents', '/document-sharing', '/verifications', '/verifications/workbench'])
      expect(routeAllowed(to, none, false, []), to).toBe(false);
    expect(routeAllowed('/document-sharing', (c) => c === 'share.create', false, [])).toBe(true);
    expect(routeAllowed('/document-sharing', (c) => c === 'share.create', false, ['MOD-DSH'])).toBe(false);
  });
});
