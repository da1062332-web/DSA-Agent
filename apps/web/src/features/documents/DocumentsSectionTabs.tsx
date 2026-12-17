// The tabs on top of the Documents page: the checklists, the customer upload links and the two verification screens. They used to be four
// items in the sidebar; the menu has one "Documents" item and the others are reached here. Each tab is its own page, so links, the browser
// back button and notifications keep working. A tab shows only to a person who may open that screen (the route rule of shell/access.ts).
import { Box, Tab, Tabs } from '@mui/material';
import { Link, useLocation } from 'react-router-dom';
import { hasPermission, useMe } from '../../api/useMe';
import { visibleDocumentScreens } from '../../shell/access';

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-');

/** The tab a page belongs to: the longest tab path that is the page or a parent of it ('/verifications/workbench' is not '/verifications'). */
export function documentTabFor(pathname: string, paths: readonly string[]): string | null {
  const here = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  let best: string | null = null;
  for (const to of paths) {
    if (here !== to && !here.startsWith(`${to}/`)) continue;
    if (best === null || to.length > best.length) best = to;
  }
  return best;
}

export function DocumentsSectionTabs() {
  const me = useMe();
  const { pathname } = useLocation();
  const can = (code: string) => hasPermission(me.data, code);
  const screens = visibleDocumentScreens(can, me.data?.disabledModules, me.data?.roles ?? []);
  // One screen only: nothing to switch to, so no tab bar.
  if (screens.length < 2) return null;
  const current = documentTabFor(
    pathname,
    screens.map((s) => s.to),
  );
  return (
    <Box sx={{ borderBottom: 1, borderColor: 'divider', mb: 2 }} data-testid="documents.section-tabs">
      <Tabs value={current ?? false} variant="scrollable" scrollButtons="auto" aria-label="Documents">
        {screens.map((s) => (
          <Tab
            key={s.to}
            component={Link}
            to={s.to}
            value={s.to}
            label={s.label}
            data-testid={`documents.section-tab.${slug(s.label)}`}
          />
        ))}
      </Tabs>
    </Box>
  );
}
