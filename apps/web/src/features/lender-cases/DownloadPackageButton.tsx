// The banking partner package on a completed loan file (owner: Bhushan; 2026-12-16): the application as a PDF and the documents that
// were locked for the partner, in one file, from the same banner as "Download application". It is the package of the case that carried
// the loan. A user without lender_case.submit, or a file with no locked package, sees no button.
import { Button } from '@mui/material';
import { useMutation, useQuery } from '@tanstack/react-query';
import { errorText } from '../../api/client';
import { useCan } from '../../shell/Can';
import { useToast } from '../../shell/toast';
import { fetchLenderCases } from './api';
import { DEFAULT_IDENTITY_REASON, identityMessage } from './form-identity';
import { completedPackageCase, downloadFullPackage } from './full-package';
import type { LenderCaseResource } from './types';

export function DownloadPackageButton({ applicationId }: { applicationId: string }) {
  const canSubmit = useCan('lender_case.submit');
  const canRevealIdentity = useCan('customer.reveal_sensitive');
  const toast = useToast();
  // The same key as the attempts list under the banner, so the cases are read once.
  const { data: cases = [] } = useQuery({
    queryKey: ['lender-cases', applicationId],
    queryFn: () => fetchLenderCases(applicationId),
    enabled: canSubmit,
  });

  const download = useMutation({
    meta: { handled: true },
    mutationFn: (lenderCase: LenderCaseResource) =>
      downloadFullPackage(applicationId, lenderCase, {
        identityReason: canRevealIdentity ? DEFAULT_IDENTITY_REASON : null,
      }),
    onSuccess: ({ fileName, identity }) => {
      const masked = identity.state === 'PARTIAL' || identity.state === 'MASKED';
      const say = masked ? toast.warning : toast.success;
      say(`The full package (${fileName}) was downloaded.${identityMessage(identity)}`);
    },
    onError: (err: unknown) => toast.error(`The package could not be downloaded. ${errorText(err)}`),
  });

  const target = completedPackageCase(cases);
  if (!canSubmit || !target) return null;

  return (
    <Button
      size="small"
      variant="outlined"
      disabled={download.isPending}
      onClick={() => download.mutate(target)}
      data-testid="application.download-package"
      sx={{ whiteSpace: 'nowrap' }}
    >
      {download.isPending ? 'Preparing…' : 'Download package'}
    </Button>
  );
}
