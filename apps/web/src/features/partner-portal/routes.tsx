// Feature: partner-portal — owner: Bhushan — task F-09 (the DSA owner's partner portal switch). Composed into the app shell automatically.
import type { RouteObject } from 'react-router-dom';
import { PartnerPortalSettingsPage } from './PartnerPortalSettingsPage';

export const routes: RouteObject[] = [
  { path: '/settings/partner-portal', element: <PartnerPortalSettingsPage /> },
];
