/**
 * CamTubeApp — Centralized "About Us" Configuration
 * -------------------------------------------------------------------------
 * Edit the values below directly in GitHub (`mrryoutchengdev/camtubeapp`)
 * to update the App Information, Contact & Social Links, and Footer
 * copyright shown on the read-only "About Us" (អំពីយើង) screen.
 *
 * `version` is read automatically from `package.json` (stripped of any leading `v` prefix)
 * at build time via Vite's `__APP_VERSION__` constant so every screen stays synchronized.
 */

export interface AboutAppConfig {
  appName: string;
  version: string;
  logoPath: string;
  websiteUrl: string;
  facebookUrl: string;
  telegramUrl: string;
  copyright: string;
}

const FALLBACK_APP_VERSION = '1.1.5';

export function normalizeAppVersion(raw: unknown, fallback = FALLBACK_APP_VERSION): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.trim().replace(/^v+/i, '');
  return cleaned || fallback;
}

const RESOLVED_APP_VERSION = normalizeAppVersion(
  typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : undefined,
  FALLBACK_APP_VERSION
);

export const ABOUT_CONFIG: AboutAppConfig = {
  appName: 'CamTubeApp',
  version: RESOLVED_APP_VERSION,
  logoPath: '/logo.png',
  websiteUrl: 'https://camtubeapp.vercel.app',
  facebookUrl: 'https://www.facebook.com/share/1AEyh2pd39/',
  telegramUrl: 'https://t.me/mrryoutchengdev',
  copyright: 'Copyright © 2026 CamTubeApp',
};

export function formatDisplayUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname === '/' ? '' : parsed.pathname;
    return `${parsed.host}${path}`;
  } catch {
    return url.replace(/^https?:\/\//i, '').replace(/\/$/, '');
  }
}
