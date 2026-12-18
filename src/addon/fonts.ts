/**
 * Addon build only: bundle the UI fonts locally.
 *
 * The addon frame's CSP blocks Google Fonts, so the web build's <link> tags
 * (stripped from the addon's index.html) leave index.css naming families that
 * never resolve. This file injects latin-subset @font-face rules for the same
 * family names index.css uses ("Fraunces", "Plus Jakarta Sans", "JetBrains
 * Mono"), sourced from the @fontsource-variable packages — no CSS token
 * overrides needed. Imported dynamically from main.tsx behind IS_ADDON, so
 * the web build never emits these files.
 */
import frauncesNormal from '@fontsource-variable/fraunces/files/fraunces-latin-wght-normal.woff2?url';
import frauncesItalic from '@fontsource-variable/fraunces/files/fraunces-latin-wght-italic.woff2?url';
import jakartaNormal from '@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2?url';
import jakartaItalic from '@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-italic.woff2?url';
import jetbrainsNormal from '@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2?url';

function face(family: string, url: string, style: 'normal' | 'italic'): string {
  return `@font-face {
  font-family: '${family}';
  font-style: ${style};
  font-display: swap;
  font-weight: 100 900;
  src: url(${url}) format('woff2-variations');
}`;
}

/** Inject the @font-face rules. Call once, before the first render. */
export function installAddonFonts(): void {
  const style = document.createElement('style');
  style.textContent = [
    face('Fraunces', frauncesNormal, 'normal'),
    face('Fraunces', frauncesItalic, 'italic'),
    face('Plus Jakarta Sans', jakartaNormal, 'normal'),
    face('Plus Jakarta Sans', jakartaItalic, 'italic'),
    face('JetBrains Mono', jetbrainsNormal, 'normal'),
  ].join('\n');
  document.head.appendChild(style);
}
