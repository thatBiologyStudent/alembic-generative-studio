#!/usr/bin/env node
// Validates addon/manifest.json with the same rules as Mezzanine's Rust
// validator (src-tauri/src/addons/manifest.rs) plus the package limits from
// install.rs, and checks the built dist-addon/ folder. Ported from the
// Mezzanine addon template's scripts/check.mjs, adapted to this repo's layout
// (manifest in addon/, build output in dist-addon/).
//
// Usage: node scripts/addon/check.mjs
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const MANIFEST_PATH = path.join(root, 'addon', 'manifest.json');
const DIST_DIR = path.join(root, 'dist-addon');

export const KNOWN_PERMISSIONS = [
  'llm.chat',
  'images.generate',
  'cards.read',
  'cards.write',
  'personas.read',
  'chat.read',
];

// install.rs: pub const MAX_UNPACKED_BYTES = 50 MB; MAX_ENTRIES = 2000.
export const MAX_UNPACKED_BYTES = 50 * 1024 * 1024;
export const MAX_ENTRIES = 2000;

const ID_RE = /^[a-z0-9]+(\.[a-z0-9-]+)+$/;
const SEMVER_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

/** manifest.rs validate_id. */
function checkId(id, errors) {
  if (typeof id !== 'string' || id.length === 0 || id.length > 100 || !ID_RE.test(id)) {
    errors.push(`id "${id}" must be a lowercase reverse-domain like com.example.addon (max 100 characters)`);
  }
}

/** manifest.rs parse_semver (format only; no comparison against the app version). */
function checkVersion(version, what, errors) {
  if (typeof version !== 'string' || !SEMVER_RE.test(version)) {
    errors.push(`${what} "${version}" must look like 1.2.3 (an optional -pre suffix is allowed)`);
  }
}

/** manifest.rs validate_network_host. */
function checkHost(host, errors) {
  if (typeof host !== 'string' || host.length === 0) {
    errors.push('network: empty host');
    return;
  }
  if (host === '*') {
    errors.push('network: "*" is not allowed; declare specific hosts.');
    return;
  }
  const bare = host.startsWith('*.') ? host.slice(2) : host;
  if (bare.length === 0 || bare.includes('*')) {
    errors.push(`network: "${host}" is not a valid hostname.`);
    return;
  }
  // Only hostname characters: rejects schemes (://), paths (/) and ports (:).
  if (!/^[A-Za-z0-9.-]+$/.test(bare)) {
    errors.push(`network: "${host}" must be a bare hostname (no scheme, path or port)`);
    return;
  }
  // IP addresses (IPv4 shape) except localhost.
  if (bare !== 'localhost' && /^[0-9.]+$/.test(bare)) {
    errors.push(`network: "${host}" is an IP address; only localhost is allowed`);
    return;
  }
  // Reserved Mezzanine addresses: anything under .localhost except plain localhost.
  if (host !== 'localhost' && host.endsWith('.localhost')) {
    errors.push(`network: "${host}" is a reserved Mezzanine address`);
  }
}

/** manifest.rs validate_relative_path. */
function checkRelativePath(value, what, errors) {
  if (typeof value !== 'string' || value.length === 0) {
    errors.push(`${what} must be a relative path inside the addon`);
    return;
  }
  if (value.includes('\0') || value.includes('\\') || value.startsWith('/')) {
    errors.push(`${what} "${value}" must be a relative path inside the addon`);
    return;
  }
  if (/^[A-Za-z]:/.test(value)) {
    errors.push(`${what} "${value}" must be a relative path inside the addon`);
    return;
  }
  if (value.split('/').some((seg) => seg === '..' || seg === '')) {
    errors.push(`${what} "${value}" must be a relative path inside the addon`);
  }
}

/** The manifest rules, mirroring Manifest::validate. Returns a list of errors. */
export function validateManifest(manifest) {
  const errors = [];
  if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) {
    return ['manifest.json must contain a JSON object'];
  }
  checkId(manifest.id, errors);
  checkVersion(manifest.version, 'version', errors);
  if (manifest.apiVersion !== 1) {
    errors.push('apiVersion must be 1 (this addon needs a newer Mezzanine)');
  }
  if (manifest.minMezzanine !== undefined) {
    checkVersion(manifest.minMezzanine, 'minMezzanine', errors);
    // The host also compares minMezzanine against the running app version;
    // that cannot be checked here.
  }
  if (typeof manifest.name !== 'string' || manifest.name.length === 0) {
    errors.push('name is required');
  }
  if (typeof manifest.author !== 'string' || manifest.author.length === 0) {
    errors.push('author is required');
  }
  for (const permission of manifest.permissions ?? []) {
    if (!KNOWN_PERMISSIONS.includes(permission)) {
      errors.push(
        `Unknown permission "${permission}". Valid permissions: ${KNOWN_PERMISSIONS.join(', ')}.`
      );
    }
  }
  for (const host of manifest.network ?? []) {
    checkHost(host, errors);
  }
  checkRelativePath(manifest.entry ?? 'index.html', 'entry', errors);
  if (manifest.icon !== undefined) {
    checkRelativePath(manifest.icon, 'icon', errors);
  }
  return errors;
}

function walk(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, base));
    else out.push({ full, name: path.relative(base, full).split(path.sep).join('/') });
  }
  return out;
}

/** The dist-addon/ checks, mirroring install.rs unpack limits. Returns a list of errors. */
export function validateDist(manifest, distDir) {
  const errors = [];
  if (!fs.existsSync(distDir)) {
    return ['no dist-addon/ folder — Run `npm run build:addon` first'];
  }
  const distManifestPath = path.join(distDir, 'manifest.json');
  // The vite plugin emits addon/manifest.json into the build output. If it is
  // missing or older than the source manifest, the build is stale.
  if (
    !fs.existsSync(distManifestPath) ||
    fs.statSync(MANIFEST_PATH).mtimeMs > fs.statSync(distManifestPath).mtimeMs
  ) {
    errors.push('dist-addon/ is missing or older than addon/manifest.json — Run `npm run build:addon` first');
  } else if (
    fs.readFileSync(MANIFEST_PATH, 'utf8').trim() !== fs.readFileSync(distManifestPath, 'utf8').trim()
  ) {
    errors.push(
      'dist-addon/manifest.json differs from addon/manifest.json — Run `npm run build:addon` after editing the manifest.'
    );
  }
  const files = walk(distDir);
  if (files.length > MAX_ENTRIES) {
    errors.push(`The addon has too many files (max ${MAX_ENTRIES}).`);
  }
  let total = 0;
  for (const file of files) {
    // No absolute paths, drive letters, backslashes or .. segments.
    if (
      file.name.startsWith('/') ||
      /^[A-Za-z]:/.test(file.name) ||
      file.name.includes('\\') ||
      file.name.split('/').some((seg) => seg === '..' || seg === '')
    ) {
      errors.push(`"${file.name}" is not a safe relative path inside the addon`);
    }
    total += fs.statSync(file.full).size;
  }
  if (total > MAX_UNPACKED_BYTES) {
    errors.push(`The addon is too large unpacked (max ${MAX_UNPACKED_BYTES / 1024 / 1024} MB).`);
  }
  const entry = manifest.entry ?? 'index.html';
  if (!files.some((f) => f.name === entry)) {
    errors.push(`entry "${entry}" does not exist in dist-addon/`);
  }
  if (manifest.icon && !files.some((f) => f.name === manifest.icon)) {
    errors.push(`icon "${manifest.icon}" does not exist in dist-addon/`);
  }
  return errors;
}

export function runChecks(opts = {}) {
  if (!fs.existsSync(MANIFEST_PATH)) {
    console.error('no addon/manifest.json');
    process.exit(1);
  }
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  } catch (err) {
    console.error(`addon/manifest.json is not valid JSON: ${err.message}`);
    process.exit(1);
  }
  const errors = [...validateManifest(manifest), ...validateDist(manifest, DIST_DIR)];
  if (errors.length > 0) {
    for (const error of errors) console.error(`manifest: ${error}`);
    process.exit(1);
  }
  if (!opts.quiet) {
    console.log(`manifest OK: ${manifest.id} ${manifest.version}`);
  }
  return manifest;
}

// Run as a script (not when imported by pack.mjs).
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  runChecks();
}
