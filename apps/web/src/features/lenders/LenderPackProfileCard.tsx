// Lender pack profile on /lenders/:id (owner: Dipanshu; task P2-04, API-LND-PCK-001/002). The order a lender wants documents in,
// how each file in the downloaded pack is named, and whether the pack is a ZIP or one merged PDF. A lender without a profile uses the default (manifest order, {seq}_{docType}).
// Viewing needs a lender permission or lender_case.submit; saving needs lender.manage or config.manage and sends the version it
// loaded (If-Match; "0" creates the lender's profile). The preview uses the same naming function as the download.
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CardHeader,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  FormHelperText,
  IconButton,
  List,
  ListItem,
  ListItemText,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import type { LenderPackProfile } from '@dsa/contracts';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, errorText } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { useLookup } from '../admin/api';
import {
  PACK_FILENAME_PRESETS,
  PACK_TOKEN_LABELS,
  appendToken,
  describeFilenamePattern,
  matchingPreset,
  move,
  patternError,
  previewNames,
} from './pack-profile';

interface DocumentTypeOption {
  code: string;
  name: string;
}

export function LenderPackProfileCard({ lenderId }: { lenderId: string }) {
  const me = useMe();
  const canRead = ['lender.read', 'lender.manage', 'config.manage', 'lender_case.submit'].some((c) =>
    hasPermission(me.data, c),
  );
  const canEdit = hasPermission(me.data, 'lender.manage') || hasPermission(me.data, 'config.manage');
  const path = `/v1/lenders/${lenderId}/pack-profile`;
  const profile = useQuery({
    queryKey: [path],
    queryFn: () => apiFetch<LenderPackProfile>(path),
    enabled: canRead,
  });
  const types = useLookup<DocumentTypeOption>('/v1/document-types', {}, canRead);
  const [editing, setEditing] = useState(false);

  if (!canRead) return null;
  const p = profile.data;
  const typeName = (code: string) => types.data?.find((t) => t.code === code)?.name ?? code;

  return (
    <Card sx={{ mb: 4 }} data-testid="lenderPack.card">
      <CardHeader
        title={
          <Typography variant="h6" fontWeight={700}>
            Document pack
          </Typography>
        }
        subheader="How this banking partner wants the submission pack: the document order, the file names, and a ZIP or one PDF."
        action={
          canEdit &&
          p && (
            <Button
              variant="outlined"
              size="small"
              onClick={() => setEditing(true)}
              data-testid="lenderPack.edit"
            >
              Edit pack profile
            </Button>
          )
        }
      />
      <Divider />
      <CardContent>
        {profile.error ? <Alert severity="error">{errorText(profile.error)}</Alert> : null}
        {p ? (
          <Stack spacing={2}>
            {p.isDefault ? (
              <Alert severity="info" data-testid="lenderPack.default">
                No pack profile yet: files keep the package order and are named by{' '}
                {describeFilenamePattern(p.filenamePattern)}.
              </Alert>
            ) : null}
            <Box>
              <Typography variant="caption" color="text.secondary">
                Document order
              </Typography>
              <Stack
                direction="row"
                spacing={1}
                flexWrap="wrap"
                useFlexGap
                sx={{ mt: 0.5 }}
                data-testid="lenderPack.order"
              >
                {p.documentOrder.length === 0 ? (
                  <Typography variant="body2">As in the package</Typography>
                ) : (
                  p.documentOrder.map((code, i) => (
                    <Chip key={code} size="small" label={`${i + 1}. ${typeName(code)}`} />
                  ))
                )}
              </Stack>
            </Box>
            <Box>
              <Typography variant="caption" color="text.secondary">
                File name style
              </Typography>
              <Typography variant="body2">{describeFilenamePattern(p.filenamePattern)}</Typography>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ fontFamily: 'monospace' }}
                data-testid="lenderPack.pattern"
              >
                {p.filenamePattern}
              </Typography>
            </Box>
            <Box>
              <Typography variant="caption" color="text.secondary">
                Downloaded as
              </Typography>
              <Typography variant="body2" data-testid="lenderPack.format">
                {p.mergePdf ? 'One merged PDF' : 'ZIP of separate files'}
              </Typography>
            </Box>
          </Stack>
        ) : null}
      </CardContent>
      {editing && p ? (
        <PackProfileDialog
          path={path}
          profile={p}
          types={types.data ?? []}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </Card>
  );
}

function PackProfileDialog({
  path,
  profile,
  types,
  onClose,
}: {
  path: string;
  profile: LenderPackProfile;
  types: DocumentTypeOption[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [order, setOrder] = useState<string[]>(profile.documentOrder);
  const [pattern, setPattern] = useState(profile.filenamePattern);
  const [customMode, setCustomMode] = useState(() => matchingPreset(profile.filenamePattern) === null);
  const [adding, setAdding] = useState('');
  const [mergePdf, setMergePdf] = useState(profile.mergePdf);
  const save = useMutation({
    meta: { handled: true },
    mutationFn: () =>
      apiFetch<LenderPackProfile>(path, {
        method: 'PUT',
        version: profile.version,
        body: { documentOrder: order, filenamePattern: pattern.trim(), mergePdf },
      }),
    onSuccess: (saved) => {
      qc.setQueryData([path], saved);
      onClose();
    },
  });
  const preset = matchingPreset(pattern);
  const presetValue = customMode || !preset ? 'custom' : preset.id;
  const error = patternError(pattern.trim());
  const preview = previewNames(order, pattern.trim());
  const name = (code: string) => types.find((t) => t.code === code)?.name ?? code;
  const available = types.filter((t) => !order.includes(t.code));

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Pack profile</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            List the document types in the order the banking partner wants them. Types you do not list follow, in the
            package order.
          </Typography>
          <List dense data-testid="lenderPack.dialog.order">
            {order.map((code, i) => (
              <ListItem
                key={code}
                secondaryAction={
                  <Stack direction="row">
                    <IconButton
                      size="small"
                      aria-label="Move up"
                      disabled={i === 0}
                      onClick={() => setOrder(move(order, i, -1))}
                      data-testid={`lenderPack.up.${code}`}
                    >
                      ↑
                    </IconButton>
                    <IconButton
                      size="small"
                      aria-label="Move down"
                      disabled={i === order.length - 1}
                      onClick={() => setOrder(move(order, i, 1))}
                      data-testid={`lenderPack.down.${code}`}
                    >
                      ↓
                    </IconButton>
                    <IconButton
                      size="small"
                      aria-label="Remove"
                      onClick={() => setOrder(order.filter((c) => c !== code))}
                      data-testid={`lenderPack.remove.${code}`}
                    >
                      ×
                    </IconButton>
                  </Stack>
                }
              >
                <ListItemText primary={`${i + 1}. ${name(code)}`} secondary={code} />
              </ListItem>
            ))}
          </List>
          <TextField
            select
            size="small"
            label="Add a document type"
            value={adding}
            onChange={(e) => {
              setOrder([...order, e.target.value]);
              setAdding('');
            }}
            disabled={available.length === 0 || order.length >= 60}
            inputProps={{ 'data-testid': 'lenderPack.add' }}
          >
            {available.map((t) => (
              <MenuItem key={t.code} value={t.code}>
                {t.name}
              </MenuItem>
            ))}
          </TextField>
          <Box>
            <FormControlLabel
              control={
                <Checkbox
                  checked={mergePdf}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setMergePdf(checked);
                    if (checked && patternError(pattern.trim())) {
                      setPattern(PACK_FILENAME_PRESETS[0]!.pattern);
                      setCustomMode(false);
                    }
                  }}
                  inputProps={{ 'data-testid': 'lenderPack.mergePdf' } as never}
                />
              }
              label="Merge into one PDF"
            />
            <FormHelperText>
              Pages follow the order above. Works with PDF, JPEG and PNG files; other files need the ZIP.
            </FormHelperText>
          </Box>
          {mergePdf ? (
            <Alert severity="info">
              All documents are combined into one PDF in the order above, so individual ZIP file names are not used.
            </Alert>
          ) : (
            <>
              <TextField
                select
                size="small"
                label="How files in the ZIP are named"
                value={presetValue}
                onChange={(e) => {
                  const chosen = PACK_FILENAME_PRESETS.find((p) => p.id === e.target.value);
                  if (chosen) {
                    setCustomMode(false);
                    setPattern(chosen.pattern);
                  } else {
                    setCustomMode(true);
                  }
                }}
                inputProps={{ 'data-testid': 'lenderPack.patternPreset' }}
              >
                {PACK_FILENAME_PRESETS.map((p) => (
                  <MenuItem key={p.id} value={p.id}>
                    {p.label} (e.g. {p.example})
                  </MenuItem>
                ))}
                <MenuItem value="custom">Custom pattern…</MenuItem>
              </TextField>
              {customMode ? (
                <Stack spacing={1}>
                  <Box>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
                      Click to add parts (Number is required so files never overwrite each other)
                    </Typography>
                    <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                      {PACK_TOKEN_LABELS.map((t) => (
                        <Chip
                          key={t.token}
                          size="small"
                          variant="outlined"
                          label={`+ ${t.label}`}
                          onClick={() => setPattern((prev) => appendToken(prev, t.token))}
                          data-testid={`lenderPack.token.${t.token}`}
                        />
                      ))}
                    </Stack>
                  </Box>
                  <TextField
                    size="small"
                    label="Custom file name pattern"
                    required
                    value={pattern}
                    onChange={(e) => setPattern(e.target.value)}
                    error={!!error}
                    helperText={
                      error ?? 'You can use letters, digits, spaces, _ . - and the clickable parts above.'
                    }
                    inputProps={{ 'data-testid': 'lenderPack.patternInput' }}
                  />
                </Stack>
              ) : null}
              {preview.length ? (
                <Box data-testid="lenderPack.preview">
                  <Typography variant="caption" color="text.secondary">
                    Example file names in the ZIP
                  </Typography>
                  {preview.map((n) => (
                    <Typography key={n} variant="body2" sx={{ fontFamily: 'monospace' }}>
                      {n}
                    </Typography>
                  ))}
                </Box>
              ) : null}
            </>
          )}
          {save.error ? <Alert severity="error">{errorText(save.error)}</Alert> : null}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} data-testid="lenderPack.cancel">
          Cancel
        </Button>
        <Button
          variant="contained"
          disabled={!!error || save.isPending}
          onClick={() => save.mutate()}
          data-testid="lenderPack.save"
        >
          Save
        </Button>
      </DialogActions>
    </Dialog>
  );
}
