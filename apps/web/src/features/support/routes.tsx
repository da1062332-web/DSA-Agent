// Feature: support — owner: Dipanshu (P4-12 internal support desk). My tickets for every reporter; the desk for support_ticket.manage.
import type { RouteObject } from 'react-router-dom';
import { MyTicketsPage, SupportDeskPage } from './SupportPages';

export const routes: RouteObject[] = [
  { path: '/support', element: <MyTicketsPage /> },
  { path: '/support/:ticketId', element: <MyTicketsPage /> },
  { path: '/support-desk', element: <SupportDeskPage /> },
  { path: '/support-desk/:ticketId', element: <SupportDeskPage /> },
];
