import { useEffect } from 'react';
import { Capacitor } from '@capacitor/core';
import { StatusBar, Style } from '@capacitor/status-bar';

/**
 * Synchronizes the native Android/iOS Status Bar and Web/PWA theme-color meta tags
 * with the active Dark/Light theme and full-bleed top-pinned Video Player state:
 * - Watch View (`forceBlack = true`): Pure `#000000` with light/white status bar icons
 *   so the video player pins seamlessly to the very top edge with zero white gap.
 * - Dark Mode: Light/white status bar icons on `#0F0F0F` dark background.
 * - Light Mode: Dark status bar icons on `#FFFFFF` light background.
 */
export function useStatusBarTheme(darkMode: boolean, forceBlack = false): void {
  useEffect(() => {
    const isDarkSurface = forceBlack || darkMode;
    const bgHex = forceBlack ? '#000000' : darkMode ? '#0F0F0F' : '#FFFFFF';

    // 1. Update Web & iOS/Android PWA status bar theme-color meta tags
    try {
      const themeMetas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
      if (themeMetas.length > 0) {
        themeMetas.forEach((meta) => {
          if (!meta.media) {
            meta.content = bgHex;
          }
        });
      } else {
        const meta = document.createElement('meta');
        meta.name = 'theme-color';
        meta.content = bgHex;
        document.head.appendChild(meta);
      }

      const appleStatusMeta = document.querySelector<HTMLMetaElement>(
        'meta[name="apple-mobile-web-app-status-bar-style"]'
      );
      if (appleStatusMeta) {
        appleStatusMeta.content = isDarkSurface ? 'black-translucent' : 'default';
      }
    } catch {
      // Ignore DOM meta update errors
    }

    // 2. Update Capacitor native Android & iOS Status Bar dynamically
    if (!Capacitor.isNativePlatform()) return;

    const platform = Capacitor.getPlatform();
    void (async () => {
      try {
        if (platform === 'android') {
          await StatusBar.setOverlaysWebView({ overlay: false });
          await StatusBar.setBackgroundColor({ color: bgHex });
        }
        // Style.Dark  => Light/White text & icons (for dark/black backgrounds)
        // Style.Light => Dark/Black text & icons (for light backgrounds)
        await StatusBar.setStyle({
          style: isDarkSurface ? Style.Dark : Style.Light,
        });
      } catch {
        // Ignore if StatusBar plugin is unavailable in a custom WebView
      }
    })();
  }, [darkMode, forceBlack]);
}
