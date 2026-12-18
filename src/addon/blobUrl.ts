/**
 * Blob ↔ data URL helpers for the addon build. Images cross the Mezzanine
 * bridge as base64 data URLs; Alembic works with Blobs. No SDK import, so web
 * files can use these too (they are inert there). The canvas export is inlined
 * rather than imported from lib/image (which imports this module).
 */

/** Blob → base64 data URL. Works without FileReader (the sandbox has no DOM guarantees). */
export async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return `data:${blob.type || 'application/octet-stream'};base64,${btoa(binary)}`;
}

/** Base64 data URL → Blob. Throws on malformed input. */
export function dataUrlToBlob(dataUrl: string): Blob {
  const m = /^data:([^;,]+)?;base64,(.*)$/s.exec(dataUrl);
  if (!m) throw new Error('Not a valid base64 data URL.');
  const binary = atob(m[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: (m[1] || 'application/octet-stream').toLowerCase() });
}

/** Over this size an image is re-encoded to WebP before it is sent to the host (which accepts 10 MB decoded). */
const HOST_IMAGE_LIMIT = 9 * 1024 * 1024;

/**
 * Blob → data URL safe to send to the host: images over 9 MB are re-encoded to
 * WebP (quality 0.92) on a canvas first. Falls back to the original blob when
 * the re-encode fails or does not shrink the image.
 */
export async function hostImageDataUrl(blob: Blob): Promise<string> {
  if (blob.size <= HOST_IMAGE_LIMIT) return blobToDataUrl(blob);
  try {
    const bmp = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    canvas.getContext('2d')!.drawImage(bmp, 0, 0);
    bmp.close();
    const webp = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Canvas export failed'))), 'image/webp', 0.92)
    );
    if (webp.size < blob.size) return blobToDataUrl(webp);
  } catch (err) {
    console.warn('Could not re-encode the image to WebP; sending the original', err);
  }
  return blobToDataUrl(blob);
}
