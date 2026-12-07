// P3-02 photo compression for camera document capture (owner: Dipanshu). A phone photo is 3–8 MB; scaled so its longer side is at
// most 2000 px and saved as JPEG at 0.8 it is a few hundred KB and still readable for a PAN card or a bank statement page.

export const MAX_EDGE = 2000;
export const JPEG_QUALITY = 0.8;

/** The size to draw at: the longer side at most maxEdge, never enlarged, whole pixels. */
export function targetSize(
  width: number,
  height: number,
  maxEdge = MAX_EDGE,
): { width: number; height: number } {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** photo-20261130-153045.jpg: a name with no personal data in it. */
export function photoName(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `photo-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}.jpg`;
}

/**
 * Shrinks an image file to a JPEG. Keeps the original when it is not an image, when the browser cannot decode it, or when the result
 * would not be smaller. The photo's EXIF data (location included) is not copied: the canvas holds pixels only.
 */
export async function compressImage(file: File, maxEdge = MAX_EDGE, quality = JPEG_QUALITY): Promise<File> {
  if (!file.type.startsWith('image/') || typeof createImageBitmap === 'undefined') return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return file;
  }
  const { width, height } = targetSize(bitmap.width, bitmap.height, maxEdge);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  if (!g) return file;
  g.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  if (!blob || blob.size >= file.size) return file;
  return new File([blob], photoName(), { type: 'image/jpeg', lastModified: Date.now() });
}
