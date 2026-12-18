import { IS_ADDON } from '../config';
import { addonLocalGet, addonLocalSet } from '../addon/storageBridge';

/**
 * localStorage helpers that never throw (private mode, disabled storage).
 * In the addon build the frame is sandboxed and localStorage throws, so reads
 * and writes go through the addon storage bridge instead (preloaded map +
 * write-through to mz.storage; see src/addon/storageBridge.ts).
 */
export function safeGet(k: string) {
  if (IS_ADDON) {
    try {
      return addonLocalGet(k);
    } catch {
      return null;
    }
  }
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
export function safeSet(k: string, v: string) {
  if (IS_ADDON) {
    try {
      addonLocalSet(k, v);
    } catch {
      /* ignore */
    }
    return;
  }
  try {
    localStorage.setItem(k, v);
  } catch {
    /* ignore */
  }
}
