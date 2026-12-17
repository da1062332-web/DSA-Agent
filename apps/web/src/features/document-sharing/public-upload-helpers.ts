// Pure helpers for the public Document Upload Portal (drag-and-drop file validation, preview type detection, and next-item selection).

export const MAX_PUBLIC_UPLOAD_BYTES = 15 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set(['pdf', 'png', 'jpg', 'jpeg']);
const ALLOWED_MIME_TYPES = new Set(['application/pdf', 'image/png', 'image/jpeg']);

export function fileExtension(name: string): string {
  const parts = name.toLowerCase().split('.');
  return parts.length > 1 ? (parts.pop() ?? '') : '';
}

export function isImageFile(file: { name: string; type?: string }): boolean {
  const type = (file.type ?? '').toLowerCase();
  if (type.startsWith('image/')) return true;
  const ext = fileExtension(file.name);
  return ext === 'png' || ext === 'jpg' || ext === 'jpeg';
}

export function isPdfFile(file: { name: string; type?: string }): boolean {
  const type = (file.type ?? '').toLowerCase();
  return type === 'application/pdf' || fileExtension(file.name) === 'pdf';
}

/** Validates file type and size before staging a preview or uploading. Returns null when valid. */
export function validatePublicUploadFile(file: { name: string; type?: string; size: number }): string | null {
  if (file.size <= 0) {
    return 'The selected file is empty.';
  }
  if (file.size > MAX_PUBLIC_UPLOAD_BYTES) {
    return 'File size exceeds the 15MB limit.';
  }
  const ext = fileExtension(file.name);
  const mime = (file.type ?? '').toLowerCase();
  const extAllowed = ext !== '' && ALLOWED_EXTENSIONS.has(ext);
  const mimeAllowed = mime !== '' && ALLOWED_MIME_TYPES.has(mime);
  if (!extAllowed && !mimeAllowed) {
    return 'Only PDF, PNG, and JPG files are supported.';
  }
  return null;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** Picks the next un-uploaded checklist item after a file is uploaded. */
export function nextPendingChecklistItemId(
  items: readonly { checklistItemId: string; alreadyUploaded?: boolean }[],
  justUploadedId: string,
  sessionUploadedIds: ReadonlySet<string>,
): string {
  const isDone = (id: string, already?: boolean) =>
    id === justUploadedId || Boolean(already) || sessionUploadedIds.has(id);
  const next = items.find((item) => !isDone(item.checklistItemId, item.alreadyUploaded));
  return next?.checklistItemId ?? justUploadedId;
}
