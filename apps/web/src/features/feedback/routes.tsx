// Feature: feedback — owner: Prathamesh — task F-07 (customer feedback; built by Bhushan). Composed into the app shell automatically. The
// customer's own page, /feedback/:token, has no shell and is in src/routes.tsx with the other public pages.
import type { RouteObject } from 'react-router-dom';
import { FeedbackPage } from './FeedbackPage';

export const routes: RouteObject[] = [{ path: '/feedback', element: <FeedbackPage /> }];
