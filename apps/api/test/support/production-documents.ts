// The document settings a production configuration needs (src/document-guard.ts): a bucket and a malware scanner address. Tests that load a
// production configuration spread this in so they keep testing what they are about. Synthetic values only.
export const PRODUCTION_DOCUMENT_ENV: Record<string, string> = {
  DOCUMENT_STORE: 's3',
  DOCUMENT_S3_ENDPOINT: 'https://s3.example.test',
  DOCUMENT_S3_BUCKET: 'documents-synthetic',
  DOCUMENT_S3_ACCESS_KEY_ID: 'access-synthetic',
  DOCUMENT_S3_SECRET_ACCESS_KEY: 'secret-access-synthetic-value',
  CLAMAV_ADDRESS: 'clamd.internal:3310',
};
