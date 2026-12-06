// Portrait-locked app shell with independent landscape rotation for fullscreen videos.
// Coordinates Web Screen Orientation API, Android Capacitor JS bridge, and iOS WKScriptMessageHandler.

interface NativeOrientationBridge {
  lockPortrait?: () => void;
  lockLandscape?: () => void;
  allowLandscape?: () => void;
}

interface WebKitMessageHandlers {
  camtubeOrientation?: {
    postMessage: (mode: 'portrait' | 'landscape' | 'unlock') => void;
  };
}

interface ScreenOrientationLike {
  lock?: (
    orientation:
      | 'any'
      | 'natural'
      | 'landscape'
      | 'portrait'
      | 'portrait-primary'
      | 'portrait-secondary'
      | 'landscape-primary'
      | 'landscape-secondary'
  ) => Promise<void>;
  unlock?: () => void;
}

function getNativeAndroidBridge(): NativeOrientationBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { CamTubeOrientation?: NativeOrientationBridge })
    .CamTubeOrientation;
}

function getNativeIosHandler(): WebKitMessageHandlers['camtubeOrientation'] | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { webkit?: { messageHandlers?: WebKitMessageHandlers } })
    .webkit?.messageHandlers?.camtubeOrientation;
}

function getWebOrientation(): ScreenOrientationLike | undefined {
  if (typeof window === 'undefined' || typeof screen === 'undefined') return undefined;
  return screen.orientation as unknown as ScreenOrientationLike | undefined;
}

/**
 * Locks the app interface to portrait orientation across Android, iOS, and mobile PWA/browsers.
 */
export function lockAppToPortrait(): void {
  try {
    getNativeAndroidBridge()?.lockPortrait?.();
  } catch {
    // Ignore native bridge unavailability
  }

  try {
    getNativeIosHandler()?.postMessage('portrait');
  } catch {
    // Ignore iOS bridge unavailability
  }

  const orientation = getWebOrientation();
  if (orientation?.lock) {
    orientation.lock('portrait-primary').catch(() => {
      orientation.lock?.('portrait').catch(() => {
        // Browsers outside fullscreen/installed PWA may silently reject orientation.lock
      });
    });
  }
}

/**
 * Allows the video player to rotate independently to landscape mode (e.g., in fullscreen).
 * When `preferLandscape` is true (landscape 16:9 videos), rotates directly into landscape;
 * when false (vertical videos), keeps portrait or allows free sensor rotation.
 */
export function allowVideoLandscape(preferLandscape = true): void {
  try {
    if (preferLandscape) {
      getNativeAndroidBridge()?.lockLandscape?.();
    } else {
      getNativeAndroidBridge()?.allowLandscape?.();
    }
  } catch {
    // Ignore native bridge errors
  }

  try {
    getNativeIosHandler()?.postMessage(preferLandscape ? 'landscape' : 'unlock');
  } catch {
    // Ignore iOS bridge errors
  }

  const orientation = getWebOrientation();
  if (!orientation) return;

  if (preferLandscape && orientation.lock) {
    orientation.lock('landscape').catch(() => {
      try {
        orientation.unlock?.();
      } catch {
        // Ignore
      }
    });
  } else {
    try {
      orientation.unlock?.();
    } catch {
      // Ignore
    }
  }
}

/**
 * Restores the app interface lock back to portrait mode after exiting video fullscreen.
 */
export function restoreAppPortrait(): void {
  lockAppToPortrait();
}
