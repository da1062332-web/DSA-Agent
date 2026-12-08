// Feature: staff-incentives — finance lane (owner Devyani; built by Bhushan) — task F-04. Composed into the app shell automatically.
import type { RouteObject } from 'react-router-dom';
import { MyIncentivesPage, StaffIncentivesPage } from './StaffIncentivesPage';

export const routes: RouteObject[] = [
  { path: '/staff-incentives', element: <StaffIncentivesPage /> },
  { path: '/my-incentives', element: <MyIncentivesPage /> },
];
