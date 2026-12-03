-- Migration 0115 (owner: Bhushan, task P4-03 of the multi-lender plan): dedupe depth, internal and lender dedupe.
-- Why: a borrower who applies again with another mobile number, or through another broker, was caught only when the mobile matched.
-- The dedupe step at lead capture now also matches the e-mail and a normalised name with the birth year and pincode, and a PAN held by
-- two customers becomes a customer-to-customer review. A match is only ever FLAGGED for a manager's decision, never merged by the
-- system. Each lender's own dedupe answer on a lender case is recorded too, with its reference masked.
--
-- Day-1 decision (P4-03 §4): customer pairs get their own table, customer_duplicate_review, instead of widening duplicate_review.
-- Widening would have replaced duplicate_review's two lead foreign keys with a subject check, and the lead merge, the lead list's
-- duplicate flag and the review queue all join duplicate_review to lead; a separate table keeps every lead review exactly as it is
-- and keeps a real foreign key on both customers. The API lists both in the same duplicate review screen.
--
--   lead.birth_year                 the year of birth a lead form may ask for (not the date of birth); NULL when not asked. Used only
--                                   with the name and pincode for the possible-duplicate match.
--   duplicate_review.match_reasons  why a lead pair was flagged: MOBILE, EMAIL, NAME_BIRTH_YEAR_PINCODE. Every review written before
--                                   this migration came from the mobile match alone, so existing rows read {MOBILE} (the column is
--                                   added with that default: no row is rewritten, no trigger fires).
--   customer_duplicate_review       one pair of customers suspected to be the same person (reason PAN), once per pair (pair_hash,
--                                   unique whatever the status, so a re-sent event never reopens a decided pair). OPEN, then
--                                   CONFIRMED (the same person: both kept and linked, never merged) or DISMISSED, with a reason.
--   dedupe_result                   one dedupe answer: INTERNAL (the CRM's own match, on a lead or a customer) or LENDER (a lender's
--                                   answer on a lender case: CLEAR, MATCH or NEGATIVE), the match reasons, the matched ids, the
--                                   lender reference MASKED by the API (never the raw reference), checked_at. Append-only.
--
-- RLS (app_tenant()) on both new tables; dsa_app SELECT, INSERT, UPDATE on customer_duplicate_review, SELECT and INSERT on
-- dedupe_result, no DELETE. No existing row is rewritten, no grant on an existing table changes. Idempotent.

SET search_path = app, extensions, public;

-- 1. The lead's year of birth, and the index the possible-duplicate match reads.
ALTER TABLE lead ADD COLUMN IF NOT EXISTS birth_year smallint;
ALTER TABLE lead DROP CONSTRAINT IF EXISTS lead_birth_year_check;
ALTER TABLE lead ADD CONSTRAINT lead_birth_year_check CHECK (birth_year IS NULL OR birth_year BETWEEN 1900 AND 2100);
CREATE INDEX IF NOT EXISTS lead_dedupe_fuzzy_idx ON lead (tenant_id, pincode, birth_year)
  WHERE birth_year IS NOT NULL AND pincode IS NOT NULL;

-- 2. Why a lead pair was flagged.
ALTER TABLE duplicate_review ADD COLUMN IF NOT EXISTS match_reasons text[] NOT NULL DEFAULT '{MOBILE}';
ALTER TABLE duplicate_review DROP CONSTRAINT IF EXISTS duplicate_review_match_reasons_check;
ALTER TABLE duplicate_review ADD CONSTRAINT duplicate_review_match_reasons_check
  CHECK (cardinality(match_reasons) BETWEEN 1 AND 3
     AND match_reasons <@ ARRAY['MOBILE','EMAIL','NAME_BIRTH_YEAR_PINCODE']::text[]);

-- 3. Customer pairs.
CREATE TABLE IF NOT EXISTS customer_duplicate_review (
  id                 text PRIMARY KEY CHECK (id ~ '^cdr_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id          text NOT NULL REFERENCES tenant(id),
  left_customer_id   text NOT NULL,
  right_customer_id  text NOT NULL,
  match_reasons      text[] NOT NULL
                     CHECK (cardinality(match_reasons) BETWEEN 1 AND 2
                        AND match_reasons <@ ARRAY['PAN','NAME_BIRTH_YEAR_PINCODE']::text[]),
  pair_hash          text NOT NULL CHECK (pair_hash ~ '^[0-9a-f]{64}$'),
  status             text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CONFIRMED','DISMISSED')),
  reason             text CHECK (reason IS NULL OR char_length(reason) BETWEEN 3 AND 200),
  resolved_by        text,
  resolved_at        timestamptz,
  lock_version       integer NOT NULL DEFAULT 0,
  created_at         timestamptz NOT NULL DEFAULT now(),
  created_by         text NOT NULL,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  updated_by         text NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT customer_duplicate_review_pair_once UNIQUE (tenant_id, pair_hash),
  FOREIGN KEY (tenant_id, left_customer_id)  REFERENCES customer (tenant_id, id),
  FOREIGN KEY (tenant_id, right_customer_id) REFERENCES customer (tenant_id, id),
  CONSTRAINT customer_duplicate_review_order_check CHECK (left_customer_id < right_customer_id),
  CONSTRAINT customer_duplicate_review_resolved_check
    CHECK ((status = 'OPEN') = (resolved_at IS NULL)
       AND (status = 'OPEN' OR (resolved_by IS NOT NULL AND reason IS NOT NULL)))
);
CREATE INDEX IF NOT EXISTS customer_duplicate_review_queue_idx ON customer_duplicate_review (tenant_id, status, created_at, id);
CREATE INDEX IF NOT EXISTS customer_duplicate_review_right_idx ON customer_duplicate_review (tenant_id, right_customer_id);
CREATE INDEX IF NOT EXISTS customer_duplicate_review_left_idx ON customer_duplicate_review (tenant_id, left_customer_id);
DROP TRIGGER IF EXISTS customer_duplicate_review_touch ON customer_duplicate_review;
CREATE TRIGGER customer_duplicate_review_touch BEFORE UPDATE ON customer_duplicate_review
  FOR EACH ROW EXECUTE FUNCTION touch_row();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'customer_duplicate_review'
                    AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('customer_duplicate_review');
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON customer_duplicate_review TO dsa_app;

-- 4. Dedupe answers, internal and from lenders.
CREATE TABLE IF NOT EXISTS dedupe_result (
  id                text PRIMARY KEY CHECK (id ~ '^ddr_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id         text NOT NULL REFERENCES tenant(id),
  source            text NOT NULL CHECK (source IN ('INTERNAL','LENDER')),
  subject_type      text NOT NULL CHECK (subject_type IN ('LEAD','CUSTOMER','LENDER_CASE')),
  subject_id        text NOT NULL CHECK (char_length(subject_id) BETWEEN 3 AND 64),
  lender_case_id    text,
  lender_id         text,
  outcome           text NOT NULL CHECK (outcome IN ('CLEAR','MATCH','NEGATIVE')),
  match_reasons     text[] NOT NULL DEFAULT '{}'
                    CHECK (match_reasons <@ ARRAY['MOBILE','EMAIL','NAME_BIRTH_YEAR_PINCODE','PAN']::text[]),
  matched_ids       text[] NOT NULL DEFAULT '{}' CHECK (cardinality(matched_ids) <= 20),
  -- The lender's reference, masked by the API (asterisks and at most the last four characters); never the reference itself.
  reference_masked  text CHECK (reference_masked IS NULL OR reference_masked ~ '^\*{4,}[A-Za-z0-9]{0,4}$'),
  note              text CHECK (note IS NULL OR char_length(note) BETWEEN 3 AND 300),
  checked_at        timestamptz NOT NULL,
  recorded_by       text NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, lender_case_id) REFERENCES lender_case (tenant_id, id),
  FOREIGN KEY (tenant_id, lender_id)      REFERENCES lender (tenant_id, id),
  -- A lender's answer is about one lender case and names its lender; an internal match names no lender and no reference.
  CONSTRAINT dedupe_result_subject_check CHECK (
    (source = 'LENDER' AND subject_type = 'LENDER_CASE' AND lender_case_id = subject_id AND lender_id IS NOT NULL)
    OR (source = 'INTERNAL' AND subject_type IN ('LEAD','CUSTOMER') AND lender_case_id IS NULL AND lender_id IS NULL
        AND reference_masked IS NULL AND outcome IN ('CLEAR','MATCH'))),
  CONSTRAINT dedupe_result_match_check CHECK (outcome <> 'MATCH' OR source = 'LENDER' OR cardinality(matched_ids) >= 1)
);
CREATE INDEX IF NOT EXISTS dedupe_result_subject_idx ON dedupe_result (tenant_id, subject_type, subject_id, checked_at DESC, id DESC);
DROP TRIGGER IF EXISTS dedupe_result_append_only ON dedupe_result;
CREATE TRIGGER dedupe_result_append_only BEFORE UPDATE OR DELETE ON dedupe_result
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'app' AND tablename = 'dedupe_result'
                    AND policyname = 'tenant_isolation') THEN
    CALL enable_tenant_rls('dedupe_result');
  END IF;
END $$;
GRANT SELECT, INSERT ON dedupe_result TO dsa_app;
