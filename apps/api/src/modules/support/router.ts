// Module: support — owner: Dipanshu (P4-12 internal support desk; moved here from Vaibhav). APIs: API-SUP-001 to 007.
import { Router } from 'express';
import type { ApiDeps } from '../types';
import { registerSupportTicketRoutes } from './tickets';

export function createRouter(deps: ApiDeps): Router {
  const router = Router();
  registerSupportTicketRoutes(router, deps);
  return router;
}
