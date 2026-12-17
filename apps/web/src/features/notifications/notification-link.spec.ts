import { describe, expect, it } from 'vitest';
import { canOpenNotification, notificationOpenLabel } from './notification-link';

describe('notification open button', () => {
  it('TEST-NTF-OPEN-001 names what the link opens', () => {
    expect(notificationOpenLabel('/leads/lead_01')).toBe('Open lead');
    expect(notificationOpenLabel('/applications/app_01?tab=docs')).toBe('Open application');
    expect(notificationOpenLabel('/tasks')).toBe('Open task');
    expect(notificationOpenLabel('/lender-cases/lc_01')).toBe('Open lender case');
    expect(notificationOpenLabel('/lenders/lnd_01')).toBe('Open lender');
    expect(notificationOpenLabel('/support/tkt_01')).toBe('Open ticket');
    expect(notificationOpenLabel('/payouts')).toBe('Open payouts');
    expect(notificationOpenLabel('/documents')).toBe('Open documents');
    expect(notificationOpenLabel('/complaints/grv_01')).toBe('Open complaint');
    expect(notificationOpenLabel('/verifications/vrf_01')).toBe('Open verification');
  });

  it('TEST-NTF-OPEN-002 any other page gets a plain Open, and a prefix must end at a path boundary', () => {
    expect(notificationOpenLabel('/reports/funnel')).toBe('Open');
    expect(notificationOpenLabel('/leadsboard')).toBe('Open');
  });

  it('TEST-NTF-OPEN-003 only in-app paths can be opened', () => {
    expect(canOpenNotification('/leads/lead_01')).toBe(true);
    expect(canOpenNotification('https://example.test/x')).toBe(false);
    expect(canOpenNotification('//example.test/x')).toBe(false);
    expect(canOpenNotification(null)).toBe(false);
  });
});
