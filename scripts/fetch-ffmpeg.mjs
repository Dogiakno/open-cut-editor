#!/usr/bin/env node
/**
 * Downloads STATIC FFmpeg / FFprobe builds into src-tauri/binaries/ with the
 * file names Tauri's sidecar system expects (`ffmpeg-<target-triple>[.exe]`).
 *
 * Static builds matter: a Homebrew ffmpeg links to /opt/homebrew/... dylibs and
 * the packaged app would crash on any other computer.
 *
 *   node scripts/fetch-ffmpeg.mjs            # for this machine
 *   FFMPEG_TARGET=x86_64-apple-darwin node scripts/fetch-ffmpeg.mjs
 *   FFMPEG_TARGET=universal-apple-darwin node scripts/fetch-ffmpeg.mjs   # Intel + Apple Silicon in one (lipo)
 *   node scripts/fetch-ffmpeg.mjs --force    # re-download even if present
 *
 * Source: https://github.com/eugeneware/ffmpeg-static (GPL-3.0 FFmpeg builds).
 */
import { createWriteStream, existsSync, mkdirSync, chmodSync, statSync, renameSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RELEASE = 'b6.1.1';
const BASE = `https://github.com/eugeneware/ffmpeg-static/releases/download/${RELEASE}`;

/** Rust target triple → asset suffix in the release. */
const ASSETS = {
  'aarch64-apple-darwin': 'darwin-arm64',
  'x86_64-apple-darwin': 'darwin-x64',
  'x86_64-pc-windows-msvc': 'win32-x64',
  'x86_64-unknown-linux-gnu': 'linux-x64',
  'aarch64-unknown-linux-gnu': 'linux-arm64',
};

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'src-tauri', 'binaries');
const force = process.argv.includes('--force');

function hostTriple() {
  try {
    const out = execFileSync('rustc', ['-vV'], { encoding: 'utf8' });
    const m = /host:\s*(\S+)/.exec(out);
    if (m) return m[1];
  } catch {
    /* rustc not on PATH — guess from Node */
  }
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
  if (process.platform === 'darwin') return `${arch}-apple-darwin`;
  if (process.platform === 'win32') return `${arch}-pc-windows-msvc`;
  return `${arch}-unknown-linux-gnu`;
}

/** Is an existing macOS binary linked against Homebrew dylibs (not portable)? */
function isDynamicHomebrew(file) {
  if (process.platform !== 'darwin') return false;
  try {
    return /\/opt\/homebrew|\/usr\/local\/Cellar|\/usr\/local\/opt/.test(execFileSync('otool', ['-L', file], { encoding: 'utf8' }));
  } catch {
    return false;
  }
}

async function download(url, dest) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`${res.status} ${res.statusText} — ${url}`);
  const tmp = `${dest}.part`;
  await pipeline(Readable.fromWeb(res.body), createGunzip(), createWriteStream(tmp));
  renameSync(tmp, dest);
}

const triple = process.env.FFMPEG_TARGET || hostTriple();

// Universal macOS build: fetch both architectures, then merge with lipo into
// `<tool>-universal-apple-darwin`, the name Tauri expects for that target.
if (triple === 'universal-apple-darwin') {
  mkdirSync(outDir, { recursive: true });
  for (const arch of ['aarch64-apple-darwin', 'x86_64-apple-darwin']) {
    execFileSync(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
      stdio: 'inherit',
      env: { ...process.env, FFMPEG_TARGET: arch },
    });
  }
  for (const tool of ['ffmpeg', 'ffprobe']) {
    const dest = join(outDir, `${tool}-universal-apple-darwin`);
    execFileSync('lipo', [
      '-create',
      join(outDir, `${tool}-aarch64-apple-darwin`),
      join(outDir, `${tool}-x86_64-apple-darwin`),
      '-output',
      dest,
    ]);
    chmodSync(dest, 0o755);
    console.log(`✓ ${tool}: universal → ${dest}`);
  }
  process.exit(0);
}

const asset = ASSETS[triple];
if (!asset) {
  console.error(`✗ No static FFmpeg build mapped for "${triple}". Supported: ${Object.keys(ASSETS).join(', ')}`);
  process.exit(1);
}
const ext = triple.includes('windows') ? '.exe' : '';
mkdirSync(outDir, { recursive: true });

for (const tool of ['ffmpeg', 'ffprobe']) {
  const dest = join(outDir, `${tool}-${triple}${ext}`);
  if (existsSync(dest) && !force) {
    if (isDynamicHomebrew(dest)) {
      console.log(`↻ ${tool}: existing binary links to Homebrew libraries — replacing with a static build`);
    } else {
      console.log(`✓ ${tool}: already present (${(statSync(dest).size / 1e6).toFixed(1)} MB)`);
      continue;
    }
  }
  const url = `${BASE}/${tool}-${asset}.gz`;
  console.log(`↓ ${tool} (${asset}) …`);
  try {
    await download(url, dest);
  } catch (e) {
    rmSync(`${dest}.part`, { force: true });
    console.error(`✗ ${tool}: ${e.message}`);
    process.exit(1);
  }
  if (!ext) chmodSync(dest, 0o755);
  console.log(`✓ ${tool}: ${(statSync(dest).size / 1e6).toFixed(1)} MB → ${dest}`);
}
