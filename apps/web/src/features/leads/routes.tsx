import type { RouteObject } from 'react-router-dom';
import { LeadList } from './LeadList';
import { LeadCreate } from './LeadCreate';
import { LeadDetail } from './LeadDetail';
import { DuplicateReviewsPage } from './DuplicateReviewsPage';
import { CallQueuePage } from './CallQueuePage';
import { CallingListPage } from './CallingListPage';

export const routes: RouteObject[] = [
  { path: '/leads', element: <LeadList /> },
  { path: '/leads/new', element: <LeadCreate /> },
  { path: '/leads/duplicates', element: <DuplicateReviewsPage /> },
  // P3-01: the telecaller's call queue.
  { path: '/leads/calls', element: <CallQueuePage /> },
  // The owner's calling lists: upload names and numbers and give them to telecallers.
  { path: '/leads/calling-list', element: <CallingListPage /> },
  { path: '/leads/:id', element: <LeadDetail /> },
];
