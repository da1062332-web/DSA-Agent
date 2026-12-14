-- Migration 0193: customer bank account details (encrypted & masked account number, IFSC, bank name, account type).
-- Required before a customer profile is considered complete or a loan application proceeds past draft / review / lender submission.
SET search_path = app, extensions, public;

CREATE TABLE IF NOT EXISTS customer_bank_account (
  tenant_id                 text NOT NULL REFERENCES tenant(id),
  customer_id               text NOT NULL,
  account_holder_name       text NOT NULL CHECK (char_length(account_holder_name) BETWEEN 2 AND 150),
  bank_name                 text NOT NULL CHECK (char_length(bank_name) BETWEEN 2 AND 120),
  account_number_ciphertext bytea NOT NULL,
  account_number_masked     text NOT NULL CHECK (char_length(account_number_masked) BETWEEN 6 AND 22),
  ifsc_code                 text NOT NULL CHECK (ifsc_code ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
  account_type              text NOT NULL CHECK (account_type IN ('SAVINGS', 'CURRENT')),
  lock_version              integer NOT NULL DEFAULT 0,
  created_at                timestamptz NOT NULL DEFAULT now(),
  created_by                text NOT NULL,
  updated_at                timestamptz NOT NULL DEFAULT now(),
  updated_by                text NOT NULL,
  PRIMARY KEY (tenant_id, customer_id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customer (tenant_id, id)
);

CALL enable_tenant_rls('customer_bank_account');
GRANT SELECT, INSERT, UPDATE ON customer_bank_account TO dsa_app;
