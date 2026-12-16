// The full package for a banking partner case (owner: Bhushan; 2026-12-15): the application as a PDF, then the documents the case's
// frozen submission package lists, in one file. It is what goes to the banking partner by any route that is not a direct API push:
// uploaded to their portal, attached to an email, or printed for the branch docket.
// The documents come from GET /v1/lender-cases/{id}/pack (audited by the API, checked against the frozen manifest). The application
// is gathered through the same screens' endpoints as the printable page, so a user sees in it only what their role may read.
import { apiFetch, apiFetchFile, saveBlob } from '../../api/client';
import type { Application } from '../applications/ApplicationsPage';
import { buildApplicationPdf } from '../applications/file/application-pdf';
import { gatherSnapshot } from '../applications/file/DownloadApplicationButton';
import { applicationNumber } from '../applications/loan-file';
import { combineApplicationAndPack } from './combine-pack';
import type { LenderCaseResource, SubmissionChannel } from './types';

/** The channels that need the package as a file in hand. A direct API push sends the documents itself. */
export const FILE_CHANNELS: readonly SubmissionChannel[] = ['PORTAL', 'EMAIL', 'PHYSICAL'];

export const needsPackageFile = (channel: SubmissionChannel): boolean => FILE_CHANNELS.includes(channel);

/** What to do with the downloaded package, by channel. */
export const PACKAGE_NEXT_STEP: Partial<Record<SubmissionChannel, string>> = {
  PORTAL: "upload it to the banking partner's portal.",
  EMAIL: 'attach it to your email to the banking partner.',
  PHYSICAL: "print it and take it to the banking partner's branch.",
};

const slug = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/**
 * Builds the package and saves it, and returns the file's name. Throws the API's own refusal (no frozen package, a document that is
 * gone, no permission) so the caller can say it; nothing is saved then.
 */
export async function downloadFullPackage(
  applicationId: string,
  lenderCase: Pick<LenderCaseResource, 'id' | 'attemptNo'>,
): Promise<string> {
  const [pack, app] = await Promise.all([
    apiFetchFile(`/v1/lender-cases/${encodeURIComponent(lenderCase.id)}/pack`),
    apiFetch<Application>(`/v1/applications/${encodeURIComponent(applicationId)}`),
  ]);
  const snapshot = await gatherSnapshot(app);
  const num = applicationNumber(app.id);
  const applicationPdf = await buildApplicationPdf(snapshot, { attemptNo: lenderCase.attemptNo });
  const combined = await combineApplicationAndPack(
    applicationPdf,
    { bytes: new Uint8Array(await pack.blob.arrayBuffer()), contentType: pack.contentType },
    `00-${num}-application.pdf`,
  );

  const partner = snapshot.lenderCases.find((c) => c.attemptNo === lenderCase.attemptNo)?.lenderName;
  const fileName = [num, partner ? slug(partner) : '', `attempt-${lenderCase.attemptNo}`, 'package']
    .filter(Boolean)
    .join('-')
    .concat(`.${combined.extension}`);
  saveBlob(
    new Blob([combined.bytes as BlobPart], {
      type: combined.extension === 'pdf' ? 'application/pdf' : 'application/zip',
    }),
    fileName,
  );
  return fileName;
}
