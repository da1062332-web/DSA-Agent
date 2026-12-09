// The Platform Console's tabs in order; the URL's ?tab= is one of these and the first is the default. Kept out of the page file so the
// page stays a components-only module (fast refresh), and so the Home page can link to a tab without importing the page.
export const CONSOLE_TABS = [
  'tenants',
  'flags',
  'master-data',
  'jobs',
  'health',
  'support',
  'releases',
] as const;

export type ConsoleTab = (typeof CONSOLE_TABS)[number];
