import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { isNativeOrWebViewEnvironment } from './localProfile.ts';

const app = initializeApp(firebaseConfig);

function createFirestoreInstance() {
  try {
    return initializeFirestore(
      app,
      { experimentalForceLongPolling: true },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = createFirestoreInstance();
export const auth = getAuth(app);

export const ADMIN_BOOTSTRAP_EMAIL = 'mrryoutchengdev@gmail.com';

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// In-memory only token cache (never persisted in localStorage/sessionStorage)
let inMemoryOAuthAccessToken: string | null = null;

export class NativePopupBlockedError extends Error {
  constructor() {
    super('NATIVE_WEBVIEW_LOCAL_PROFILE_REQUIRED');
    this.name = 'NativePopupBlockedError';
  }
}

export function getInMemoryOAuthToken(): string | null {
  return inMemoryOAuthAccessToken;
}

export async function signInWithGoogle(): Promise<{ user: User; accessToken: string | null }> {
  // Never open firebaseapp.com/__/auth/handler inside Capacitor / Android WebView
  if (isNativeOrWebViewEnvironment()) {
    throw new NativePopupBlockedError();
  }
  const result = await signInWithPopup(auth, googleProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  inMemoryOAuthAccessToken = credential?.accessToken ?? null;
  return { user: result.user, accessToken: inMemoryOAuthAccessToken };
}

export async function signOutUser(): Promise<void> {
  inMemoryOAuthAccessToken = null;
  await signOut(auth);
}

export function subscribeAuthState(callback: (user: User | null) => void) {
  if (isNativeOrWebViewEnvironment()) {
    callback(null);
    return () => {};
  }
  return onAuthStateChanged(auth, (user) => {
    if (!user) {
      inMemoryOAuthAccessToken = null;
    }
    callback(user);
  });
}

// Startup Firestore connectivity validation (web browser only)
async function testConnection() {
  if (isNativeOrWebViewEnvironment()) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      // Retry once after a brief cold-start delay before surfacing an offline warning
      await new Promise((resolve) => window.setTimeout(resolve, 1500));
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      try {
        await getDocFromServer(doc(db, 'test', 'connection'));
      } catch (retryError) {
        if (
          retryError instanceof Error &&
          retryError.message.includes('the client is offline')
        ) {
          console.warn('Firestore operating in offline cache mode.');
        }
      }
    }
  }
}
void testConnection();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
