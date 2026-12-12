import { Capacitor } from '@capacitor/core';

export interface LocalProfile {
  id: string;
  displayName: string;
  avatarColor: string;
  avatarBadge: string;
  createdAt: string;
  updatedAt: string;
}

export const AVATAR_COLOR_PRESETS = [
  '#FF0000',
  '#E11D48',
  '#EA580C',
  '#D97706',
  '#059669',
  '#0284C7',
  '#4F46E5',
  '#7C3AED',
] as const;

export const AVATAR_BADGE_PRESETS = [
  '',
  'KH',
  'TV',
  'HD',
  'PRO',
  'VIP',
] as const;

const LOCAL_PROFILE_STORAGE_KEY = 'khmtube_local_profile_v1';
const IDB_NAME = 'khmtube_offline_db';
const IDB_STORE = 'kv';
const IDB_PROFILE_KEY = 'local_profile';

/**
 * Detects Capacitor native Android/iOS runtimes, Android WebView,
 * or standalone APK origins (e.g. https://localhost inside Capacitor).
 * In these environments Firebase signInWithPopup to firebaseapp.com/__/auth/handler
 * gets stuck or blocked, so we must use the built-in Local Profile login instead.
 */
export function isNativeOrWebViewEnvironment(): boolean {
  if (typeof window === 'undefined') return false;

  try {
    if (typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform()) {
      return true;
    }
  } catch {
    // Fallback to browser/UA heuristics below
  }

  const win = window as Window & {
    Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string };
    AndroidInterface?: unknown;
    camtubeDesktop?: { isElectron?: boolean };
  };
  if (win.Capacitor?.isNativePlatform?.()) return true;
  if (win.AndroidInterface) return true;
  if (win.camtubeDesktop?.isElectron) return true;

  const protocol = window.location.protocol;
  if (protocol === 'capacitor:' || protocol === 'ionic:' || protocol === 'file:') {
    return true;
  }

  // Capacitor Android defaults to https://localhost (whereas local dev server is http://localhost:3000)
  if (
    protocol === 'https:' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
    !window.location.port
  ) {
    return true;
  }

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/\bwv\b/i.test(ua) || /; wv\)/i.test(ua)) {
    return true;
  }

  return false;
}

/**
 * True only in standard desktop/mobile web browsers where OAuth popups can complete safely.
 */
export function canUseGooglePopupAuth(): boolean {
  return !isNativeOrWebViewEnvironment();
}

function sanitizeDisplayName(raw: string): string {
  return raw.replace(/[\x00-\x1f\x7f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 48);
}

function sanitizeColor(raw: string): string {
  return /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : '#FF0000';
}

function sanitizeBadge(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 3);
}

function openKVDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeProfileToIDB(profile: LocalProfile | null): Promise<void> {
  const db = await openKVDatabase();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      if (profile) {
        store.put(profile, IDB_PROFILE_KEY);
      } else {
        store.delete(IDB_PROFILE_KEY);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function hydrateLocalProfileFromIDB(): Promise<LocalProfile | null> {
  const fromLS = loadLocalProfile();
  if (fromLS) return fromLS;

  const db = await openKVDatabase();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_PROFILE_KEY);
      req.onsuccess = () => {
        const val = req.result as LocalProfile | undefined;
        if (val && typeof val.id === 'string' && typeof val.displayName === 'string') {
          try {
            window.localStorage.setItem(LOCAL_PROFILE_STORAGE_KEY, JSON.stringify(val));
          } catch {
            // Ignore storage errors
          }
          resolve(val);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function loadLocalProfile(): LocalProfile | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LOCAL_PROFILE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalProfile>;
    if (!parsed || typeof parsed.id !== 'string' || typeof parsed.displayName !== 'string') {
      return null;
    }
    return {
      id: parsed.id,
      displayName: sanitizeDisplayName(parsed.displayName) || 'CamTube Viewer',
      avatarColor: sanitizeColor(parsed.avatarColor || '#FF0000'),
      avatarBadge: sanitizeBadge(parsed.avatarBadge || ''),
      createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : new Date().toISOString(),
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function saveLocalProfile(input: {
  displayName: string;
  avatarColor?: string;
  avatarBadge?: string;
  existing?: LocalProfile | null;
}): LocalProfile {
  const now = new Date().toISOString();
  const cleanName = sanitizeDisplayName(input.displayName) || 'CamTube Viewer';
  const id =
    input.existing?.id ||
    'local_' +
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 20)
        : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`);

  const profile: LocalProfile = {
    id,
    displayName: cleanName,
    avatarColor: sanitizeColor(input.avatarColor || input.existing?.avatarColor || '#FF0000'),
    avatarBadge: sanitizeBadge(input.avatarBadge ?? input.existing?.avatarBadge ?? ''),
    createdAt: input.existing?.createdAt || now,
    updatedAt: now,
  };

  try {
    window.localStorage.setItem(LOCAL_PROFILE_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage quota errors
  }
  void writeProfileToIDB(profile);
  return profile;
}

export function clearLocalProfile(): void {
  try {
    window.localStorage.removeItem(LOCAL_PROFILE_STORAGE_KEY);
  } catch {
    // Ignore
  }
  void writeProfileToIDB(null);
}
