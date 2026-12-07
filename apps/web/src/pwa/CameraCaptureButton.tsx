// P3-02 camera document capture (owner: Dipanshu). On a phone the button opens the rear camera; on a desktop it opens the file
// picker for images. The photo is compressed before it is handed to onCapture, which uploads it like any other file.
import { Button, CircularProgress } from '@mui/material';
import { useRef, useState } from 'react';
import { compressImage } from './compress-image';

export interface CameraCaptureButtonProps {
  onCapture: (file: File) => Promise<void> | void;
  disabled?: boolean;
  testId: string;
  label?: string;
}

export function CameraCaptureButton({
  onCapture,
  disabled,
  testId,
  label = 'Take photo',
}: CameraCaptureButtonProps) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Button
        size="small"
        variant="outlined"
        disabled={disabled || busy}
        onClick={() => input.current?.click()}
        startIcon={busy ? <CircularProgress size={14} /> : undefined}
        data-testid={testId}
      >
        {label}
      </Button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        data-testid={`${testId}.input`}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          setBusy(true);
          try {
            await onCapture(await compressImage(file));
          } finally {
            setBusy(false);
          }
        }}
      />
    </>
  );
}
