-- Migration 0116 (owner: Bhushan, task P3-01 of the multi-lender plan): telecaller routing by language and pincode.
-- Why: digital leads must reach a telecaller who speaks the customer's language and covers the customer's area, and a call outcome
-- of INTERESTED is what makes the telecaller hand the lead over to the branch relationship manager. Additive only: three columns,
-- their CHECKs and one widened CHECK; no row is rewritten, no grant changes.
--
--   lead.preferred_language        the customer's preferred language (ISO 639-1, upper case: EN, HI, MR, KN, TA, TE, GU, BN, ML,
--                                  PA); NULL when not asked. Not an S3-class field.
--   work_queue.languages           the languages a telecaller queue serves. A queue with at least one language is a telecaller
--                                  queue; routing sends a lead with a preferred language to the best active one that takes LEAD
--                                  records (same branch first, then the longest pincode prefix, then any tenant-wide queue).
--   work_queue.pincode_prefixes    the pincode prefixes (1 to 6 digits, e.g. '411' for Pune) a telecaller queue covers; empty
--                                  means every pincode.
--   activity.outcome_code          gains INTERESTED (the CHECK is replaced by a wider one; every existing value stays allowed).
--
-- When no telecaller queue matches, routing falls back to the existing branch routing (DK-lead.assignment, then the default
-- queue), so a tenant that configures no language leaves routing exactly as it was.
-- Idempotent: columns use IF NOT EXISTS and every constraint is dropped by name before it is added, so a second run is a no-op.

SET search_path = app, extensions, public;

ALTER TABLE lead ADD COLUMN IF NOT EXISTS preferred_language text;
ALTER TABLE lead DROP CONSTRAINT IF EXISTS lead_preferred_language_check;
ALTER TABLE lead ADD CONSTRAINT lead_preferred_language_check
  CHECK (preferred_language IS NULL
         OR preferred_language IN ('EN','HI','MR','KN','TA','TE','GU','BN','ML','PA'));

ALTER TABLE work_queue ADD COLUMN IF NOT EXISTS languages text[] NOT NULL DEFAULT '{}';
ALTER TABLE work_queue ADD COLUMN IF NOT EXISTS pincode_prefixes text[] NOT NULL DEFAULT '{}';
ALTER TABLE work_queue DROP CONSTRAINT IF EXISTS work_queue_languages_check;
ALTER TABLE work_queue ADD CONSTRAINT work_queue_languages_check
  CHECK (languages <@ ARRAY['EN','HI','MR','KN','TA','TE','GU','BN','ML','PA']::text[]);
ALTER TABLE work_queue DROP CONSTRAINT IF EXISTS work_queue_pincode_prefixes_check;
ALTER TABLE work_queue ADD CONSTRAINT work_queue_pincode_prefixes_check
  CHECK (cardinality(pincode_prefixes) <= 200
         AND (cardinality(pincode_prefixes) = 0
              OR array_to_string(pincode_prefixes, ',') ~ '^[1-9][0-9]{0,5}(,[1-9][0-9]{0,5})*$'));
-- A pincode prefix only narrows a telecaller queue; a queue without languages never routes by pincode.
ALTER TABLE work_queue DROP CONSTRAINT IF EXISTS work_queue_prefix_needs_language_check;
ALTER TABLE work_queue ADD CONSTRAINT work_queue_prefix_needs_language_check
  CHECK (cardinality(pincode_prefixes) = 0 OR cardinality(languages) > 0);

-- activity.outcome_code: the 0003 CHECK is unnamed (Postgres called it activity_outcome_code_check). Replace it with a wider one.
ALTER TABLE activity DROP CONSTRAINT IF EXISTS activity_outcome_code_check;
ALTER TABLE activity ADD CONSTRAINT activity_outcome_code_check
  CHECK (outcome_code IS NULL OR outcome_code IN ('CONNECTED','NO_ANSWER','BUSY','SWITCHED_OFF','WRONG_NUMBER',
                                                  'CALLBACK_REQUESTED','NOT_INTERESTED','INTERESTED','OTHER'));
