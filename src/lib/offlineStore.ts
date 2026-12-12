import { VERIFIED_SHORTS_CATALOG, VERIFIED_YOUTUBE_CATALOG } from '../server/catalog.ts';
import type {
  PlaylistItemRecord,
  PlaylistRecord,
  RatingState,
  SearchHistoryRecord,
  SubscriptionRecord,
  VideoCategory,
  VideoCommentRecord,
  VideoInteractionRecord,
  WatchHistoryRecord,
  WatchLaterRecord,
  YouTubeVideo,
} from '../types.ts';

interface OfflineUserData {
  playlists: PlaylistRecord[];
  playlistItems: Record<string, PlaylistItemRecord[]>;
  interactions: Record<string, VideoInteractionRecord>;
  subscriptions: SubscriptionRecord[];
  history: WatchHistoryRecord[];
  searchHistory: SearchHistoryRecord[];
  watchLater: WatchLaterRecord[];
}

const DATA_PREFIX = 'khmtube_offline_user_v1_';
const COMMENTS_KEY = 'khmtube_offline_comments_v1';

function makeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

function defaultUserData(): OfflineUserData {
  return {
    playlists: [],
    playlistItems: {},
    interactions: {},
    subscriptions: [],
    history: [],
    searchHistory: [],
    watchLater: [],
  };
}

function readUserData(userKey: string): OfflineUserData {
  try {
    const raw = window.localStorage.getItem(`${DATA_PREFIX}${userKey}`);
    if (!raw) return defaultUserData();
    const parsed = JSON.parse(raw) as Partial<OfflineUserData>;
    return {
      playlists: Array.isArray(parsed.playlists) ? parsed.playlists : [],
      playlistItems:
        parsed.playlistItems && typeof parsed.playlistItems === 'object' ? parsed.playlistItems : {},
      interactions:
        parsed.interactions && typeof parsed.interactions === 'object' ? parsed.interactions : {},
      subscriptions: Array.isArray(parsed.subscriptions) ? parsed.subscriptions : [],
      history: Array.isArray(parsed.history) ? parsed.history : [],
      searchHistory: Array.isArray(parsed.searchHistory) ? parsed.searchHistory : [],
      watchLater: Array.isArray(parsed.watchLater) ? parsed.watchLater : [],
    };
  } catch {
    return defaultUserData();
  }
}

function writeUserData(userKey: string, data: OfflineUserData): void {
  try {
    window.localStorage.setItem(`${DATA_PREFIX}${userKey}`, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors
  }
}

function readCommentsMap(): Record<string, VideoCommentRecord[]> {
  try {
    const raw = window.localStorage.getItem(COMMENTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeCommentsMap(map: Record<string, VideoCommentRecord[]>): void {
  try {
    window.localStorage.setItem(COMMENTS_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

function extractDirectVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  try {
    const url = new URL(trimmed);
    const host = url.hostname.toLowerCase();
    if (host === 'youtu.be') {
      const id = url.pathname.replace(/^\/+/, '').split('/')[0];
      return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host.endsWith('youtube.com')) {
      const v = url.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const parts = url.pathname.split('/').filter(Boolean);
      if ((parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live') && parts[1]) {
        return /^[a-zA-Z0-9_-]{11}$/.test(parts[1]) ? parts[1] : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export const offlineStore = {
  getShorts(): YouTubeVideo[] {
    return VERIFIED_SHORTS_CATALOG;
  },

  async searchVideos(query: string, category: VideoCategory): Promise<YouTubeVideo[]> {
    const trimmed = query.trim();
    const directId = extractDirectVideoId(trimmed);
    if (directId) {
      const existing = VERIFIED_YOUTUBE_CATALOG.find((v) => v.id === directId);
      if (existing) return [existing];
      // Build immediate playable video record (with optional public oEmbed title lookup)
      let title = `YouTube Video (${directId})`;
      let author = 'YouTube';
      try {
        const res = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(
            `https://www.youtube.com/watch?v=${directId}`
          )}&format=json`
        );
        if (res.ok) {
          const meta = (await res.json()) as { title?: string; author_name?: string };
          if (meta.title) title = meta.title;
          if (meta.author_name) author = meta.author_name;
        }
      } catch {
        // Offline fallback keeps playable video ID
      }
      return [
        {
          id: directId,
          title,
          titleKm: title,
          description: '',
          descriptionKm: '',
          channelId: `UC_${directId}`,
          channelTitle: author,
          channelAvatarUrl: `https://i.ytimg.com/vi/${directId}/default.jpg`,
          uploadsPlaylistId: '',
          subscriberCount: '',
          thumbnailUrl: `https://i.ytimg.com/vi/${directId}/hqdefault.jpg`,
          publishedAt: new Date().toISOString(),
          duration: '',
          viewCount: 0,
          likeCount: 0,
          category: 'music',
          madeForKids: false,
          tags: [],
        },
      ];
    }

    const terms = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
    return VERIFIED_YOUTUBE_CATALOG.filter((video) => {
      if (category !== 'all' && video.category !== category) return false;
      if (terms.length === 0) return true;
      const haystack = [
        video.title,
        video.titleKm,
        video.description,
        video.descriptionKm,
        video.channelTitle,
        video.category,
        ...video.tags,
      ]
        .join(' ')
        .toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
  },

  getChannelUploads(channelId: string): YouTubeVideo[] {
    const matched = VERIFIED_YOUTUBE_CATALOG.filter((v) => v.channelId === channelId);
    return matched.length > 0 ? matched : VERIFIED_YOUTUBE_CATALOG.slice(0, 4);
  },

  getLocalState(userKey: string) {
    const data = readUserData(userKey);
    return {
      playlists: data.playlists,
      interactions: data.interactions,
      subscriptions: data.subscriptions,
      history: data.history,
      searchHistory: data.searchHistory,
      watchLater: data.watchLater,
    };
  },

  recordWatchHistory(userKey: string, video: YouTubeVideo): WatchHistoryRecord[] {
    const data = readUserData(userKey);
    const entry: WatchHistoryRecord = {
      id: makeId('wh'),
      videoId: video.id,
      title: video.title,
      channelId: video.channelId,
      channelTitle: video.channelTitle,
      thumbnailUrl: video.thumbnailUrl,
      duration: video.duration,
      watchedAt: new Date().toISOString(),
    };
    data.history = [entry, ...data.history.filter((h) => h.videoId !== video.id)].slice(0, 40);
    writeUserData(userKey, data);
    return data.history;
  },

  removeWatchHistoryItem(userKey: string, videoId: string): WatchHistoryRecord[] {
    const data = readUserData(userKey);
    data.history = data.history.filter((h) => h.videoId !== videoId);
    writeUserData(userKey, data);
    return data.history;
  },

  clearWatchHistory(userKey: string): void {
    const data = readUserData(userKey);
    data.history = [];
    writeUserData(userKey, data);
  },

  recordSearchHistory(userKey: string, query: string): SearchHistoryRecord[] {
    const clean = query.replace(/[\x00-\x1f\x7f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);
    const data = readUserData(userKey);
    if (!clean) return data.searchHistory;
    const normalized = clean.toLowerCase();
    const entry: SearchHistoryRecord = {
      id: makeId('sh'),
      query: clean,
      searchedAt: new Date().toISOString(),
    };
    data.searchHistory = [
      entry,
      ...data.searchHistory.filter((s) => s.query.toLowerCase() !== normalized),
    ].slice(0, 20);
    writeUserData(userKey, data);
    return data.searchHistory;
  },

  removeSearchHistoryItem(userKey: string, id: string): SearchHistoryRecord[] {
    const data = readUserData(userKey);
    data.searchHistory = data.searchHistory.filter((s) => s.id !== id);
    writeUserData(userKey, data);
    return data.searchHistory;
  },

  clearSearchHistory(userKey: string): void {
    const data = readUserData(userKey);
    data.searchHistory = [];
    writeUserData(userKey, data);
  },

  addToWatchLater(userKey: string, video: YouTubeVideo): WatchLaterRecord[] {
    const data = readUserData(userKey);
    const entry: WatchLaterRecord = {
      id: `${userKey}_${video.id}`,
      videoId: video.id,
      title: video.title,
      channelId: video.channelId,
      channelTitle: video.channelTitle,
      thumbnailUrl: video.thumbnailUrl,
      duration: video.duration,
      addedAt: new Date().toISOString(),
    };
    data.watchLater = [entry, ...data.watchLater.filter((w) => w.videoId !== video.id)].slice(
      0,
      100
    );
    writeUserData(userKey, data);
    return data.watchLater;
  },

  removeFromWatchLater(userKey: string, videoId: string): WatchLaterRecord[] {
    const data = readUserData(userKey);
    data.watchLater = data.watchLater.filter((w) => w.videoId !== videoId);
    writeUserData(userKey, data);
    return data.watchLater;
  },

  getComments(videoId: string): VideoCommentRecord[] {
    const map = readCommentsMap();
    return map[videoId] ?? [];
  },

  postComment(
    userKey: string,
    videoId: string,
    authorName: string,
    content: string
  ): VideoCommentRecord[] {
    const cleanContent = content.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim().slice(0, 600);
    const cleanAuthor = authorName.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 60) || 'You';
    const map = readCommentsMap();
    const list = map[videoId] ?? [];
    if (!cleanContent) return list;
    const entry: VideoCommentRecord = {
      id: makeId('cmt'),
      videoId,
      ownerId: userKey,
      authorName: cleanAuthor,
      content: cleanContent,
      createdAt: new Date().toISOString(),
    };
    map[videoId] = [entry, ...list].slice(0, 100);
    writeCommentsMap(map);
    return map[videoId];
  },

  deleteComment(userKey: string, commentId: string): VideoCommentRecord[] {
    const map = readCommentsMap();
    for (const videoId of Object.keys(map)) {
      const list = map[videoId] ?? [];
      const found = list.find((c) => c.id === commentId && c.ownerId === userKey);
      if (found) {
        map[videoId] = list.filter((c) => !(c.id === commentId && c.ownerId === userKey));
        writeCommentsMap(map);
        return map[videoId];
      }
    }
    return [];
  },

  saveInteraction(userKey: string, video: YouTubeVideo, rating: RatingState): VideoInteractionRecord {
    const data = readUserData(userKey);
    const record: VideoInteractionRecord = {
      id: `${userKey}_${video.id}`,
      ownerId: userKey,
      videoId: video.id,
      videoTitle: video.title,
      channelId: video.channelId,
      rating,
      updatedAt: new Date().toISOString(),
    };
    data.interactions[video.id] = record;
    writeUserData(userKey, data);
    return record;
  },

  saveSubscription(
    userKey: string,
    channel: {
      channelId: string;
      channelTitle: string;
      channelAvatarUrl: string;
      subscriberCount: string;
      uploadsPlaylistId: string;
    }
  ): SubscriptionRecord {
    const data = readUserData(userKey);
    const record: SubscriptionRecord = {
      id: `${userKey}_${channel.channelId}`,
      ownerId: userKey,
      channelId: channel.channelId,
      channelTitle: channel.channelTitle,
      channelAvatarUrl: channel.channelAvatarUrl,
      subscriberCount: channel.subscriberCount,
      uploadsPlaylistId: channel.uploadsPlaylistId,
      createdAt: new Date().toISOString(),
    };
    data.subscriptions = [
      record,
      ...data.subscriptions.filter((s) => s.channelId !== channel.channelId),
    ];
    writeUserData(userKey, data);
    return record;
  },

  removeSubscription(userKey: string, channelId: string): void {
    const data = readUserData(userKey);
    data.subscriptions = data.subscriptions.filter((s) => s.channelId !== channelId);
    writeUserData(userKey, data);
  },

  createPlaylist(
    userKey: string,
    input: {
      title: string;
      description: string;
      category: VideoCategory;
      coverImageUrl: string;
      isPublic: boolean;
    }
  ): PlaylistRecord {
    const data = readUserData(userKey);
    const now = new Date().toISOString();
    const pl: PlaylistRecord = {
      id: makeId('pl'),
      ownerId: userKey,
      title: input.title.trim().slice(0, 120),
      description: input.description.trim().slice(0, 500),
      category: input.category,
      coverImageUrl: input.coverImageUrl,
      isPublic: Boolean(input.isPublic),
      videoCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    data.playlists = [pl, ...data.playlists];
    data.playlistItems[pl.id] = [];
    writeUserData(userKey, data);
    return pl;
  },

  updatePlaylist(
    userKey: string,
    playlistId: string,
    input: {
      title: string;
      description: string;
      category: VideoCategory;
      coverImageUrl: string;
      isPublic: boolean;
    }
  ): PlaylistRecord {
    const data = readUserData(userKey);
    const now = new Date().toISOString();
    let updated: PlaylistRecord | null = null;
    data.playlists = data.playlists.map((pl) => {
      if (pl.id !== playlistId) return pl;
      updated = {
        ...pl,
        title: input.title.trim().slice(0, 120),
        description: input.description.trim().slice(0, 500),
        category: input.category,
        coverImageUrl: input.coverImageUrl,
        isPublic: Boolean(input.isPublic),
        updatedAt: now,
      };
      return updated;
    });
    writeUserData(userKey, data);
    if (!updated) throw new Error('Playlist not found.');
    return updated;
  },

  deletePlaylist(userKey: string, playlistId: string): void {
    const data = readUserData(userKey);
    data.playlists = data.playlists.filter((pl) => pl.id !== playlistId);
    delete data.playlistItems[playlistId];
    writeUserData(userKey, data);
  },

  getPlaylistItems(userKey: string, playlistId: string): PlaylistItemRecord[] {
    const data = readUserData(userKey);
    return data.playlistItems[playlistId] ?? [];
  },

  addPlaylistItem(
    userKey: string,
    playlistId: string,
    video: YouTubeVideo,
    notes: string
  ): { items: PlaylistItemRecord[]; videoCount: number } {
    const data = readUserData(userKey);
    const existing = data.playlistItems[playlistId] ?? [];
    const now = new Date().toISOString();
    const item: PlaylistItemRecord = {
      id: makeId('pli'),
      playlistId,
      ownerId: userKey,
      videoId: video.id,
      title: video.title,
      channelId: video.channelId,
      channelTitle: video.channelTitle,
      thumbnailUrl: video.thumbnailUrl,
      duration: video.duration,
      notes: notes.trim().slice(0, 500),
      createdAt: now,
      updatedAt: now,
    };
    const nextItems = [item, ...existing.filter((i) => i.videoId !== video.id)];
    data.playlistItems[playlistId] = nextItems;
    data.playlists = data.playlists.map((pl) =>
      pl.id === playlistId ? { ...pl, videoCount: nextItems.length, updatedAt: now } : pl
    );
    writeUserData(userKey, data);
    return { items: nextItems, videoCount: nextItems.length };
  },

  updatePlaylistItemNotes(userKey: string, playlistId: string, itemId: string, notes: string): void {
    const data = readUserData(userKey);
    const list = data.playlistItems[playlistId] ?? [];
    data.playlistItems[playlistId] = list.map((it) =>
      it.id === itemId ? { ...it, notes: notes.trim().slice(0, 500), updatedAt: new Date().toISOString() } : it
    );
    writeUserData(userKey, data);
  },

  removePlaylistItem(
    userKey: string,
    playlistId: string,
    itemId: string
  ): { ok: boolean; videoCount: number } {
    const data = readUserData(userKey);
    const list = (data.playlistItems[playlistId] ?? []).filter((it) => it.id !== itemId);
    data.playlistItems[playlistId] = list;
    data.playlists = data.playlists.map((pl) =>
      pl.id === playlistId
        ? { ...pl, videoCount: list.length, updatedAt: new Date().toISOString() }
        : pl
    );
    writeUserData(userKey, data);
    return { ok: true, videoCount: list.length };
  },
};
