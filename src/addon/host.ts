/**
 * The connected Mezzanine host, held here so web-path files (lib/image.ts,
 * lib/storage.ts, the provider wrappers, the gallery/viewer actions) can reach
 * it without importing the SDK: this module's only SDK import is type-only,
 * which the bundler erases, so the web build never emits the SDK code.
 * setHost is called once by the addon startup (src/addon/startup.ts).
 */
import type { Mezzanine } from './sdk/mezzanine';

let host: Mezzanine | null = null;

export function setHost(mz: Mezzanine | null): void {
  host = mz;
}

/** The connected host, or null on the web build / before the addon startup. */
export function getMz(): Mezzanine | null {
  return host;
}
