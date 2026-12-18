/**
 * Blob ↔ data URL helpers for the addon build. Images cross the Mezzanine
 * bridge as base64 data URLs; Alembic works with Blobs. No SDK import, so web
 * files can use these too (they are inert there).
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
