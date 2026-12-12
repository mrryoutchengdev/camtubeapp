import React, { useEffect, useState } from 'react';
import { Check, Download, Globe, Laptop, Monitor, Smartphone, TabletSmartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import { resolveApiUrl } from '../lib/api.ts';
import type { Language } from '../types.ts';

const REPO_SLUG_REGEX = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/;
const DEFAULT_RELEASE_REPO = 'mrryoutchengdev/camtubeapp';

function getBuildSourceVersion(): string {
  const raw = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__.trim() : '';
  return raw ? raw.replace(/^v+/i, '') : '1.0.1';
}

function normalizeVersion(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.trim().replace(/^v+/i, '');
  return cleaned || fallback;
}

function resolveReleaseRepo(): string {
  const envRepo =
    typeof import.meta.env.VITE_GITHUB_REPO === 'string'
      ? import.meta.env.VITE_GITHUB_REPO.trim().replace(/\/+$/, '').replace(/\.git$/i, '')
      : '';
  if (REPO_SLUG_REGEX.test(envRepo)) return envRepo;
  return DEFAULT_RELEASE_REPO;
}

interface ReleaseAssetUrls {
  androidApk: string;
  iosIpa: string;
  windowsExe: string;
  macDmg: string;
}

interface PlatformVersions {
  pwa: string;
  android: string;
  ios: string;
  windows: string;
  mac: string;
}

let cachedReleaseAssets: ReleaseAssetUrls | null = null;
let releaseFetchPromise: Promise<ReleaseAssetUrls> | null = null;
let cachedSourceVersions: PlatformVersions | null = null;
let versionFetchPromise: Promise<PlatformVersions> | null = null;

function buildDefaultVersions(): PlatformVersions {
  const base = getBuildSourceVersion();
  return {
    pwa: base,
    android: base,
    ios: base,
    windows: base,
    mac: base,
  };
}

function buildDefaultReleaseAssets(repoSlug: string): ReleaseAssetUrls {
  const [owner, repo] = repoSlug.split('/');
  const base = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/latest`;
  return {
    androidApk: base,
    iosIpa: base,
    windowsExe: base,
    macDmg: base,
  };
}

async function resolveSourceCodeVersions(): Promise<PlatformVersions> {
  if (cachedSourceVersions) return cachedSourceVersions;
  const defaults = buildDefaultVersions();

  if (versionFetchPromise) return versionFetchPromise;

  versionFetchPromise = fetch(resolveApiUrl('/api/app-version'), {
    cache: 'no-store',
    signal: AbortSignal.timeout(4000),
  })
    .then(async (res) => {
      if (!res.ok) return defaults;
      const data = (await res.json()) as {
        version?: unknown;
        platforms?: {
          pwa?: unknown;
          android?: unknown;
          ios?: unknown;
          windows?: unknown;
          mac?: unknown;
        };
      };
      const base = normalizeVersion(data.version, defaults.pwa);
      const resolved: PlatformVersions = {
        pwa: normalizeVersion(data.platforms?.pwa, base),
        android: normalizeVersion(data.platforms?.android, base),
        ios: normalizeVersion(data.platforms?.ios, base),
        windows: normalizeVersion(data.platforms?.windows, base),
        mac: normalizeVersion(data.platforms?.mac, base),
      };
      cachedSourceVersions = resolved;
      return resolved;
    })
    .catch(() => defaults);

  return versionFetchPromise;
}

async function resolveLatestReleaseAssets(): Promise<ReleaseAssetUrls> {
  if (cachedReleaseAssets) return cachedReleaseAssets;
  const repoSlug = resolveReleaseRepo();
  const defaults = buildDefaultReleaseAssets(repoSlug);

  if (releaseFetchPromise) return releaseFetchPromise;

  const [owner, repo] = repoSlug.split('/');
  const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/latest`;

  releaseFetchPromise = fetch(apiUrl, {
    headers: { Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(4500),
  })
    .then(async (res) => {
      if (!res.ok) return defaults;
      const data = (await res.json()) as {
        assets?: Array<{ name?: string; browser_download_url?: string }>;
      };
      const assets = Array.isArray(data.assets) ? data.assets : [];
      const pick = (matcher: (name: string) => boolean): string | null => {
        const hit = assets.find(
          (a) =>
            typeof a.name === 'string' &&
            typeof a.browser_download_url === 'string' &&
            matcher(a.name.toLowerCase())
        );
        return hit?.browser_download_url ?? null;
      };

      const resolved: ReleaseAssetUrls = {
        androidApk:
          pick((n) => n.endsWith('.apk') && !n.includes('debug')) ||
          pick((n) => n.endsWith('.apk')) ||
          defaults.androidApk,
        iosIpa:
          pick((n) => n.endsWith('.ipa') && !n.includes('unsigned')) ||
          pick((n) => n.endsWith('.ipa')) ||
          defaults.iosIpa,
        windowsExe:
          pick((n) => n.endsWith('.exe')) ||
          pick((n) => n.endsWith('.msi')) ||
          defaults.windowsExe,
        macDmg:
          pick((n) => n.endsWith('.dmg') && n.includes('universal')) ||
          pick((n) => n.endsWith('.dmg') && n.includes('arm64')) ||
          pick((n) => n.endsWith('.dmg')) ||
          pick((n) => n.endsWith('.pkg')) ||
          defaults.macDmg,
      };
      cachedReleaseAssets = resolved;
      return resolved;
    })
    .catch(() => defaults);

  return releaseFetchPromise;
}

interface AppDownloadSuiteProps {
  lang: Language;
}

/**
 * Redesigned multi-platform app download suite ordered with PWA at the very top,
 * followed by Android OS APK, iOS IPA, Windows, and Mac, each displaying the live version
 * automatically read from the application source code.
 */
export const AppDownloadSuite: React.FC<AppDownloadSuiteProps> = ({ lang }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showPwaGuide, setShowPwaGuide] = useState(false);
  const [versions, setVersions] = useState<PlatformVersions>(() => buildDefaultVersions());
  const [assets, setAssets] = useState<ReleaseAssetUrls>(() =>
    buildDefaultReleaseAssets(resolveReleaseRepo())
  );

  useEffect(() => {
    let active = true;
    void resolveSourceCodeVersions().then((resolved) => {
      if (active) setVersions(resolved);
    });
    void resolveLatestReleaseAssets().then((resolved) => {
      if (active) setAssets(resolved);
    });
    return () => {
      active = false;
    };
  }, []);

  const handlePwaClick = () => {
    if (isInstalled) return;
    if (isInstallable) {
      void install();
    } else {
      setShowPwaGuide(true);
    }
  };

  const nativePlatforms = [
    {
      id: 'android',
      href: assets.androidApk,
      label: 'Android OS APK',
      subtitle: lang === 'km' ? 'ទូរស័ព្ទ និងថេប្លេត (.apk)' : 'Phone & Tablet (.apk)',
      version: versions.android,
      icon: Smartphone,
    },
    {
      id: 'ios',
      href: assets.iosIpa,
      label: 'iOS IPA',
      subtitle: lang === 'km' ? 'iPhone និង iPad (.ipa)' : 'iPhone & iPad (.ipa)',
      version: versions.ios,
      icon: TabletSmartphone,
    },
    {
      id: 'windows',
      href: assets.windowsExe,
      label: 'Windows',
      subtitle: lang === 'km' ? 'កុំព្យូទ័រ Windows (.exe)' : 'Desktop Installer (.exe)',
      version: versions.windows,
      icon: Monitor,
    },
    {
      id: 'mac',
      href: assets.macDmg,
      label: 'Mac',
      subtitle: lang === 'km' ? 'កុំព្យូទ័រ macOS (.dmg)' : 'macOS Installer (.dmg)',
      version: versions.mac,
      icon: Laptop,
    },
  ] as const;

  return (
    <>
      <div className="space-y-3 pt-1">
        {/* 1. Primary Featured Action at Very Top: PWA (Progressive Web App) */}
        <button
          type="button"
          onClick={handlePwaClick}
          disabled={isInstalled}
          className={`group w-full flex items-center justify-between gap-3 min-h-[60px] px-4 py-3 rounded-xl transition-colors text-left ${
            isInstalled
              ? 'border border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 cursor-default'
              : 'bg-[#FF0000] hover:bg-[#CC0000] text-white shadow-sm cursor-pointer'
          }`}
        >
          <span className="flex items-center gap-3 min-w-0">
            <span
              className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                isInstalled
                  ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-300'
                  : 'bg-white/15 text-white'
              }`}
            >
              <Globe className="w-4 h-4" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold leading-tight truncate">
                {lang === 'km' ? 'កម្មវិធីវេប (PWA)' : 'Web App (PWA)'}
              </span>
              <span
                className={`block text-[11px] leading-tight mt-0.5 truncate ${
                  isInstalled ? 'text-emerald-700/80 dark:text-emerald-300/80' : 'text-white/85'
                }`}
              >
                {isInstalled
                  ? lang === 'km'
                    ? 'បានដំឡើងរួចហើយ'
                    : 'Installed on this device'
                  : lang === 'km'
                    ? 'ដំឡើងភ្លាមៗ • iOS, Android & កុំព្យូទ័រ'
                    : 'Instant install • iOS, Android & Browser'}
              </span>
            </span>
          </span>

          <span className="flex items-center gap-2.5 shrink-0">
            <span
              className={`px-2 py-0.5 rounded-md text-[11px] font-mono tabular-nums font-semibold ${
                isInstalled
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-black/20 text-white'
              }`}
            >
              {versions.pwa}
            </span>
            {isInstalled ? (
              <Check className="w-4 h-4 shrink-0" />
            ) : (
              <Download className="w-4 h-4 shrink-0 opacity-95 group-hover:translate-y-0.5 transition-transform" />
            )}
          </span>
        </button>

        {/* 2. Native Installers in Strict Order: Android OS APK, iOS IPA, Windows, Mac */}
        <div className="divide-y divide-[#E5E5E5] dark:divide-[#2D2D2D] rounded-xl border border-[#DCDCDC] dark:border-[#303030] bg-white dark:bg-[#222222] overflow-hidden">
          {nativePlatforms.map((platform) => {
            const Icon = platform.icon;
            return (
              <a
                key={platform.id}
                href={platform.href}
                target="_blank"
                rel="noopener noreferrer"
                className="group flex items-center justify-between gap-3 min-h-[56px] px-4 py-2.5 hover:bg-[#F5F5F5] dark:hover:bg-[#2B2B2B] text-[#0F0F0F] dark:text-[#F1F1F1] transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-3 min-w-0">
                  <span className="w-9 h-9 rounded-lg bg-[#F2F2F2] dark:bg-[#303030] text-[#0F0F0F] dark:text-[#F1F1F1] flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4" />
                  </span>
                  <span className="min-w-0 text-left">
                    <span className="block text-sm font-semibold leading-tight truncate">
                      {platform.label}
                    </span>
                    <span className="block text-[11px] text-[#606060] dark:text-[#AAAAAA] leading-tight mt-0.5 truncate">
                      {platform.subtitle}
                    </span>
                  </span>
                </span>

                <span className="flex items-center gap-2.5 shrink-0">
                  <span className="px-2 py-0.5 rounded-md bg-[#F2F2F2] dark:bg-[#303030] text-[11px] font-mono tabular-nums font-semibold text-[#404040] dark:text-[#D4D4D4]">
                    {platform.version}
                  </span>
                  <Download className="w-4 h-4 shrink-0 text-[#606060] dark:text-[#AAAAAA] group-hover:text-[#FF0000] group-hover:translate-y-0.5 transition-all" />
                </span>
              </a>
            );
          })}
        </div>
      </div>

      {showPwaGuide && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#E5E5E5] dark:border-[#3F3F3F] bg-white dark:bg-[#212121] p-6 shadow-2xl">
            <div className="flex items-center justify-between gap-4">
              <h3 className="text-base font-semibold text-[#0F0F0F] dark:text-[#F1F1F1]">
                {lang === 'km'
                  ? `ដំឡើង CamTube ជាកម្មវិធីវេប (PWA) ${versions.pwa}`
                  : `Install CamTube Web App (PWA) ${versions.pwa}`}
              </h3>
              <button
                type="button"
                onClick={() => setShowPwaGuide(false)}
                aria-label="Close"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#606060] dark:text-[#AAAAAA] hover:bg-[#F2F2F2] dark:hover:bg-[#3F3F3F] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3 text-sm text-[#606060] dark:text-[#CCCCCC] leading-relaxed">
              {isIOS ? (
                <>
                  <p>
                    {lang === 'km'
                      ? '១. ចុចប៊ូតុង Share នៅខាងក្រោមកម្មវិធី Safari។'
                      : '1. Tap the Share button in the Safari toolbar.'}
                  </p>
                  <p>
                    {lang === 'km'
                      ? '២. រំកិលចុះក្រោម រួចចុច "Add to Home Screen" ដើម្បីដំឡើងជាកម្មវិធីពេញអេក្រង់។'
                      : '2. Scroll down and tap "Add to Home Screen" to launch CamTube in standalone mode.'}
                  </p>
                </>
              ) : (
                <>
                  <p>
                    {lang === 'km'
                      ? '• លើ Chrome / Edge (កុំព្យូទ័រ ឬ Android)៖ ចុចរូបតំណាង Install នៅលើរបារអាសយដ្ឋាន ឬជ្រើស "Install app" ក្នុងម៉ឺនុយ។'
                      : '• On Chrome / Edge (Desktop or Android): Click the Install icon in the address bar or choose "Install app" from the browser menu.'}
                  </p>
                  <p>
                    {lang === 'km'
                      ? '• លើ iPhone / iPad (Safari)៖ ចុច Share → Add to Home Screen។'
                      : '• On iPhone / iPad (Safari): Tap Share → Add to Home Screen.'}
                  </p>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowPwaGuide(false)}
              className="mt-5 w-full min-h-[44px] rounded-xl bg-[#0F0F0F] dark:bg-[#F1F1F1] text-white dark:text-[#0F0F0F] text-sm font-medium hover:opacity-90 transition-opacity cursor-pointer"
            >
              {lang === 'km' ? 'យល់ព្រម' : 'Got it'}
            </button>
          </div>
        </div>
      )}
    </>
  );
};
