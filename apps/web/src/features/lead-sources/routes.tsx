// Settings > Lead sources (task P4-02, owner: Bhushan).
import type { RouteObject } from 'react-router-dom';
import { LeadSourcesPage } from './LeadSourcesPage';

export const routes: RouteObject[] = [{ path: '/settings/lead-sources', element: <LeadSourcesPage /> }];
