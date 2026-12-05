// Settings > Telephony (task P4-14, owner: Bhushan).
import type { RouteObject } from 'react-router-dom';
import { TelephonySettingsPage } from './TelephonySettingsPage';

export const routes: RouteObject[] = [{ path: '/settings/telephony', element: <TelephonySettingsPage /> }];
