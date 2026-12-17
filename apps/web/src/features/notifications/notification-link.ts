// The label of a notification's open button: what it opens ("Open lead", "Open task"), or plain "Open" for any other page.
const TARGETS: Array<[prefix: string, noun: string]> = [
  ['/leads', 'lead'],
  ['/applications', 'application'],
  ['/tasks', 'task'],
  ['/customers', 'customer'],
  ['/lender-cases', 'lender case'],
  ['/lender-emails', 'lender email'],
  ['/lenders', 'lender'],
  ['/support-desk', 'ticket'],
  ['/support', 'ticket'],
  ['/complaints', 'complaint'],
  ['/verifications', 'verification'],
  ['/grievances', 'complaint'],
  ['/sanctions', 'sanction'],
  ['/payouts', 'payouts'],
  ['/documents', 'documents'],
  ['/connectors', 'partner'],
  ['/connector-portal', 'referral'],
];

/** Only in-app paths are opened; anything else has no button. */
export const canOpenNotification = (deepLink: string | null | undefined): deepLink is string =>
  !!deepLink && deepLink.startsWith('/') && !deepLink.startsWith('//');

export function notificationOpenLabel(deepLink: string): string {
  const path = deepLink.split(/[?#]/)[0]!;
  const hit = TARGETS.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`));
  return hit ? `Open ${hit[1]}` : 'Open';
}
