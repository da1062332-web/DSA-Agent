// F-05 lender status from email (Prathamesh's lane, built by Dipanshu): the review queue of lender emails.
import type { RouteObject } from 'react-router-dom';
import { LenderEmailsPage } from './LenderEmailsPage';

export const routes: RouteObject[] = [{ path: '/lender-emails', element: <LenderEmailsPage /> }];
