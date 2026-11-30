// P3-03: the "Provider approval" cell of the template list, rendered on the server (the web workspace has no browser).
import type { MessageTemplate } from '@dsa/contracts';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TemplateProviderCell } from './TemplateProviderCell';

const template = (over: Partial<MessageTemplate> = {}): MessageTemplate => ({
  id: 'tmpl_1' as MessageTemplate['id'],
  tenantId: 'ten_1',
  code: 'loan-sanctioned',
  channel: 'WHATSAPP',
  language: 'en',
  category: 'TRANSACTIONAL',
  body: 'Hi {{name}}',
  variables: [{ name: 'name', required: true }],
  providerTemplateId: 'HX00000000000000000000000000000001',
  version: 1,
  status: 'APPROVED',
  providerStatus: 'APPROVED',
  providerStatusReason: null,
  providerStatusAt: null,
  lockVersion: 0,
  createdAt: '2026-11-30T00:00:00.000Z',
  createdBy: 'usr_1',
  updatedAt: '2026-11-30T00:00:00.000Z',
  updatedBy: 'usr_1',
  ...over,
});
const render = (t: MessageTemplate, canManage = true) =>
  renderToString(<TemplateProviderCell template={t} canManage={canManage} onCheck={() => undefined} />);

describe('P3-03 TemplateProviderCell', () => {
  it('TEST-MSG-WA-065 an approved WhatsApp template shows the provider approval, its provider id and the check action', () => {
    const html = render(template());
    expect(html).toContain('Approved by the provider');
    expect(html).toContain('HX00000000000000000000000000000001');
    expect(html).toContain('data-testid="messaging.template.provider-status.tmpl_1"');
    expect(html).toContain('data-testid="messaging.template.check-status.tmpl_1"');
    expect(html).toContain('Check approval status');
  });

  it('TEST-MSG-WA-066 a rejected template shows the reason; without permission to manage templates there is no check action', () => {
    const html = render(
      template({ providerStatus: 'REJECTED', providerStatusReason: 'INVALID_FORMAT' }),
      false,
    );
    expect(html).toContain('Rejected by the provider');
    expect(html).toContain('INVALID_FORMAT');
    expect(html).not.toContain('check-status');
  });

  it('TEST-MSG-WA-067 an old template without the field reads "not checked", and a template with no provider id has no check action', () => {
    expect(render(template({ providerStatus: undefined }))).toContain('Not checked with the provider');
    expect(render(template({ providerTemplateId: null }))).not.toContain('check-status');
  });

  it('TEST-MSG-WA-068 an email or SMS template has no provider approval to show', () => {
    const html = render(template({ channel: 'EMAIL', providerTemplateId: null }));
    expect(html).toContain('Not applicable');
    expect(html).not.toContain('check-status');
    expect(html).not.toContain('by the provider');
  });
});
