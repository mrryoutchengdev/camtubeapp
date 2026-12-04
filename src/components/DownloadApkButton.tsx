import React, { useEffect, useState } from 'react';
import { Check, Download, Globe, Laptop, Monitor, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import type { Language } from '../types.ts';

const REPO_SLUG_REGEX = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/;
const DEFAULT_RELEASE_REPO = 'mrryoutchengdev/camtubeapp';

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
  windowsExe: string;
  macDmg: string;
}

let cachedReleaseAssets: ReleaseAssetUrls | null = null;
let releaseFetchPromise: Promise<ReleaseAssetUrls> | null = null;

function buildDefaultReleaseAssets(repoSlug: string): ReleaseAssetUrls {
  const [owner, repo] = repoSlug.split('/');
  const base = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/latest`;
  return {
    androidApk: `${base}/download/camtube-debug.apk`,
    windowsExe: base,
    macDmg: base,
  };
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
        windowsExe:
          pick((n) => n.endsWith('.exe')) ||
          pick((n) => n.endsWith('.msi')) ||
          defaults.windowsExe,
        macDmg:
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
 * Unified multi-platform app download suite (Android APK, PWA, Windows, Mac)
 * with all technical repository configuration hidden from end users.
 */
export const AppDownloadSuite: React.FC<AppDownloadSuiteProps> = ({ lang }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showPwaGuide, setShowPwaGuide] = useState(false);
  const [assets, setAssets] = useState<ReleaseAssetUrls>(() =>
    buildDefaultReleaseAssets(resolveReleaseRepo())
  );

  useEffect(() => {
    let active = true;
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

  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
        {/* Android APK */}
        <a
          href={assets.androidApk}
          target="_blank"
          rel="noopener noreferrer"
          className="group flex items-center justify-between gap-3 min-h-[54px] px-3.5 py-2.5 rounded-xl bg-[#FF0000] hover:bg-[#CC0000] text-white transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-3 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-white/15 flex items-center justify-center shrink-0">
              <Smartphone className="w-4 h-4" />
            </span>
            <span className="min-w-0 text-left">
              <span className="block text-xs sm:text-sm font-semibold leading-tight truncate">
                Android OS APK
              </span>
              <span className="block text-[11px] text-white/80 leading-tight mt-0.5 truncate">
                {lang === 'km' ? 'ទូរស័ព្ទ និងថេប្លេត' : 'Phone & Tablet (.apk)'}
              </span>
            </span>
          </span>
          <Download className="w-4 h-4 shrink-0 opacity-90 group-hover:translate-y-0.5 transition-transform" />
        </a>

        {/* PWA (Progressive Web App) */}
        <button
          type="button"
          onClick={handlePwaClick}
          disabled={isInstalled}
          className={`group flex items-center justify-between gap-3 min-h-[54px] px-3.5 py-2.5 rounded-xl border transition-colors text-left ${
            isInstalled
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 cursor-default'
              : 'border-[#DCDCDC] dark:border-[#333333] bg-white dark:bg-[#222222] hover:bg-[#EAEAEA] dark:hover:bg-[#2D2D2D] text-[#0F0F0F] dark:text-[#F1F1F1] cursor-pointer'
          }`}
        >
          <span className="flex items-center gap-3 min-w-0">
            <span
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                isInstalled
                  ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-300'
                  : 'bg-[#F2F2F2] dark:bg-[#303030] text-[#0F0F0F] dark:text-[#F1F1F1]'
              }`}
            >
              <Globe className="w-4 h-4" />
            </span>
            <span className="min-w-0">
              <span className="block text-xs sm:text-sm font-semibold leading-tight truncate">
                {lang === 'km' ? 'កម្មវិធីវេប (PWA)' : 'Web App (PWA)'}
              </span>
              <span className="block text-[11px] text-[#606060] dark:text-[#AAAAAA] leading-tight mt-0.5 truncate">
                {isInstalled
                  ? lang === 'km'
                    ? 'បានដំឡើងរួចហើយ'
                    : 'Installed'
                  : lang === 'km'
                    ? 'iOS, Android & កុំព្យូទ័រ'
                    : 'iOS, Android & Browser'}
              </span>
            </span>
          </span>
          {isInstalled ? (
            <Check className="w-4 h-4 shrink-0" />
          ) : (
            <Download className="w-4 h-4 shrink-0 text-[#606060] dark:text-[#AAAAAA] group-hover:translate-y-0.5 transition-transform" />
          )}
        </button>

        {/* Windows Desktop */}
        <a
          href={assets.windowsExe}
          target="_blank"
          rel="noopener noreferrer"
          className="group flex items-center justify-between gap-3 min-h-[54px] px-3.5 py-2.5 rounded-xl border border-[#DCDCDC] dark:border-[#333333] bg-white dark:bg-[#222222] hover:bg-[#EAEAEA] dark:hover:bg-[#2D2D2D] text-[#0F0F0F] dark:text-[#F1F1F1] transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-3 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-[#F2F2F2] dark:bg-[#303030] flex items-center justify-center shrink-0">
              <Monitor className="w-4 h-4" />
            </span>
            <span className="min-w-0 text-left">
              <span className="block text-xs sm:text-sm font-semibold leading-tight truncate">
                Windows
              </span>
              <span className="block text-[11px] text-[#606060] dark:text-[#AAAAAA] leading-tight mt-0.5 truncate">
                {lang === 'km' ? 'កុំព្យូទ័រ Windows (.exe)' : 'Desktop Installer (.exe)'}
              </span>
            </span>
          </span>
          <Download className="w-4 h-4 shrink-0 text-[#606060] dark:text-[#AAAAAA] group-hover:translate-y-0.5 transition-transform" />
        </a>

        {/* Mac Desktop */}
        <a
          href={assets.macDmg}
          target="_blank"
          rel="noopener noreferrer"
          className="group flex items-center justify-between gap-3 min-h-[54px] px-3.5 py-2.5 rounded-xl border border-[#DCDCDC] dark:border-[#333333] bg-white dark:bg-[#222222] hover:bg-[#EAEAEA] dark:hover:bg-[#2D2D2D] text-[#0F0F0F] dark:text-[#F1F1F1] transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-3 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-[#F2F2F2] dark:bg-[#303030] flex items-center justify-center shrink-0">
              <Laptop className="w-4 h-4" />
            </span>
            <span className="min-w-0 text-left">
              <span className="block text-xs sm:text-sm font-semibold leading-tight truncate">
                Mac
              </span>
              <span className="block text-[11px] text-[#606060] dark:text-[#AAAAAA] leading-tight mt-0.5 truncate">
                {lang === 'km' ? 'កុំព្យូទ័រ macOS (.dmg)' : 'macOS Installer (.dmg)'}
              </span>
            </span>
          </span>
          <Download className="w-4 h-4 shrink-0 text-[#606060] dark:text-[#AAAAAA] group-hover:translate-y-0.5 transition-transform" />
        </a>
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
                  ? 'ដំឡើង CamTube ជាកម្មវិធីវេប (PWA)'
                  : 'Install CamTube Web App (PWA)'}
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
