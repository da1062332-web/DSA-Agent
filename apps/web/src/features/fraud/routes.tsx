import type { RouteObject } from 'react-router-dom';
import { NegativeListPage } from './NegativeListPage';

export const routes: RouteObject[] = [{ path: '/fraud/negative-list', element: <NegativeListPage /> }];
