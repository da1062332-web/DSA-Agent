// "My referral link and QR" (task F-09, owner Bhushan), on the partner portal. A customer who opens the link fills a short enquiry form, and the
// lead is credited to this partner. The QR code is made in the browser from the link; nothing about the partner is in it.
import { Alert, Box, Button, Skeleton, Stack, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { errorText } from '../../api/client';
import { getReferralLink } from './api';
import { referralMessage, referralUrl } from './referral-model';

export function ReferralLinkCard() {
  const link = useQuery({
    queryKey: ['partner-portal', 'referral-link'],
    queryFn: getReferralLink,
    retry: false,
  });
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const url = link.data ? referralUrl(link.data.path, window.location.origin) : null;

  useEffect(() => {
    let alive = true;
    if (url) {
      QRCode.toDataURL(url, { margin: 1, width: 240, errorCorrectionLevel: 'M' })
        .then((data) => alive && setQr(data))
        .catch(() => alive && setQr(null));
    }
    return () => {
      alive = false;
    };
  }, [url]);

  if (link.isLoading) return <Skeleton variant="rounded" height={140} sx={{ mb: 3 }} />;
  if (link.isError || !link.data || !url) {
    return (
      <Alert severity="info" sx={{ mb: 3 }} data-testid="cpt.referral-link.unavailable">
        {link.isError ? errorText(link.error) : 'Your referral link is not available yet.'}
      </Alert>
    );
  }

  return (
    <Box
      sx={{ border: '1px solid #E2E8F0', borderRadius: 2, p: 2.5, mb: 3, bgcolor: '#FFFFFF' }}
      data-testid="cpt.referral-link"
    >
      <Typography fontWeight={700}>My referral link and QR</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Share this with a customer, or let them scan the QR. They tell us what they need and the enquiry is
        credited to you.
        {link.data.submissions > 0 &&
          ` ${link.data.submissions} ${link.data.submissions === 1 ? 'enquiry has' : 'enquiries have'} come through it.`}
      </Typography>
      {!link.data.active && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          This link is switched off by your DSA, so enquiries through it are not taken.
        </Alert>
      )}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={3} alignItems={{ sm: 'flex-start' }}>
        {qr && (
          <Box
            component="img"
            src={qr}
            alt="QR code for your referral link"
            sx={{ width: 160, height: 160, border: '1px solid #E2E8F0', borderRadius: 1 }}
            data-testid="cpt.referral-link.qr"
          />
        )}
        <Stack spacing={1.5} sx={{ flex: 1, minWidth: 0 }}>
          <TextField
            size="small"
            fullWidth
            label="Link"
            value={url}
            InputProps={{ readOnly: true }}
            inputProps={{ 'data-testid': 'cpt.referral-link.url' }}
          />
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Button
              variant="outlined"
              onClick={() => {
                void navigator.clipboard?.writeText(url);
                setCopied(true);
              }}
              data-testid="cpt.referral-link.copy"
            >
              {copied ? 'Copied' : 'Copy link'}
            </Button>
            <Button
              variant="outlined"
              component="a"
              href={`https://wa.me/?text=${encodeURIComponent(referralMessage(url))}`}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="cpt.referral-link.whatsapp"
            >
              Send on WhatsApp
            </Button>
            {qr && (
              <Button
                variant="outlined"
                component="a"
                href={qr}
                download="referral-qr.png"
                data-testid="cpt.referral-link.download"
              >
                Download QR
              </Button>
            )}
          </Stack>
        </Stack>
      </Stack>
    </Box>
  );
}
