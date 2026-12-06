/**
 * CamTubeApp — Centralized "About Us" Configuration
 * -------------------------------------------------------------------------
 * Edit the values below directly in GitHub / source code to update the
 * App Information, Contact & Social Links, and Footer copyright shown on
 * the "About Us" (អំពីយើង) screen.
 *
 * Keep `version` aligned with `package.json` and `public/manifest.json`.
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

export const ABOUT_CONFIG: AboutAppConfig = {
  appName: 'CamTubeApp',
  version: 'v0.0.1',
  logoPath: '/logo.png',
  websiteUrl: 'https://camtub.vercel.app',
  facebookUrl: 'https://www.facebook.com/CamTubeApp',
  telegramUrl: 'https://t.me/CamTubeApp',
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
