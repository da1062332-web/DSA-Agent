// P3-03: the WhatsApp thread as it is drawn, in every state, rendered on the server (the web workspace has no browser).
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WhatsAppThreadView } from './WhatsAppThread';
import { THREAD_EMPTY_TEXT, THREAD_FAILED_TEXT, type ThreadItem } from './whatsapp-thread';

const render = (state: 'loading' | 'error' | 'ready', items: ThreadItem[] = []) =>
  renderToString(<WhatsAppThreadView state={state} items={items} onRetry={() => undefined} />);

const out = (over: Partial<Extract<ThreadItem, { kind: 'OUT' }>> = {}): ThreadItem => ({
  kind: 'OUT',
  id: 'msg_out_1',
  at: '2026-11-30T10:00:00.000Z',
  step: 'READ',
  reached: ['QUEUED', 'SENT', 'DELIVERED', 'READ'],
  failure: null,
  simulated: false,
  ...over,
});

describe('P3-03 WhatsAppThreadView', () => {
  it('TEST-MSG-WA-075 loading claims nothing: no "empty" text and no error', () => {
    const html = render('loading');
    expect(html).toContain('messaging.thread.loading');
    expect(html).not.toContain(THREAD_EMPTY_TEXT);
    expect(html).not.toContain(THREAD_FAILED_TEXT);
  });

  it('TEST-MSG-WA-076 a failed read is an error with Retry, never an empty thread', () => {
    const html = render('error');
    expect(html).toContain('data-testid="messaging.thread.error"');
    expect(html).toContain(THREAD_FAILED_TEXT);
    expect(html).toContain('data-testid="messaging.thread.retry"');
    expect(html).not.toContain(THREAD_EMPTY_TEXT);
  });

  it('TEST-MSG-WA-077 a thread with no messages says so', () => {
    const html = render('ready');
    expect(html).toContain('data-testid="messaging.thread.empty"');
    expect(html).toContain(THREAD_EMPTY_TEXT);
  });

  it('TEST-MSG-WA-078 a sent message shows its steps, a reply shows its redacted text, a failed message shows why, a simulated one is marked', () => {
    const html = render('ready', [
      out(),
      { kind: 'IN', id: 'msg_in_1', at: '2026-11-30T10:05:00.000Z', text: 'My PAN is [REDACTED]' },
      out({ id: 'msg_out_2', step: null, reached: [], failure: 'The provider refused the message.' }),
      out({ id: 'msg_out_3', simulated: true, step: 'SENT', reached: ['QUEUED', 'SENT'] }),
    ]);
    expect(html).toContain('data-testid="messaging.thread.steps.msg_out_1"');
    for (const word of ['Queued', 'Sent', 'Delivered', 'Read']) expect(html).toContain(word);
    expect(html).toContain('Customer reply');
    expect(html).toContain('My PAN is [REDACTED]');
    expect(html).toContain('data-testid="messaging.thread.failure.msg_out_2"');
    expect(html).toContain('The provider refused the message.');
    expect(html).toContain('SIMULATED — NOT SENT');
    expect(html).not.toContain('messaging.thread.empty');
  });

  it('TEST-MSG-WA-079 the customer page shows the thread only to someone who may send messages, and the page does not hard-code the channel logic', () => {
    const page = fs.readFileSync(path.join(__dirname, '../customers/CustomerDetailPage.tsx'), 'utf8');
    expect(page).toContain("hasPermission(me.data, 'message.send')");
    expect(page).toMatch(/<WhatsAppThread subjectType="CUSTOMER" subjectId=\{customer\.id\} \/>/);
    const component = fs.readFileSync(path.join(__dirname, 'WhatsAppThread.tsx'), 'utf8');
    expect(component).toContain("hasPermission(me.data, 'message.send')");
    expect(component).toContain("channel: 'WHATSAPP'");
  });
});
