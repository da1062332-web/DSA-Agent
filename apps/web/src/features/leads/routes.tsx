import type { RouteObject } from 'react-router-dom';
import { LeadList } from './LeadList';
import { LeadCreate } from './LeadCreate';
import { LeadDetail } from './LeadDetail';
import { DuplicateReviewsPage } from './DuplicateReviewsPage';
import { CallQueuePage } from './CallQueuePage';

export const routes: RouteObject[] = [
  { path: '/leads', element: <LeadList /> },
  { path: '/leads/new', element: <LeadCreate /> },
  { path: '/leads/duplicates', element: <DuplicateReviewsPage /> },
  // P3-01: the telecaller's call queue.
  { path: '/leads/calls', element: <CallQueuePage /> },
  { path: '/leads/:id', element: <LeadDetail /> },
];
