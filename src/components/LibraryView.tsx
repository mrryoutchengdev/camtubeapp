import React from 'react';
import {
  ExternalLink,
  Globe,
  Headphones,
  Info,
  Moon,
  PlayCircle,
  Settings,
  Sun,
} from 'lucide-react';
import { ABOUT_CONFIG, formatDisplayUrl } from '../config/aboutConfig.ts';
import { t } from '../lib/i18n.ts';
import type { Language } from '../types.ts';
import { AppDownloadSuite } from './DownloadApkButton.tsx';
import { LanguageFlagSwitch } from './FlagIcon.tsx';

interface LibraryViewProps {
  lang: Language;
  darkMode: boolean;
  autoPlay: boolean;
  backgroundPlay: boolean;
  onToggleAutoPlay: () => void;
  onToggleBackgroundPlay: () => void;
  onToggleDarkMode: () => void;
  onToggleLanguage: () => void;
}

const FacebookIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M13.5 21v-7.5h2.52l.38-2.95H13.5V8.67c0-.85.24-1.44 1.46-1.44h1.56V4.59c-.27-.04-1.2-.12-2.28-.12-2.26 0-3.8 1.38-3.8 3.91v2.17H7.88v2.95h2.56V21h3.06Z" />
  </svg>
);

const TelegramIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M21.2 4.62a1.25 1.25 0 0 0-1.33-.17L3.16 11.1a1.1 1.1 0 0 0 .08 2.07l4.02 1.34 1.54 4.86a1 1 0 0 0 1.68.41l2.22-2.21 4.18 3.07a1.25 1.25 0 0 0 1.96-.76l2.8-13.94a1.25 1.25 0 0 0-.44-1.32Zm-3.39 3.2-7.55 6.84-.3 3.02-1.15-3.64 9-6.22Z" />
  </svg>
);

export const LibraryView: React.FC<LibraryViewProps> = ({
  lang,
  darkMode,
  autoPlay,
  backgroundPlay,
  onToggleAutoPlay,
  onToggleBackgroundPlay,
  onToggleDarkMode,
  onToggleLanguage,
}) => {
  const copy = t(lang);

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5 pb-12 space-y-6">
      {/* Page Title */}
      <div className="flex items-center gap-2.5">
        <Info className="w-5 h-5 text-[#FF0000] shrink-0" />
        <h1 className="text-lg sm:text-xl font-extrabold tracking-tight text-[#0F0F0F] dark:text-[#F1F1F1]">
          {copy.aboutScreenTitle}
        </h1>
      </div>

      {/* Primary Read-Only About Us Cards: App Information + Contact & Social Links */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-start">
        {/* 1. ព័ត៌មានកម្មវិធី (App Information) */}
        <section className="rounded-2xl bg-[#F2F2F2] dark:bg-[#181818] border border-[#E5E5E5] dark:border-[#272727] overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-[#E5E5E5] dark:border-[#272727]">
            <h2 className="text-sm sm:text-base font-bold text-[#0F0F0F] dark:text-[#F1F1F1]">
              {copy.aboutAppInfoTitle}
            </h2>
          </div>

          <div className="px-4 sm:px-5 py-4 flex items-center gap-3.5 border-b border-[#E5E5E5] dark:border-[#272727]">
            <img
              src={ABOUT_CONFIG.logoPath}
              alt={ABOUT_CONFIG.appName}
              width={56}
              height={56}
              className="w-14 h-14 rounded-2xl object-contain shrink-0"
            />
            <div className="min-w-0 flex-1">
              <p className="text-base sm:text-lg font-extrabold tracking-tight text-[#0F0F0F] dark:text-[#F1F1F1] truncate">
                {ABOUT_CONFIG.appName}
              </p>
              <p className="text-xs sm:text-sm text-[#606060] dark:text-[#AAAAAA] truncate">
                {copy.youSubtitle}
              </p>
            </div>
          </div>

          <dl className="divide-y divide-[#E5E5E5] dark:divide-[#272727]">
            <div className="min-h-[48px] px-4 sm:px-5 py-3 flex items-center justify-between gap-4">
              <dt className="text-xs sm:text-sm text-[#606060] dark:text-[#AAAAAA]">
                {copy.aboutAppNameLabel}
              </dt>
              <dd className="text-sm font-semibold text-[#0F0F0F] dark:text-[#F1F1F1]">
                {ABOUT_CONFIG.appName}
              </dd>
            </div>
            <div className="min-h-[48px] px-4 sm:px-5 py-3 flex items-center justify-between gap-4">
              <dt className="text-xs sm:text-sm text-[#606060] dark:text-[#AAAAAA]">
                {copy.aboutVersionLabel}
              </dt>
              <dd className="text-sm font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] tabular-nums">
                {ABOUT_CONFIG.version}
              </dd>
            </div>
          </dl>
        </section>

        {/* 2. ទំនាក់ទំនង (Contact & Social Links) */}
        <section className="rounded-2xl bg-[#F2F2F2] dark:bg-[#181818] border border-[#E5E5E5] dark:border-[#272727] overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-[#E5E5E5] dark:border-[#272727]">
            <h2 className="text-sm sm:text-base font-bold text-[#0F0F0F] dark:text-[#F1F1F1]">
              {copy.aboutContactTitle}
            </h2>
          </div>

          <div className="divide-y divide-[#E5E5E5] dark:divide-[#272727]">
            {/* Website */}
            <a
              href={ABOUT_CONFIG.websiteUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[58px] px-4 sm:px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#E8E8E8] dark:hover:bg-[#222222] transition-colors"
            >
              <span className="flex items-center gap-3 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-white dark:bg-[#242424] border border-[#E5E5E5] dark:border-[#2F2F2F] flex items-center justify-center text-[#0F0F0F] dark:text-[#F1F1F1] shrink-0">
                  <Globe className="w-4 h-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-[#0F0F0F] dark:text-[#F1F1F1]">
                    {copy.aboutWebsiteLabel}
                  </span>
                  <span className="block text-xs text-[#606060] dark:text-[#AAAAAA] truncate">
                    {formatDisplayUrl(ABOUT_CONFIG.websiteUrl)}
                  </span>
                </span>
              </span>
              <ExternalLink className="w-4 h-4 text-[#606060] dark:text-[#AAAAAA] shrink-0" />
            </a>

            {/* Facebook */}
            <a
              href={ABOUT_CONFIG.facebookUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[58px] px-4 sm:px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#E8E8E8] dark:hover:bg-[#222222] transition-colors"
            >
              <span className="flex items-center gap-3 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-[#1877F2]/10 dark:bg-[#1877F2]/15 border border-[#1877F2]/20 flex items-center justify-center text-[#1877F2] shrink-0">
                  <FacebookIcon className="w-4 h-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-[#0F0F0F] dark:text-[#F1F1F1]">
                    {copy.aboutFacebookLabel}
                  </span>
                  <span className="block text-xs text-[#606060] dark:text-[#AAAAAA] truncate">
                    {formatDisplayUrl(ABOUT_CONFIG.facebookUrl)}
                  </span>
                </span>
              </span>
              <ExternalLink className="w-4 h-4 text-[#606060] dark:text-[#AAAAAA] shrink-0" />
            </a>

            {/* Telegram */}
            <a
              href={ABOUT_CONFIG.telegramUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[58px] px-4 sm:px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#E8E8E8] dark:hover:bg-[#222222] transition-colors"
            >
              <span className="flex items-center gap-3 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-[#229ED9]/10 dark:bg-[#229ED9]/15 border border-[#229ED9]/20 flex items-center justify-center text-[#229ED9] shrink-0">
                  <TelegramIcon className="w-4 h-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-[#0F0F0F] dark:text-[#F1F1F1]">
                    {copy.aboutTelegramLabel}
                  </span>
                  <span className="block text-xs text-[#606060] dark:text-[#AAAAAA] truncate">
                    {formatDisplayUrl(ABOUT_CONFIG.telegramUrl)}
                  </span>
                </span>
              </span>
              <ExternalLink className="w-4 h-4 text-[#606060] dark:text-[#AAAAAA] shrink-0" />
            </a>
          </div>
        </section>
      </div>

      {/* 3. ការកំណត់ & ទាញយកកម្មវិធី (Settings & App Downloads) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {/* App Settings */}
        <section className="rounded-2xl bg-[#F2F2F2] dark:bg-[#181818] border border-[#E5E5E5] dark:border-[#272727] p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2.5">
            <Settings className="w-5 h-5 text-[#0F0F0F] dark:text-[#F1F1F1]" />
            <h2 className="text-sm sm:text-base font-bold text-[#0F0F0F] dark:text-[#F1F1F1]">
              {copy.settingsTitle}
            </h2>
          </div>

          <div className="divide-y divide-[#E5E5E5] dark:divide-[#272727]">
            {/* Auto-Play Toggle */}
            <button
              type="button"
              role="switch"
              aria-checked={autoPlay}
              onClick={onToggleAutoPlay}
              className="w-full min-h-[48px] py-2.5 flex items-center justify-between gap-3 text-left cursor-pointer"
            >
              <span className="inline-flex items-center gap-3 text-sm font-medium text-[#0F0F0F] dark:text-[#F1F1F1]">
                <PlayCircle className="w-4 h-4 text-[#606060] dark:text-[#AAAAAA]" />
                <span>{copy.autoPlay}</span>
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="text-xs text-[#606060] dark:text-[#AAAAAA]">
                  {autoPlay ? copy.autoPlayOn : copy.autoPlayOff}
                </span>
                <span
                  aria-hidden="true"
                  className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                    autoPlay ? 'bg-[#FF0000]' : 'bg-[#CCCCCC] dark:bg-[#3F3F3F]'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${
                      autoPlay ? 'translate-x-4.5' : 'translate-x-1'
                    }`}
                  />
                </span>
              </span>
            </button>

            {/* Background Play Toggle */}
            <button
              type="button"
              role="switch"
              aria-checked={backgroundPlay}
              onClick={onToggleBackgroundPlay}
              className="w-full min-h-[48px] py-2.5 flex items-center justify-between gap-3 text-left cursor-pointer"
            >
              <span className="inline-flex items-center gap-3 text-sm font-medium text-[#0F0F0F] dark:text-[#F1F1F1]">
                <Headphones className="w-4 h-4 text-[#606060] dark:text-[#AAAAAA]" />
                <span>{copy.backgroundPlay}</span>
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="text-xs text-[#606060] dark:text-[#AAAAAA]">
                  {backgroundPlay ? copy.autoPlayOn : copy.autoPlayOff}
                </span>
                <span
                  aria-hidden="true"
                  className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                    backgroundPlay ? 'bg-[#FF0000]' : 'bg-[#CCCCCC] dark:bg-[#3F3F3F]'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${
                      backgroundPlay ? 'translate-x-4.5' : 'translate-x-1'
                    }`}
                  />
                </span>
              </span>
            </button>

            {/* Dark Mode Toggle */}
            <button
              type="button"
              role="switch"
              aria-checked={darkMode}
              onClick={onToggleDarkMode}
              className="w-full min-h-[48px] py-2.5 flex items-center justify-between gap-3 text-left cursor-pointer"
            >
              <span className="inline-flex items-center gap-3 text-sm font-medium text-[#0F0F0F] dark:text-[#F1F1F1]">
                {darkMode ? (
                  <Moon className="w-4 h-4 text-[#AAAAAA]" />
                ) : (
                  <Sun className="w-4 h-4 text-[#606060]" />
                )}
                <span>{copy.darkModeLabel}</span>
              </span>
              <span
                aria-hidden="true"
                className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                  darkMode ? 'bg-[#FF0000]' : 'bg-[#CCCCCC] dark:bg-[#3F3F3F]'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${
                    darkMode ? 'translate-x-4.5' : 'translate-x-1'
                  }`}
                />
              </span>
            </button>

            {/* Language Toggle */}
            <div className="w-full min-h-[48px] py-2.5 flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-3 text-sm font-medium text-[#0F0F0F] dark:text-[#F1F1F1]">
                <Globe className="w-4 h-4 text-[#606060] dark:text-[#AAAAAA]" />
                <span>{copy.languageLabel}</span>
              </span>
              <LanguageFlagSwitch
                lang={lang}
                onSelect={(nextLang) => {
                  if (nextLang !== lang) onToggleLanguage();
                }}
              />
            </div>
          </div>
        </section>

        {/* Unified Multi-Platform App Downloads (PWA, Android APK, iOS IPA, Windows, Mac) */}
        <section className="rounded-2xl bg-[#F2F2F2] dark:bg-[#181818] border border-[#E5E5E5] dark:border-[#272727] p-4 sm:p-5 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5">
              <img
                src={ABOUT_CONFIG.logoPath}
                alt={ABOUT_CONFIG.appName}
                width={28}
                height={28}
                className="w-7 h-7 rounded-lg object-contain shrink-0"
              />
              <h2 className="text-sm sm:text-base font-bold text-[#0F0F0F] dark:text-[#F1F1F1]">
                {lang === 'km' ? `ទាញយកកម្មវិធី ${ABOUT_CONFIG.appName}` : `Download ${ABOUT_CONFIG.appName}`}
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-[#606060] dark:text-[#AAAAAA] leading-relaxed">
              {lang === 'km'
                ? 'ទាញយក និងដំឡើង CamTube លើគ្រប់ឧបករណ៍របស់អ្នក — កម្មវិធីវេប (PWA), Android OS APK, iOS IPA, Windows និង Mac។'
                : 'Download and install CamTube on all your devices — Web App (PWA), Android OS APK, iOS IPA, Windows, and Mac.'}
            </p>
          </div>

          <AppDownloadSuite lang={lang} />
        </section>
      </div>

      {/* 4. Footer */}
      <footer className="pt-5 border-t border-[#E5E5E5] dark:border-[#272727] text-center">
        <p className="text-xs text-[#606060] dark:text-[#AAAAAA]">
          {ABOUT_CONFIG.copyright}
        </p>
      </footer>
    </div>
  );
};
