// Module: origination/applications — owner: Dev 3 (MOD-APP Loan Applications, Module 16). APIs: API-APP-002, 003, 004,
// 010 (applications.ts), API-APP-005 transitions (transitions.ts; T-APP-01, 02, 04, 08, 09, 10), API-APP-001 create,
// 006 parties and 011 assignments (parties.ts), P1-03 collateral (collateral.ts), status history (history.ts). Lead conversion also creates applications, through ApplicationPort.
import { Router } from 'express';
import type { ApiDeps } from '../../types';
import { registerApplicationRoutes } from './applications';
import { registerAutoReviewRoutes } from './auto-review';
import { registerAaConsentRoutes } from './aa-consents';
import { registerBankAnalysisRoutes } from './bank-analyses';
import { registerChecklistRoutes } from './checklist';
import { registerCollateralRoutes } from './collateral';
import { registerDocumentRoutes } from './documents';
import { registerDocumentIntelligenceRoutes } from './document-intelligence';
import { registerEligibilityRoutes } from './eligibility';
import { registerHistoryRoutes } from './history';
import { registerFeeDisclosureRoutes } from './fee-disclosures';
import { registerLenderMatchRoutes } from './lender-matches';
import { registerFormIdentityRoutes } from './form-identity';
import { registerLenderPackRoutes } from './lender-pack';
import { registerPartyRoutes } from './parties';
import { registerReadinessRoutes } from './readiness';
import { registerStatusLinkRoutes } from './status-link';
import { registerTransitionRoutes } from './transitions';
import { registerVariantRoutes } from './variants';

export function createRouter(deps: ApiDeps): Router {
  const router = Router();
  registerPartyRoutes(router, deps);
  registerCollateralRoutes(router, deps);
  registerHistoryRoutes(router, deps);
  registerAutoReviewRoutes(router, deps);
  registerApplicationRoutes(router, deps);
  registerReadinessRoutes(router, deps);
  registerTransitionRoutes(router, deps);
  registerEligibilityRoutes(router, deps);
  registerLenderMatchRoutes(router, deps); // P1-04 (Dipanshu)
  registerFeeDisclosureRoutes(router, deps); // RBI 101N fee disclosure (Vaibhav, migration 0174)
  registerLenderPackRoutes(router, deps); // P2-04 (Dipanshu)
  registerFormIdentityRoutes(router, deps); // identity details for the bank form (Bhushan)
  registerVariantRoutes(router, deps); // P4-04 (Dipanshu)
  registerChecklistRoutes(router, deps);
  registerDocumentRoutes(router, deps);
  registerDocumentIntelligenceRoutes(router, deps); // P4-07: re-scan and reading of the masked fields
  registerStatusLinkRoutes(router, deps);
  registerBankAnalysisRoutes(router, deps); // P4-15 (Vaibhav)
  registerAaConsentRoutes(router, deps); // F-08 (Vaibhav; built by Bhushan)
  return router;
}
