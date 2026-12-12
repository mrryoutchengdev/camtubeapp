#!/usr/bin/env node
/**
 * CamTubeApp Single-Source-of-Truth Version Bumper & Manifest Synchronizer
 *
 * - Reads the canonical semver from package.json
 * - Strips any accidental leading "v" / "V" prefix (resulting version NEVER starts with "v")
 * - Modes:
 *     - Default: bumps patch version (e.g., 1.0.2 -> 1.0.3), avoiding existing git tag collisions
 *     - --sync: keeps the current package.json version (v-stripped) and syncs all platform manifests
 *     - --set X.Y.Z: sets an explicit numeric version (v-stripped) and syncs all platform manifests
 *     - --dry-run: previews changes without writing files
 * - Syncs the clean X.Y.Z version across:
 *     - package.json
 *     - package-lock.json (if present)
 *     - public/manifest.json
 *     - public/manifest.webmanifest
 *     - src/config/aboutConfig.ts (fallback constant; runtime version reads __APP_VERSION__ from package.json)
 *     - android/app/build.gradle (fallbackPkgVersion / versionName + incremented versionCode on bump)
 *     - ios/App/App.xcodeproj/project.pbxproj (MARKETING_VERSION + incremented CURRENT_PROJECT_VERSION on bump)
 */

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;

function parseArgs(argv) {
  let dryRun = false;
  let syncOnly = false;
  let explicitVersion = '';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--sync') {
      syncOnly = true;
    } else if (arg === '--set' && argv[i + 1]) {
      explicitVersion = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--set=')) {
      explicitVersion = arg.slice('--set='.length);
    }
  }

  return { dryRun, syncOnly, explicitVersion: explicitVersion.trim() };
}

function stripVPrefix(raw) {
  return String(raw || '')
    .trim()
    .replace(/^v+/i, '');
}

function parseSemver(raw) {
  const cleaned = stripVPrefix(raw);
  const match = cleaned.match(SEMVER_RE);
  if (!match) return null;
  return {
    major: Number.parseInt(match[1], 10),
    minor: Number.parseInt(match[2], 10),
    patch: Number.parseInt(match[3], 10),
  };
}

function formatSemver({ major, minor, patch }) {
  return `${major}.${minor}.${patch}`;
}

function getExistingGitTags() {
  try {
    const output = execSync('git tag --list', {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const tags = new Set();
    for (const line of output.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      tags.add(trimmed);
      tags.add(stripVPrefix(trimmed));
    }
    return tags;
  } catch {
    return new Set();
  }
}

function computeNextVersion(currentRaw, explicitRaw, syncOnly) {
  if (explicitRaw) {
    const parsedExplicit = parseSemver(explicitRaw);
    if (!parsedExplicit) {
      throw new Error(
        `Invalid explicit version "${explicitRaw}". Expected numeric MAJOR.MINOR.PATCH (e.g., 1.0.3).`
      );
    }
    return formatSemver(parsedExplicit);
  }

  const parsedCurrent = parseSemver(currentRaw) ?? { major: 1, minor: 0, patch: 0 };
  if (syncOnly) {
    return formatSemver(parsedCurrent);
  }

  const existingTags = getExistingGitTags();

  const candidate = {
    major: parsedCurrent.major,
    minor: parsedCurrent.minor,
    patch: parsedCurrent.patch + 1,
  };

  while (
    existingTags.has(formatSemver(candidate)) ||
    existingTags.has(`v${formatSemver(candidate)}`)
  ) {
    candidate.patch += 1;
  }

  return formatSemver(candidate);
}

function writeFileIfChanged(relPath, nextContent, dryRun, changedFiles) {
  const absPath = path.join(ROOT_DIR, relPath);
  const prevContent = fs.readFileSync(absPath, 'utf8');
  if (prevContent === nextContent) return;
  changedFiles.push(relPath);
  if (!dryRun) {
    fs.writeFileSync(absPath, nextContent, 'utf8');
  }
}

function syncJsonVersion(relPath, nextVersion, dryRun, changedFiles) {
  const absPath = path.join(ROOT_DIR, relPath);
  if (!fs.existsSync(absPath)) return;
  const raw = fs.readFileSync(absPath, 'utf8');
  const parsed = JSON.parse(raw);
  parsed.version = nextVersion;
  if (relPath === 'package-lock.json' && parsed.packages && parsed.packages['']) {
    parsed.packages[''].version = nextVersion;
  }
  const trailingNewline = raw.endsWith('\n') ? '\n' : '';
  const nextContent = `${JSON.stringify(parsed, null, 2)}${trailingNewline}`;
  writeFileIfChanged(relPath, nextContent, dryRun, changedFiles);
}

function syncAboutConfig(relPath, nextVersion, dryRun, changedFiles) {
  const absPath = path.join(ROOT_DIR, relPath);
  if (!fs.existsSync(absPath)) return;
  const raw = fs.readFileSync(absPath, 'utf8');
  let nextContent = raw;
  if (/FALLBACK_APP_VERSION\s*=\s*['"][^'"]*['"]/.test(raw)) {
    nextContent = raw.replace(
      /(FALLBACK_APP_VERSION\s*=\s*['"])[^'"]*(['"])/,
      `$1${nextVersion}$2`
    );
  } else {
    nextContent = raw.replace(
      /(\bversion\s*:\s*['"])[^'"]*(['"])/,
      `$1${nextVersion}$2`
    );
  }
  writeFileIfChanged(relPath, nextContent, dryRun, changedFiles);
}

function syncAndroidGradle(relPath, nextVersion, shouldIncrementBuildCode, dryRun, changedFiles) {
  const absPath = path.join(ROOT_DIR, relPath);
  if (!fs.existsSync(absPath)) return;
  let content = fs.readFileSync(absPath, 'utf8');
  if (/def\s+fallbackPkgVersion\s*=\s*['"][^'"]*['"]/.test(content)) {
    content = content.replace(
      /(def\s+fallbackPkgVersion\s*=\s*['"])[^'"]*(['"])/,
      `$1${nextVersion}$2`
    );
  }
  if (/\bversionName\s+["'][^"']*["']/.test(content)) {
    content = content.replace(
      /(\bversionName\s+["'])[^"']*(['"])/,
      `$1${nextVersion}$2`
    );
  }
  if (shouldIncrementBuildCode) {
    content = content.replace(/(\bversionCode\s+)(\d+)/, (_m, prefix, codeStr) => {
      const nextCode = Math.max(1, Number.parseInt(codeStr, 10) + 1);
      return `${prefix}${nextCode}`;
    });
  }
  writeFileIfChanged(relPath, content, dryRun, changedFiles);
}

function syncIosPbxproj(relPath, nextVersion, shouldIncrementBuildCode, dryRun, changedFiles) {
  const absPath = path.join(ROOT_DIR, relPath);
  if (!fs.existsSync(absPath)) return;
  let content = fs.readFileSync(absPath, 'utf8');
  content = content.replace(
    /(\bMARKETING_VERSION\s*=\s*)[^;]+;/g,
    `$1${nextVersion};`
  );
  if (shouldIncrementBuildCode) {
    content = content.replace(/(\bCURRENT_PROJECT_VERSION\s*=\s*)(\d+);/g, (_m, prefix, numStr) => {
      const nextBuild = Math.max(1, Number.parseInt(numStr, 10) + 1);
      return `${prefix}${nextBuild};`;
    });
  }
  writeFileIfChanged(relPath, content, dryRun, changedFiles);
}

function main() {
  const { dryRun, syncOnly, explicitVersion } = parseArgs(process.argv.slice(2));
  const pkgPath = path.join(ROOT_DIR, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const currentVersion = stripVPrefix(pkg.version || '1.0.0');
  const nextVersion = computeNextVersion(currentVersion, explicitVersion, syncOnly);
  const shouldIncrementBuildCode = !syncOnly;

  if (!SEMVER_RE.test(nextVersion) || /^v/i.test(nextVersion)) {
    throw new Error(`Resolved invalid release version "${nextVersion}" (must be numeric X.Y.Z without "v").`);
  }

  const changedFiles = [];
  syncJsonVersion('package.json', nextVersion, dryRun, changedFiles);
  syncJsonVersion('package-lock.json', nextVersion, dryRun, changedFiles);
  syncJsonVersion('public/manifest.json', nextVersion, dryRun, changedFiles);
  syncJsonVersion('public/manifest.webmanifest', nextVersion, dryRun, changedFiles);
  syncAboutConfig('src/config/aboutConfig.ts', nextVersion, dryRun, changedFiles);
  syncAndroidGradle('android/app/build.gradle', nextVersion, shouldIncrementBuildCode, dryRun, changedFiles);
  syncIosPbxproj('ios/App/App.xcodeproj/project.pbxproj', nextVersion, shouldIncrementBuildCode, dryRun, changedFiles);

  if (!dryRun && process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(
      process.env.GITHUB_OUTPUT,
      `version=${nextVersion}\nprevious_version=${currentVersion}\n`,
      'utf8'
    );
  }

  console.log(`VERSION=${nextVersion}`);
  console.log(`PREVIOUS_VERSION=${currentVersion}`);
  console.log(`SYNC_ONLY=${syncOnly}`);
  console.log(`DRY_RUN=${dryRun}`);
  console.log(`SYNCED_FILES=${changedFiles.join(',')}`);
}

main();
