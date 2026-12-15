// Staff uploads are accepted automatically (owner: Bhushan; project owner's decision 2026-12-15). A file a staff member (Sales, Loan Ops and
// the like, holding document.upload) uploads for a checklist item is accepted as soon as it scans CLEAN, with no second person. Files from a
// customer link, the connector portal, a partner API or a provider still wait for a person holding document.review, and so does a DigiLocker
// pull (its origin is not STAFF). This replaces, for staff uploads only, the maker-checker rule that the uploader cannot accept its own file.
// The tenant can switch it off (setting document.autoAcceptStaffUploads, read through DocumentSettingsPort): then a staff upload waits for
// a second person like any other, and items already accepted by rule stay accepted.
//
// How it is recorded: the version is ACCEPTED, the checklist item is ACCEPTED with reviewed_by = AUTO_ACCEPT_ACTOR (the table requires a
// reviewer; this is a system actor, shown as "System", never a person), and the audit trail has `document.auto_accepted` naming the uploader.
// No document_review row is written: that table holds a person's decision.
//
// A mistaken upload must stay fixable: an item that was accepted this way may take another upload (see acceptedAutomatically), which
// supersedes the earlier version and is accepted the same way.

/** The reviewer recorded on a checklist item accepted by the system; `SYSTEM:` ids are never looked up as users. */
export const AUTO_ACCEPT_ACTOR = 'SYSTEM:auto-accept-staff-upload';

/** Whether a file that has just been registered is accepted without review: a staff upload that scanned CLEAN. */
export function autoAcceptsUpload(v: { origin: string; scanStatus: string }): boolean {
  return v.origin === 'STAFF' && v.scanStatus === 'CLEAN';
}

/** A checklist item whose acceptance was the system's, so it may still take a replacement upload. */
export function acceptedAutomatically(item: { status?: unknown; reviewed_by?: unknown }): boolean {
  return String(item.status) === 'ACCEPTED' && item.reviewed_by === AUTO_ACCEPT_ACTOR;
}
