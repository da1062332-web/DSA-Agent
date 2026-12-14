// packages/contracts/src/ids.ts — owner: Dev 1 — frozen at Gate 1
// Identifiers are ULIDs with a type prefix, e.g. lead_01J… (ADR-013). newId(prefix) lives in the kernel (TASK-101).
import { z } from 'zod';

// Prefixes named in the Contracts and Migration Plan pages.
// Platform (Dev 1, TASK-103/104): org, br, team, tm, role, ura, wq, wqm.
// Follow-ups & Comm (MOD-ACT, MOD-MSG, MOD-NTF): act, tmpl, msg, ntf.
// CRM (Dev 5): cust, ccp, cnst, pty, ash, lsh, asg.
export const ID_PREFIXES = [
  'ten',
  'usr',
  'org',
  'br',
  'team',
  'tm',
  'role',
  'ura',
  'inv',
  'wq',
  'wqm',
  'lead',
  'app',
  'task',
  'pkg',
  'dr',
  'aud',
  'evt',
  'lnd',
  'emp',
  'prd',
  'prv',
  'lct',
  'grv',
  'cust',
  'ccp',
  'cad', // customer_address (P1-02)
  'cnst',
  'pty',
  'ash',
  'elg',
  'sag',
  'dcr',
  'lsh',
  'asg',
  'act',
  'tmpl',
  'msg',
  'ntf',
  'lcon',
  'lpv',
  'cpl',
  'ccal',
  'cpay',
  'prq',
  'pln',
  'pbt',
  'adj',
  'recp',
  'upl',
  'shr',
  'doc',
  'ver',
  'con',
  'cag',
  'ccr', // connector_compliance_record (M-173, RBI 101F/101D/101B)
  'cba',
  'cdp',
  'car',
  'lcs',
  'lcsh',
  'qry',
  'dsr',
  'dbr', // data_breach (M-176, DPDP breach register)
  'arv',
  'ari',
  'rfl',
  'rlv',
  'set',
  'lbl',
  'pkv',
  'cbd',
  'snc',
  'trn',
  'exa',
  'vrf',
  'rs',
  'rsv',
  'sim',
  'val',
  'appr',
  'pub',
  'tc',
  'wfd',
  'wfv',
  'wfe',
  'wfse',
  'wft',
  'wfdl',
  'apk',
  'whs',
  'whd',
  'iwh',
  'rtp',
  'evp',
  'trg',
  'rpr',
  'exp',
  'sch',
  'imp',
  'job',
  'itc',
  'sec',
  'inc',
  'clt',
  'stm',
  'stl',
  'rmt',
  'rex',
  'dsp',
  'acc',
  'jrn',
  'ent',
  // MOD-DOC checklist items (SUB-DOC.02, ENT-048).
  'chk',
  // MOD-DOC documents (M-071): type, upload intent, version, review, access log.
  'dtp',
  'upi',
  'dvr',
  'drv',
  'dal',
  'apl',
  'dup',
  'otp',
  'tob',
  // P1-04 lender policy grid and matching (M-120): lender policy, match run, match result.
  'lpo',
  'lmr',
  'lmx',
  // TC-WF3-014 (migration 0166): a manager's override of a lender match result.
  'lmo',
  'fdc', // fee_disclosure (M-174, RBI 101N)
  'kfr', // kfs_receipt (M-174)
  // P2-04 lender document packs (M-121): lender pack profile.
  'lpp',
  // P2-01 (migration 0141): commission plan slab, invoice number series.
  'cslb',
  'invs',
  // P1-05 (migration 0130): credit-bureau report summary.
  'crp',
  // P1-03 (migration 0111): application collateral.
  'acol',
  // P4-15 (migration 0106): bank-statement analysis.
  'bsa',
  // P4-06 (migration 0108): a tenant's override of a master list value.
  'tmo',
  // Automatic credit review runs (migration 0155).
  'arv',
  // P1-07 (migration 0140): a lender's saved MIS sheet mapping.
  'mism',
  // P3-02 (migration 0125): push subscription, push delivery.
  'psb',
  'pdl',
  // P4-04 (migration 0123): balance-transfer detail, insurance line.
  'btd',
  'ins',
  // P4-12 (migration 0124): support ticket.
  'stk',
  // P4-10 (migration 0144): post-sanction condition, OTC/PDD item, final offer.
  'scnd',
  'opdd',
  'soff',
  // P4-11 (migration 0137): a lender's API connection.
  'lac',
  // P4-09 (migration 0143): a fee a lender charged on a case.
  'lfee',
  // P2-02 (migration 0146): a lender's statement column mapping.
  'lsm',
  // P4-16 (migration 0136): a fraud check of an application, and an entry of the negative list.
  'frc',
  'nlt',
  // P4-01 (migration 0113): reason master, lead enquiry history (the follow-up thread).
  'rsn',
  'leh',
  // P4-02 (migration 0114): lead-source connector, lead-source event.
  'lsc',
  'lse',
  // P4-03 (migration 0115): customer duplicate review, dedupe result.
  'cdr',
  'ddr',
  // P4-14 (migration 0117): telephony call, agent number, callback event.
  'tcl',
  'tan',
  'tce',
  // F-01 (migration 0148): a partner's tax profile, the tax worked out on one payout line.
  'ctp',
  'ptl',
  // F-02 (migration 0149): which record an import batch created, for its undo.
  'irl',
  // F-05 (migration 0178; added 2026-12-08, Contracts §15): a tenant's lender email inbox, a lender's email rule, one inbound lender email.
  'lei',
  'ler',
  'lme',
  // Calling lists (migration 0195; added 2026-12-14, Contracts §15): a list and one number on it.
  'cls',
  'cle',
] as const;
export type IdPrefix = (typeof ID_PREFIXES)[number];

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';

export function IdSchema<P extends IdPrefix>(prefix: P) {
  return z.string().regex(new RegExp(`^${prefix}_${ULID}$`), `must be a ${prefix}_ identifier`);
}
