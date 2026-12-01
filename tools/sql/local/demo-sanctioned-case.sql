-- tools/sql/local/demo-sanctioned-case.sql — owner: Devyani (P4-10). LOCAL ONLY, synthetic data.
--
-- Puts one sanctioned lender case into the demo-alpha tenant so the Post-sanction section has something to open,
-- plus one already-overdue condition and one pending document. Idempotent: run it twice, nothing doubles.
--
--   $dbc = docker ps --filter 'name=supabase_db' --format '{{.Names}}' | Select-Object -First 1
--   Get-Content tools\sql\local\demo-sanctioned-case.sql -Raw | docker exec -i $dbc psql -U postgres -d postgres
--
-- The chain matches tests/isolation/cases/post-sanction.spec.ts, which is proven against every constraint — in
-- particular lender_case needs submitted_at and submission_channel once it is past PACKAGE_READY (migration 0022).
SET search_path = app, extensions, public;

DO $$
DECLARE
  t_id   text;
  b_id   text;
  o_id   text;
  u_id   text;
BEGIN
  SELECT id INTO t_id FROM tenant WHERE slug = 'demo-alpha';
  IF t_id IS NULL THEN
    RAISE EXCEPTION 'No demo-alpha tenant. Run: npm run provision:tenant -w @dsa/tools';
  END IF;

  SELECT id INTO b_id FROM branch WHERE tenant_id = t_id ORDER BY code LIMIT 1;
  SELECT id INTO o_id FROM organisation WHERE tenant_id = t_id LIMIT 1;
  SELECT id INTO u_id FROM app_user WHERE tenant_id = t_id AND email = 'owner@alpha.com';
  IF u_id IS NULL THEN
    SELECT id INTO u_id FROM app_user WHERE tenant_id = t_id LIMIT 1;
  END IF;

  INSERT INTO customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
  VALUES ('cust_demo_psc', t_id, 'INDIVIDUAL', 'Rohit Deshmukh', b_id, u_id, u_id)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source,
                    owner_user_id, created_by, updated_by)
  VALUES ('lead_demo_psc', t_id, b_id, 'Rohit Deshmukh', '+919876500123',
          decode('000000000000000000000000000000d1', 'hex'), 'HL', 'PHONE', u_id, u_id, u_id)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO lender (id, tenant_id, name, lender_type, created_by, updated_by)
  VALUES ('lnd_demo_psc', t_id, 'HDFC Bank (demo)', 'BANK', u_id, u_id)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO loan_product (id, tenant_id, lender_id, name, category, applicant_types, secured, status,
                            created_by, updated_by)
  VALUES ('prd_demo_psc', t_id, 'lnd_demo_psc', 'Home Loan (demo)', 'HL', '{SALARIED}', true, 'ACTIVE', u_id, u_id)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO loan_product_version (id, tenant_id, product_id, version_no, effective_from, amount_min, amount_max,
                                    currency, tenure_min_months, tenure_max_months, created_by)
  VALUES ('prv_demo_psc', t_id, 'prd_demo_psc', 1, '2026-01-01T00:00:00Z', 500000, 10000000, 'INR', 60, 240, u_id)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO empanelment (id, tenant_id, organisation_id, lender_id, dsa_code, valid_range, permitted_categories,
                           status, created_by, updated_by)
  VALUES ('emp_demo_psc', t_id, o_id, 'lnd_demo_psc', 'DSA_DEMO_PSC',
          daterange(current_date - 30, current_date + 365), array['HL'], 'ACTIVE', u_id, u_id)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO loan_application (id, tenant_id, branch_id, customer_id, lead_id, product_category, product_version_id,
                                requested_amount, applicant_type, status, sales_owner_id, created_by, updated_by)
  VALUES ('app_demo_psc', t_id, b_id, 'cust_demo_psc', 'lead_demo_psc', 'HL', 'prv_demo_psc', 2500000, 'SALARIED',
          'DOCUMENTS_PENDING', u_id, u_id, u_id)
  ON CONFLICT (id) DO NOTHING;

  -- Past PACKAGE_READY, so submitted_at and submission_channel are required by the table's own CHECK.
  INSERT INTO lender_case (id, tenant_id, application_id, lender_id, product_version_id, empanelment_id, attempt_no,
                           status, submitted_at, submission_channel, created_by, updated_by)
  VALUES ('lcs_demo_psc', t_id, 'app_demo_psc', 'lnd_demo_psc', 'prv_demo_psc', 'emp_demo_psc', 1,
          'SANCTIONED', now() - interval '10 days', 'EMAIL', u_id, u_id)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO sanction (id, tenant_id, lender_case_id, version, amount, tenure_months, rate_value, rate_type,
                        conditions, sanction_date, valid_until, created_by, updated_by)
  VALUES ('snc_demo_psc', t_id, 'lcs_demo_psc', 1, 2500000, 180, 9.25, 'FLOATING',
          ARRAY['PDC cheques within 15 days', 'eNACH mandate before first disbursal'],
          current_date - 5, current_date + 55, u_id, u_id)
  ON CONFLICT (id) DO NOTHING;

  -- One already overdue, one not: the screen should show exactly one red row and "1 overdue".
  INSERT INTO sanction_condition (id, tenant_id, sanction_id, text, status, owner_user_id, due_date, source,
                                  created_by, updated_by)
  VALUES ('scnd_demo_psc_1', t_id, 'snc_demo_psc', 'Original property papers', 'OPEN', u_id,
          current_date - 2, 'LETTER', u_id, u_id)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO otc_pdd_item (id, tenant_id, sanction_id, kind, description, status, due_date, created_by, updated_by)
  VALUES ('opdd_demo_psc_1', t_id, 'snc_demo_psc', 'PDD', 'Registered sale deed', 'PENDING',
          current_date + 20, u_id, u_id)
  ON CONFLICT (id) DO NOTHING;

  RAISE NOTICE 'Demo sanctioned case ready: open /sanctions/lcs_demo_psc';
END $$;
