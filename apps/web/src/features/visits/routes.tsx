// Feature: visits — owner: Bhushan — task F-06 (field visit planning). Composed into the app shell automatically.
import type { RouteObject } from 'react-router-dom';
import { VisitsPage } from './VisitsPage';

export const routes: RouteObject[] = [{ path: '/visits', element: <VisitsPage /> }];
