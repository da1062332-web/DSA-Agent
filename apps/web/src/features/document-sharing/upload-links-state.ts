// Whether customer upload links can be sent (owner: Dev 3, MOD-DSH). Mirrors PUBLIC_UPLOAD_OPEN in
// apps/api/src/modules/origination/document-sharing/router.ts: the public upload route is closed by the 2026-11-04 containment, and
// the API refuses every new link while it is. The screens read this so they do not offer a link that can only fail (role test
// 2026-12-09, O-05). Reopening the route changes both values in one reviewed change; the API stays the check.
export const CUSTOMER_UPLOAD_LINKS_OPEN = false;

export const UPLOAD_LINKS_OFF_TEXT =
  'Customer upload links are switched off for now. Upload the documents from the application checklist instead.';
