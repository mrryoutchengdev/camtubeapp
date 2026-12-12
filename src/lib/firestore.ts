import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type {
  FirestoreQuotaLogRecord,
  Language,
  PlaylistItemRecord,
  PlaylistRecord,
  QuotaBucketName,
  RatingState,
  SubscriptionRecord,
  UserProfile,
  VideoCategory,
  VideoInteractionRecord,
  YouTubeVideo,
} from '../types.ts';
import { ADMIN_BOOTSTRAP_EMAIL, db, handleFirestoreError, OperationType } from './firebase.ts';

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

function sanitizeSafeUrl(url: string | null | undefined): string {
  if (!url) return '';
  const trimmed = url.trim().slice(0, 1000);
  if (
    trimmed.startsWith('https://') ||
    /^\/uploads\/[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp)$/.test(trimmed)
  ) {
    return trimmed;
  }
  return '';
}

export async function syncUserProfile(user: User, preferredLanguage: Language): Promise<UserProfile> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    const isBootstrappedAdmin =
      user.emailVerified && user.email?.toLowerCase() === ADMIN_BOOTSTRAP_EMAIL.toLowerCase();

    if (!snap.exists()) {
      const profile: UserProfile = {
        uid: user.uid,
        email: (user.email || 'user@example.com').slice(0, 255),
        displayName: (user.displayName || user.email?.split('@')[0] || 'User').slice(0, 120),
        avatarUrl: sanitizeSafeUrl(user.photoURL),
        role: isBootstrappedAdmin ? 'admin' : 'user',
        language: preferredLanguage,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(ref, profile);
      return profile;
    }

    const existing = snap.data() as UserProfile;
    const nextDisplayName = (user.displayName || existing.displayName || 'User').slice(0, 120);
    const nextAvatar = sanitizeSafeUrl(user.photoURL || existing.avatarUrl);
    await updateDoc(ref, {
      displayName: nextDisplayName,
      avatarUrl: nextAvatar,
      language: existing.language || preferredLanguage,
      updatedAt: serverTimestamp(),
    });
    return {
      ...existing,
      displayName: nextDisplayName,
      avatarUrl: nextAvatar,
      role: isBootstrappedAdmin ? 'admin' : existing.role,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserLanguage(uid: string, language: Language): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      language,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteOwnAccountData(uid: string): Promise<void> {
  try {
    const batch = writeBatch(db);
    const [playlistsSnap, interactionsSnap, subsSnap] = await Promise.all([
      getDocs(query(collection(db, 'playlists'), where('ownerId', '==', uid))),
      getDocs(query(collection(db, 'videoInteractions'), where('ownerId', '==', uid))),
      getDocs(query(collection(db, 'subscriptions'), where('ownerId', '==', uid))),
    ]);

    for (const plDoc of playlistsSnap.docs) {
      const itemsSnap = await getDocs(
        query(collection(db, 'playlists', plDoc.id, 'items'), where('ownerId', '==', uid))
      );
      itemsSnap.docs.forEach((itemDoc) => batch.delete(itemDoc.ref));
      batch.delete(plDoc.ref);
    }
    interactionsSnap.docs.forEach((d) => batch.delete(d.ref));
    subsSnap.docs.forEach((d) => batch.delete(d.ref));
    batch.delete(doc(db, 'users', uid));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}`);
  }
}

export function subscribeUserPlaylists(
  uid: string,
  onData: (playlists: PlaylistRecord[]) => void,
  onError?: (err: Error) => void
) {
  const q = query(collection(db, 'playlists'), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: PlaylistRecord[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<PlaylistRecord, 'id'>),
      }));
      list.sort((a, b) => a.title.localeCompare(b.title));
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'playlists');
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );
}

export async function createPlaylist(
  uid: string,
  input: {
    title: string;
    description: string;
    category: VideoCategory;
    coverImageUrl: string;
    isPublic: boolean;
  }
): Promise<string> {
  const id = sanitizeId(`pl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const path = `playlists/${id}`;
  try {
    await setDoc(doc(db, 'playlists', id), {
      ownerId: uid,
      title: input.title.trim().slice(0, 120),
      description: input.description.trim().slice(0, 500),
      category: input.category,
      coverImageUrl: sanitizeSafeUrl(input.coverImageUrl),
      isPublic: Boolean(input.isPublic),
      videoCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updatePlaylist(
  playlistId: string,
  input: {
    title: string;
    description: string;
    category: VideoCategory;
    coverImageUrl: string;
    isPublic: boolean;
  }
): Promise<void> {
  const path = `playlists/${playlistId}`;
  try {
    await updateDoc(doc(db, 'playlists', playlistId), {
      title: input.title.trim().slice(0, 120),
      description: input.description.trim().slice(0, 500),
      category: input.category,
      coverImageUrl: sanitizeSafeUrl(input.coverImageUrl),
      isPublic: Boolean(input.isPublic),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deletePlaylist(playlistId: string, uid: string): Promise<void> {
  const path = `playlists/${playlistId}`;
  try {
    const itemsSnap = await getDocs(
      query(collection(db, 'playlists', playlistId, 'items'), where('ownerId', '==', uid))
    );
    const batch = writeBatch(db);
    itemsSnap.docs.forEach((d) => batch.delete(d.ref));
    batch.delete(doc(db, 'playlists', playlistId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribePlaylistItems(
  playlistId: string,
  uid: string,
  onData: (items: PlaylistItemRecord[]) => void,
  onError?: (err: Error) => void
) {
  const path = `playlists/${playlistId}/items`;
  const q = query(collection(db, 'playlists', playlistId, 'items'), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: PlaylistItemRecord[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<PlaylistItemRecord, 'id'>),
      }));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );
}

export async function addVideoToPlaylist(
  playlistId: string,
  uid: string,
  video: YouTubeVideo,
  notes = ''
): Promise<void> {
  const itemId = sanitizeId(`v_${video.id}`);
  const itemPath = `playlists/${playlistId}/items/${itemId}`;
  try {
    const itemRef = doc(db, 'playlists', playlistId, 'items', itemId);
    const existingItem = await getDoc(itemRef);
    const playlistRef = doc(db, 'playlists', playlistId);
    const playlistSnap = await getDoc(playlistRef);
    const currentCount = (playlistSnap.data()?.videoCount as number) || 0;

    if (!existingItem.exists()) {
      await setDoc(itemRef, {
        playlistId,
        ownerId: uid,
        videoId: video.id,
        title: video.title.slice(0, 200),
        channelId: video.channelId.slice(0, 128),
        channelTitle: video.channelTitle.slice(0, 150),
        thumbnailUrl: sanitizeSafeUrl(video.thumbnailUrl),
        duration: video.duration.slice(0, 24),
        notes: notes.trim().slice(0, 500),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await updateDoc(playlistRef, {
        videoCount: Math.min(500, currentCount + 1),
        updatedAt: serverTimestamp(),
      });
    } else if (notes.trim()) {
      await updateDoc(itemRef, {
        notes: notes.trim().slice(0, 500),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, itemPath);
  }
}

export async function updatePlaylistItemNotes(
  playlistId: string,
  itemId: string,
  notes: string
): Promise<void> {
  const path = `playlists/${playlistId}/items/${itemId}`;
  try {
    await updateDoc(doc(db, 'playlists', playlistId, 'items', itemId), {
      notes: notes.trim().slice(0, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeVideoFromPlaylist(playlistId: string, itemId: string): Promise<void> {
  const path = `playlists/${playlistId}/items/${itemId}`;
  try {
    await deleteDoc(doc(db, 'playlists', playlistId, 'items', itemId));
    const playlistRef = doc(db, 'playlists', playlistId);
    const playlistSnap = await getDoc(playlistRef);
    if (playlistSnap.exists()) {
      const currentCount = (playlistSnap.data()?.videoCount as number) || 0;
      await updateDoc(playlistRef, {
        videoCount: Math.max(0, currentCount - 1),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeVideoInteractions(
  uid: string,
  onData: (map: Record<string, VideoInteractionRecord>) => void,
  onError?: (err: Error) => void
) {
  const q = query(collection(db, 'videoInteractions'), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snapshot) => {
      const map: Record<string, VideoInteractionRecord> = {};
      snapshot.docs.forEach((d) => {
        const data = d.data() as Omit<VideoInteractionRecord, 'id'>;
        map[data.videoId] = { id: d.id, ...data };
      });
      onData(map);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'videoInteractions');
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );
}

export async function persistVideoRating(
  uid: string,
  video: YouTubeVideo,
  rating: RatingState
): Promise<void> {
  const docId = sanitizeId(`${uid}_${video.id}`);
  const path = `videoInteractions/${docId}`;
  const ref = doc(db, 'videoInteractions', docId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerId: uid,
        videoId: video.id,
        videoTitle: video.title.slice(0, 200),
        channelId: video.channelId.slice(0, 128),
        rating,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        rating,
        videoTitle: video.title.slice(0, 200),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeSubscriptions(
  uid: string,
  onData: (subs: SubscriptionRecord[]) => void,
  onError?: (err: Error) => void
) {
  const q = query(collection(db, 'subscriptions'), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: SubscriptionRecord[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<SubscriptionRecord, 'id'>),
      }));
      list.sort((a, b) => a.channelTitle.localeCompare(b.channelTitle));
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'subscriptions');
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );
}

export async function persistSubscribeChannel(
  uid: string,
  channel: {
    channelId: string;
    channelTitle: string;
    channelAvatarUrl: string;
    subscriberCount: string;
    uploadsPlaylistId: string;
  }
): Promise<void> {
  const docId = sanitizeId(`${uid}_${channel.channelId}`);
  const path = `subscriptions/${docId}`;
  const ref = doc(db, 'subscriptions', docId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerId: uid,
        channelId: sanitizeId(channel.channelId),
        channelTitle: channel.channelTitle.slice(0, 150),
        channelAvatarUrl: sanitizeSafeUrl(channel.channelAvatarUrl),
        subscriberCount: channel.subscriberCount.slice(0, 64),
        uploadsPlaylistId: channel.uploadsPlaylistId.slice(0, 128),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        channelTitle: channel.channelTitle.slice(0, 150),
        channelAvatarUrl: sanitizeSafeUrl(channel.channelAvatarUrl),
        subscriberCount: channel.subscriberCount.slice(0, 64),
        uploadsPlaylistId: channel.uploadsPlaylistId.slice(0, 128),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function persistUnsubscribeChannel(uid: string, channelId: string): Promise<void> {
  const docId = sanitizeId(`${uid}_${channelId}`);
  const path = `subscriptions/${docId}`;
  try {
    await deleteDoc(doc(db, 'subscriptions', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function logQuotaEventToFirestore(
  uid: string,
  entry: {
    quotaDatePt: string;
    bucketName: QuotaBucketName;
    endpoint: string;
    unitsUsed: number;
    cacheHit: boolean;
  }
): Promise<void> {
  const logId = sanitizeId(`q_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
  const path = `quotaLogs/${logId}`;
  try {
    await setDoc(doc(db, 'quotaLogs', logId), {
      ownerId: uid,
      quotaDatePt: entry.quotaDatePt,
      bucketName: entry.bucketName,
      endpoint: entry.endpoint.slice(0, 120),
      unitsUsed: Math.max(0, Math.min(1000, Math.round(entry.unitsUsed))),
      cacheHit: Boolean(entry.cacheHit),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function subscribeQuotaLogs(
  uid: string,
  isAdmin: boolean,
  onData: (logs: FirestoreQuotaLogRecord[]) => void
) {
  const q = isAdmin
    ? query(collection(db, 'quotaLogs'), orderBy('createdAt', 'desc'), limit(40))
    : query(collection(db, 'quotaLogs'), where('ownerId', '==', uid), limit(40));

  return onSnapshot(
    q,
    (snapshot) => {
      const logs: FirestoreQuotaLogRecord[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<FirestoreQuotaLogRecord, 'id'>),
      }));
      onData(logs);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'quotaLogs');
    }
  );
}

export function subscribeAllUsersForAdmin(
  onData: (users: UserProfile[]) => void,
  onError?: (err: Error) => void
) {
  const q = query(collection(db, 'users'), limit(50));
  return onSnapshot(
    q,
    (snapshot) => {
      onData(snapshot.docs.map((d) => d.data() as UserProfile));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'users');
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );
}

export async function adminSetUserRole(targetUid: string, role: 'user' | 'admin'): Promise<void> {
  const path = `users/${targetUid}`;
  try {
    await updateDoc(doc(db, 'users', targetUid), {
      role,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
