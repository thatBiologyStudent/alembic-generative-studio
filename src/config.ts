/**
 * True in the Mezzanine addon build (npm run build:addon / dev:addon, mode "addon").
 * Everything addon-specific sits behind this flag; the web build never sees it.
 */
export const IS_ADDON: boolean = import.meta.env.VITE_MEZZANINE_ADDON === '1';
