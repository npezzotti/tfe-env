#!/usr/bin/env node
/**
 * Builds a standalone `tfe-env` binary using Node's Single Executable
 * Application (SEA) support.
 *
 * Usage: node scripts/build-sea.mjs [target]
 *   target: e.g. "darwin-arm64" (defaults to the current platform/arch)
 *
 * Output: dist/sea/tfe-env-<target>
 */
import * as esbuild from 'esbuild';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inject } from 'postject';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = join(ROOT, 'dist', 'sea');
const SENTINEL_FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';

const PLATFORMS = { darwin: 'darwin', linux: 'linux' };
const ARCHES = { arm64: 'arm64', x64: 'amd64' };

function resolveTarget() {
  const arg = process.argv[2];
  if (arg) return arg;
  const platform = PLATFORMS[process.platform];
  const arch = ARCHES[process.arch];
  if (!platform || !arch) {
    throw new Error(`Unsupported platform/arch: ${process.platform}/${process.arch}`);
  }
  return `${platform}-${arch}`;
}

const target = resolveTarget();
const isDarwin = target.startsWith('darwin');
mkdirSync(OUT_DIR, { recursive: true });

// SEA embeds a single CommonJS script, so bundle everything into one CJS file.
// `cpu-features` and *.node are optional native deps of ssh2 (via docker-modem);
// they are require()d inside try/catch and never used by tfe-env.
const bundlePath = join(OUT_DIR, 'tfe-env.cjs');
await esbuild.build({
  entryPoints: [join(ROOT, 'src', 'cli.ts')],
  outfile: bundlePath,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['cpu-features', '*.node', 'readline/promises'],
});

const seaConfigPath = join(OUT_DIR, 'sea-config.json');
const blobPath = join(OUT_DIR, `tfe-env-${target}.blob`);
writeFileSync(
  seaConfigPath,
  JSON.stringify({
    main: bundlePath,
    output: blobPath,
    disableExperimentalSEAWarning: true,
    useCodeCache: false,
    useSnapshotCodeCache: false,
  })
);

console.log('Generating SEA blob...');
execFileSync(process.execPath, ['--experimental-sea-config', seaConfigPath], {
  stdio: 'inherit',
});

const outBin = join(OUT_DIR, `tfe-env-${target}`);
copyFileSync(process.execPath, outBin);

if (isDarwin) {
  // The copied binary's signature is invalidated by blob injection; remove it
  // and re-sign ad hoc (required for arm64 binaries to run at all).
  execFileSync('codesign', ['--remove-signature', outBin]);
}

console.log('Injecting SEA blob...');
await inject(outBin, 'NODE_SEA_BLOB', readFileSync(blobPath), {
  sentinelFuse: SENTINEL_FUSE,
  machoSegmentName: isDarwin ? 'NODE_SEA' : undefined,
});

if (isDarwin) {
  execFileSync('codesign', ['--sign', '-', outBin]);
}

chmodSync(outBin, 0o755);
console.log(`Built ${outBin}`);
