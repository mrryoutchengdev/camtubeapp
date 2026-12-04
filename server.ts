import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apiKeyManager } from './src/server/apiKeyManager.ts';
import { handleYouTubeAudioStream } from './src/server/audioStream.ts';
import { normalizeSearchQuery, ytCache } from './src/server/cache.ts';
import { encryptToken } from './src/server/crypto.ts';
import { getOrCreateAppSecret, sqliteDb } from './src/server/db.ts';
import {
  captureSearchKeyword,
  getFeedKeywords,
  getFeedKeywordsConfig,
  pickRandomFeedKeywords,
} from './src/server/feedKeywords.ts';
import {
  geminiKeyManager,
  type GeminiFunctionDeclaration,
} from './src/server/geminiKeyManager.ts';
import { quotaManager } from './src/server/quota.ts';
import { telegramBot, type TelegramUpdate } from './src/server/telegramBot.ts';
import {
  fetchChannelUploadsViaDataApi,
  fetchPlaylistItemsViaDataApi,
  fetchVideosByIdsViaDataApi,
  searchVideosViaDataApi,
} from './src/server/youtubeDataApi.ts';
import {
  clearAutoFeedCache,
  enrichVideosWithRealChannelStats,
  extractYouTubeChannelId,
  extractYouTubeVideoId,
  fetchChannelFeed,
  fetchChannelFullLive,
  fetchLiveAutocompleteSuggestions,
  fetchPlaylistItemsLive,
  fetchVideoDimensions,
  fetchVideoViaOEmbed,
  getAutoFetchedShorts,
  getAutoFetchedYouTubeVideos,
  isRegularLongFormVideo,
  isUnderOneMinute,
  prioritizeHomeLongFormFeed,
  prioritizeLatestAndTrending,
  searchLivePublicYouTube,
  stripZeroWidth,
} from './src/server/youtubeFeeds.ts';
import type {
  PlaylistItemRecord,
  PlaylistRecord,
  RatingState,
  SearchHistoryRecord,
  SubscriptionRecord,
  VideoCategory,
  VideoCommentRecord,
  VideoInteractionRecord,
  VoiceAssistantAction,
  VoiceAssistantNavigationTarget,
  VoiceAssistantPlaybackAction,
  WatchHistoryRecord,
  WatchLaterRecord,
  YouTubeVideo,
} from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const UPLOADS_DIR =
  process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME
    ? path.join(os.tmpdir(), 'camtube-uploads')
    : path.resolve(__dirname, 'public', 'uploads');

const ALLOWED_CATEGORIES: VideoCategory[] = [
  'all',
  'khmer_songs',
  'karaoke',
  'music',
  'sports',
  'movies',
  'cartoons',
  'news',
  'gaming',
  'comedy',
  'cambodia',
  'tech',
  'live',
  'education',
  'kids',
];

const CATEGORY_DISCOVERY_QUERIES: Record<VideoCategory, string> = {
  all: 'ចម្រៀងខ្មែរថ្មីៗ ២០២៦ trending',
  khmer_songs: 'ចម្រៀងខ្មែរថ្មីៗ ពិរោះៗ ល្បីៗ Khmer popular song Official MV',
  karaoke: 'ខារ៉ាអូខេ ចម្រៀងខ្មែរ ភ្លេងសុទ្ធ Khmer Karaoke popular',
  music: 'New official music video MV 2026',
  sports: 'គុនខ្មែរ Kun Khmer football highlights 2026',
  movies: 'ភាពយន្ត និយាយខ្មែរ រឿងកុនខ្មែរ សម្រាយរឿង full movie',
  cartoons: 'តុក្កតា និយាយខ្មែរ cartoon animation full episodes',
  news: 'ព័ត៌មានកម្ពុជាថ្មីៗ Cambodia news today',
  gaming: 'Gaming trailer gameplay highlights 2026',
  comedy: 'កំប្លែងខ្មែរ Khmer comedy show 2026',
  cambodia: 'កម្ពុជា Cambodia travel Phnom Penh street food',
  tech: 'បច្ចេកវិទ្យា Tech smartphone review 2026',
  live: 'Lofi chill live radio 24/7',
  education: 'Programming web development tutorial Khmer',
  kids: 'Kids educational cartoon songs animation',
};

const CATEGORY_STRICT_QUERIES: Partial<Record<Exclude<VideoCategory, 'all'>, string[]>> = {
  khmer_songs: [
    'ចម្រៀងខ្មែរថ្មីៗ ពិរោះៗ ២០២៦ Official MV',
    'VannDa វណ្ណដា Hang Meas RHM Khmer song Official MV',
    'ចម្រៀងខ្មែរល្បីៗ ពេញនិយម Preap Sovath Meas Soksophea G-Devith',
    'ចម្រៀងខ្មែរមនោសញ្ចេតនា ពិរោះៗ Tena Town Sunday Production',
    'ចម្រៀងរាំវង់ កន្ទ្រឹម រាំក្បាច់ ខ្មែរ ពេញនិយម',
    'Khmer Oldies ស៊ីន ស៊ីសាមុត រស់ សេរីសុទ្ធា ចម្រៀងខ្មែរ',
  ],
  karaoke: [
    'ខារ៉ាអូខេ ចម្រៀងខ្មែរ ភ្លេងសុទ្ធ Khmer Karaoke',
    'ភ្លេងសុទ្ធ ខារ៉ាអូខេ ពិរោះៗ ពេញនិយម Khmer Karaoke',
    'Khmer Karaoke រាំវង់ ភ្លេងសុទ្ធ សម្លេងច្បាស់',
    'ខារ៉ាអូខេ ភ្លេងសុទ្ធ ស៊ីន ស៊ីសាមុត រស់ សេរីសុទ្ធា',
    'ចម្រៀងខារ៉ាអូខេខ្មែរ ថ្មីៗ Pleng Sot Karaoke',
    'Khmer Karaoke ភ្លេងសុទ្ធ មនោសញ្ចេតនា sing along',
  ],
  cartoons: [
    'តុក្កតា និយាយខ្មែរ full episode',
    'រឿងតុក្កតា និយាយខ្មែរ ពេញរឿង cartoon Khmer',
    'Tom and Jerry Doraemon Oggy cartoon full episode',
    'Cartoon animation episodes kids 3D full',
    'រឿងនិទានតុក្កតាខ្មែរ តុក្កតាភាសាខ្មែរ',
  ],
  movies: [
    'រឿងកុនខ្មែរ ភាពយន្ត និយាយខ្មែរ ពេញរឿង full movie',
    'សម្រាយរឿង ភាពយន្តល្បីៗ Khmer movie recap',
    'រឿងភាគខ្មែរ និយាយខ្មែរ ភាពយន្តថ្មីៗ Khmer dubbed movie',
    'Official movie trailer 2026 action film cinema',
    'Full action movie HD cinema dubbed Khmer',
  ],
};

function filterVideosForCategory(items: YouTubeVideo[], category: VideoCategory): YouTubeVideo[] {
  if (category === 'all' || items.length === 0) return items;

  const KARAOKE_RE =
    /(karaoke|ខារ៉ាអូខេ|ភ្លេងសុទ្ធ|pleng\s*sot|instrumental|sing\s*along|backing\s*track|beats?\s*only|lyrics?\s*karaoke|ការ៉ាអូខេ|ភ្លេង\s*សុទ្ធ)/i;
  const CARTOON_RE =
    /(cartoon|តុក្កតា|animation|animated|anime|tom\s*(and|&)\s*jerry|doraemon|oggy|looney|disney|pixar|mr\s*bean\s*animated|peppa|cocomelon|និទានរឿង|kids\s*episode|3d\s*short)/i;
  const MOVIE_RE =
    /(movie|film|cinema|trailer|ភាពយន្ត|រឿងកុន|រឿងភាគ|សម្រាយរឿង|ពេញរឿង|និយាយខ្មែរ|dubbed|recap|episode|drama|action\s*full|hollywood|korean\s*drama|chinese\s*drama|រឿង\s*ចិន|រឿង\s*ថៃ|រឿង\s*កូរ៉េ)/i;
  const NEWS_RE = /(fresh\s*news|voa\s*khmer|bbc\s*news|breaking\s*news|ព័ត៌មាន)/i;

  const textOf = (v: YouTubeVideo) =>
    stripZeroWidth(`${v.title} ${v.titleKm} ${v.channelTitle} ${v.description}`).toLowerCase();

  let filtered: YouTubeVideo[] = items;

  if (category === 'karaoke') {
    const strict = items.filter((v) => {
      const txt = textOf(v);
      return KARAOKE_RE.test(txt) && !CARTOON_RE.test(txt) && !NEWS_RE.test(txt);
    });
    filtered = strict.length >= 6 ? strict : items.filter((v) => !CARTOON_RE.test(textOf(v)) && !NEWS_RE.test(textOf(v)));
  } else if (category === 'khmer_songs') {
    const strict = items.filter((v) => {
      const txt = textOf(v);
      if (KARAOKE_RE.test(txt) || CARTOON_RE.test(txt) || NEWS_RE.test(txt)) return false;
      if (/(សម្រាយរឿង|full\s*movie|official\s*trailer|ភាពយន្ត|រឿងភាគ)/i.test(txt)) return false;
      return true;
    });
    filtered = strict.length >= 6 ? strict : items.filter((v) => !CARTOON_RE.test(textOf(v)) && !NEWS_RE.test(textOf(v)));
  } else if (category === 'cartoons') {
    const strict = items.filter((v) => {
      const txt = textOf(v);
      return CARTOON_RE.test(txt) && !KARAOKE_RE.test(txt) && !NEWS_RE.test(txt);
    });
    filtered = strict.length >= 6 ? strict : items.filter((v) => !KARAOKE_RE.test(textOf(v)) && !NEWS_RE.test(textOf(v)));
  } else if (category === 'movies') {
    const strict = items.filter((v) => {
      const txt = textOf(v);
      if (KARAOKE_RE.test(txt) || CARTOON_RE.test(txt) || NEWS_RE.test(txt)) return false;
      return MOVIE_RE.test(txt);
    });
    filtered = strict.length >= 6 ? strict : items.filter((v) => !KARAOKE_RE.test(textOf(v)) && !CARTOON_RE.test(textOf(v)) && !NEWS_RE.test(textOf(v)));
  }

  return filtered.map((v) => ({ ...v, category }));
}

try {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
} catch {
  // Ignore on read-only environments
}

// Auto-generate and persist application encryption & session secrets in SQLite on first run
getOrCreateAppSecret('token_encryption_key', 32);
getOrCreateAppSecret('session_signing_secret', 32);

function isAllowedCorsOrigin(origin: string): boolean {
  if (!origin) return false;
  if (
    origin === 'https://localhost' ||
    origin === 'http://localhost' ||
    origin === 'capacitor://localhost' ||
    origin === 'ionic://localhost' ||
    origin.startsWith('http://localhost:') ||
    origin.startsWith('https://localhost:') ||
    origin.startsWith('http://127.0.0.1:')
  ) {
    return true;
  }
  const configuredAppUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (configuredAppUrl && origin === configuredAppUrl) {
    return true;
  }
  try {
    const parsed = new URL(origin);
    if (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'camtubeapp.vercel.app' ||
        parsed.hostname === 'camtub.vercel.app' ||
        parsed.hostname.endsWith('.vercel.app') ||
        parsed.hostname.endsWith('.run.app'))
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function getClientRateKey(req: express.Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  const ip = typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : req.ip || 'local';
  return ip;
}

function extractValidatedUserKey(req: express.Request): string | null {
  const raw = req.headers['x-user-key'];
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^[a-zA-Z0-9_-]{4,128}$/.test(trimmed)) return null;
  return trimmed;
}

function sanitizeSafeUrl(url: unknown, maxLen = 500): string {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim().slice(0, maxLen);
  if (!trimmed) return '';
  if (
    trimmed.startsWith('/uploads/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://')
  ) {
    return trimmed;
  }
  return '';
}

function detectImageExtension(buffer: Buffer): { ext: string; mime: string } | null {
  if (buffer.length < 12) return null;
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return { ext: 'png', mime: 'image/png' };
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

function setNoCacheHeaders(res: express.Response): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
}

function shuffleInPlace<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

function mapPlaylistRow(row: Record<string, unknown>): PlaylistRecord {
  const cat = String(row.category || 'tech') as VideoCategory;
  return {
    id: String(row.id),
    ownerId: String(row.user_key),
    title: String(row.title),
    description: String(row.description || ''),
    category: ALLOWED_CATEGORIES.includes(cat) ? cat : 'tech',
    coverImageUrl: String(row.cover_image_url || ''),
    isPublic: Number(row.is_public) === 1,
    videoCount: Number(row.video_count || 0),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapPlaylistItemRow(row: Record<string, unknown>): PlaylistItemRecord {
  return {
    id: String(row.id),
    playlistId: String(row.playlist_id),
    ownerId: String(row.user_key),
    videoId: String(row.video_id),
    title: String(row.title),
    channelId: String(row.channel_id),
    channelTitle: String(row.channel_title),
    thumbnailUrl: String(row.thumbnail_url),
    duration: String(row.duration || ''),
    notes: String(row.notes || ''),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapHistoryRow(row: Record<string, unknown>): WatchHistoryRecord {
  return {
    id: String(row.id),
    videoId: String(row.video_id),
    title: String(row.title),
    channelId: String(row.channel_id),
    channelTitle: String(row.channel_title),
    thumbnailUrl: String(row.thumbnail_url),
    duration: String(row.duration || ''),
    watchedAt: String(row.watched_at),
  };
}

function getWatchHistoryForUser(userKey: string): WatchHistoryRecord[] {
  const rows = sqliteDb
    .prepare(
      `SELECT id, video_id, title, channel_id, channel_title, thumbnail_url, duration, watched_at
       FROM watch_history
       WHERE user_key = ?
       ORDER BY watched_at DESC
       LIMIT 30`
    )
    .all(userKey) as Record<string, unknown>[];
  return rows.map(mapHistoryRow);
}

function getSearchHistoryForUser(userKey: string): SearchHistoryRecord[] {
  const rows = sqliteDb
    .prepare(
      `SELECT id, query, searched_at
       FROM search_history
       WHERE user_key = ?
       ORDER BY searched_at DESC
       LIMIT 15`
    )
    .all(userKey) as Record<string, unknown>[];
  return rows.map((row) => ({
    id: String(row.id),
    query: String(row.query),
    searchedAt: String(row.searched_at),
  }));
}

function getWatchLaterForUser(userKey: string): WatchLaterRecord[] {
  const rows = sqliteDb
    .prepare(
      `SELECT video_id, title, channel_id, channel_title, thumbnail_url, duration, added_at
       FROM watch_later
       WHERE user_key = ?
       ORDER BY added_at DESC
       LIMIT 100`
    )
    .all(userKey) as Record<string, unknown>[];
  return rows.map((row) => ({
    id: `${userKey}_${String(row.video_id)}`,
    videoId: String(row.video_id),
    title: String(row.title),
    channelId: String(row.channel_id),
    channelTitle: String(row.channel_title),
    thumbnailUrl: String(row.thumbnail_url),
    duration: String(row.duration || ''),
    addedAt: String(row.added_at),
  }));
}

function getCommentsForVideo(videoId: string): VideoCommentRecord[] {
  const rows = sqliteDb
    .prepare(
      `SELECT id, video_id, user_key, author_name, content, created_at
       FROM video_comments
       WHERE video_id = ?
       ORDER BY created_at DESC
       LIMIT 100`
    )
    .all(videoId) as Record<string, unknown>[];
  return rows.map((row) => ({
    id: String(row.id),
    videoId: String(row.video_id),
    ownerId: String(row.user_key),
    authorName: String(row.author_name),
    content: String(row.content),
    createdAt: String(row.created_at),
  }));
}

export function createApiApp(): express.Express {
  const app = express();
  app.set('trust proxy', 1);

  // Security headers + CORS support for Capacitor Android APK & hosted web origins
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
    if (origin && isAllowedCorsOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, PATCH, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Range, x-user-key, x-youtube-access-token, Cache-Control, Pragma'
      );
      res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges, Content-Length');
      res.setHeader('Access-Control-Max-Age', '86400');
    }

    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }

    next();
  });

  app.use(express.json({ limit: '4mb' }));
  app.use('/uploads', express.static(UPLOADS_DIR, { maxAge: '7d', index: false }));

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    const pool = apiKeyManager.getPoolStats();
    const geminiStats = geminiKeyManager.getPoolStats();
    setNoCacheHeaders(res);
    res.json({
      ok: true,
      service: 'camtube-api-gateway',
      storage: 'sqlite',
      youtubeSource: pool.active > 0 ? 'youtube-data-api-v3-pool' : 'live-youtube-rss-search',
      geminiKeyPriority: {
        primaryEnvConfigured: geminiStats.primaryEnvConfigured,
        activeSource: geminiStats.activeSource,
        activeKeys: geminiStats.active,
        totalKeys: geminiStats.total,
        totalDailyRequests: geminiStats.totalDailyRequests,
        usageDate: geminiStats.usageDate,
      },
      telegramBotConfigured: telegramBot.isConfigured(),
    });
  });

  // Safe masked-only Gemini multi-key pool status (never exposes raw API keys)
  app.get('/api/ai/keys/status', (_req, res) => {
    setNoCacheHeaders(res);
    const stats = geminiKeyManager.getPoolStats();
    const keys = geminiKeyManager.listApiKeys().map((k) => ({
      id: k.id,
      source: k.source,
      priority: k.priority,
      label: k.label,
      maskedKey: k.maskedKey,
      status: k.status,
      dailyRequestCount: k.dailyRequestCount,
      dailyUsageDate: k.dailyUsageDate,
      requestCount: k.requestCount,
      errorCount: k.errorCount,
      lastUsedAt: k.lastUsedAt,
    }));
    res.json({ ok: true, stats, keys });
  });

  // Real-time Khmer AI Voice Assistant ("ជំនួយការសំឡេង AI") with Gemini Function Calling
  const CAMTUBE_VOICE_TOOLS: GeminiFunctionDeclaration[] = [
    {
      name: 'search_content',
      description:
        'Search CamTube for videos, Khmer songs, movies, cartoons, karaoke, news, or channels. Use whenever the user asks to search, find, look up, watch, or play a specific song, movie, topic, or channel.',
      parameters: {
        type: 'OBJECT',
        properties: {
          query: {
            type: 'STRING',
            description:
              'Clean search keywords in Khmer or English (e.g. "VannDa", "រឿងខ្មែរ", "តុក្កតា និយាយខ្មែរ", "Hang Meas").',
          },
          autoPlayTopResult: {
            type: 'BOOLEAN',
            description:
              'Set true if the user asked to directly play/open/listen to a specific video or song immediately; false if they want to browse search results.',
          },
        },
        required: ['query'],
      },
    },
    {
      name: 'control_media_playback',
      description:
        'Control CamTube video/music playback: play or resume current video, pause playback, stop and close the player, skip to next or previous video, or play a numbered/named video currently visible on screen.',
      parameters: {
        type: 'OBJECT',
        properties: {
          action: {
            type: 'STRING',
            description: 'Media playback command to execute.',
            enum: ['play', 'resume', 'pause', 'stop', 'next', 'previous', 'play_video'],
          },
          videoIndex: {
            type: 'INTEGER',
            description:
              '1-based index of a visible video on screen when action is "play_video" (e.g. 1 for first video, 2 for second).',
          },
          videoTitleHint: {
            type: 'STRING',
            description:
              'Optional title or keyword hint of a visible video to play when action is "play_video".',
          },
        },
        required: ['action'],
      },
    },
    {
      name: 'navigate_app',
      description:
        'Navigate between sections of the CamTube app: home feed, shorts, subscriptions, playlists, settings/profile ("you"), or go back.',
      parameters: {
        type: 'OBJECT',
        properties: {
          destination: {
            type: 'STRING',
            description: 'Target CamTube tab or screen.',
            enum: ['home', 'shorts', 'subscriptions', 'playlists', 'settings', 'library', 'back'],
          },
        },
        required: ['destination'],
      },
    },
  ];

  const VALID_NAV_TARGETS = new Set<VoiceAssistantNavigationTarget>([
    'home',
    'shorts',
    'subscriptions',
    'playlists',
    'settings',
    'library',
    'back',
  ]);
  const VALID_PLAYBACK_ACTIONS = new Set<VoiceAssistantPlaybackAction>([
    'play',
    'resume',
    'pause',
    'stop',
    'next',
    'previous',
    'play_video',
  ]);

  app.post('/api/ai/voice-assistant', async (req, res) => {
    setNoCacheHeaders(res);
    const body = (req.body || {}) as {
      transcript?: unknown;
      lang?: unknown;
      history?: unknown;
      appContext?: unknown;
    };
    const rawTranscript =
      typeof body.transcript === 'string' ? body.transcript.normalize('NFC').trim() : '';
    if (!rawTranscript || rawTranscript.length > 600) {
      return res.status(400).json({
        ok: false,
        error: 'Transcript must be a non-empty string under 600 characters.',
        errorKm: 'សូមនិយាយ ឬវាយសំណួរឱ្យបានត្រឹមត្រូវ (មិនលើស ៦០០ តួអក្សរ)។',
      });
    }

    const inputLang: 'km' | 'en' = body.lang === 'en' ? 'en' : 'km';
    const rawHistory = Array.isArray(body.history) ? body.history : [];
    const safeHistory: Array<{ role: 'user' | 'model'; text: string }> = [];
    for (const item of rawHistory.slice(-10)) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as { role?: unknown; text?: unknown };
      const text = typeof entry.text === 'string' ? entry.text.normalize('NFC').trim() : '';
      if (!text) continue;
      safeHistory.push({
        role: entry.role === 'assistant' || entry.role === 'model' ? 'model' : 'user',
        text: text.slice(0, 400),
      });
    }

    // Build compact live CamTube screen context so Gemini can reference playing/visible videos
    const ctxObj =
      body.appContext && typeof body.appContext === 'object'
        ? (body.appContext as {
            activeTab?: unknown;
            activeChannelTitle?: unknown;
            activeVideoTitle?: unknown;
            isVideoPlaying?: unknown;
            isPlayerMinimized?: unknown;
            visibleVideoTitles?: unknown;
          })
        : null;

    const contextLines: string[] = [];
    if (ctxObj) {
      if (typeof ctxObj.activeTab === 'string' && ctxObj.activeTab.trim()) {
        contextLines.push(`Current CamTube tab: ${ctxObj.activeTab.trim().slice(0, 40)}`);
      }
      if (typeof ctxObj.activeChannelTitle === 'string' && ctxObj.activeChannelTitle.trim()) {
        contextLines.push(`Viewing channel: ${ctxObj.activeChannelTitle.trim().slice(0, 80)}`);
      }
      if (typeof ctxObj.activeVideoTitle === 'string' && ctxObj.activeVideoTitle.trim()) {
        const playState = ctxObj.isVideoPlaying ? 'playing' : 'paused';
        contextLines.push(
          `Active video in player (${playState}): "${ctxObj.activeVideoTitle.trim().slice(0, 100)}"`
        );
      } else {
        contextLines.push('Active video in player: none');
      }
      if (Array.isArray(ctxObj.visibleVideoTitles) && ctxObj.visibleVideoTitles.length > 0) {
        const numbered = ctxObj.visibleVideoTitles
          .slice(0, 5)
          .map((t, i) => `${i + 1}. ${String(t).trim().slice(0, 80)}`)
          .join(' | ');
        contextLines.push(`Top visible videos on screen: ${numbered}`);
      }
    }

    const systemInstruction = [
      'អ្នកគឺជា "ជំនួយការសំឡេង AI" ដ៏រួសរាយ គួរសម និងឆ្លាតវៃសម្រាប់កម្មវិធីវីដេអូ CamTube។',
      'ច្បាប់សំខាន់ៗ:',
      '1. ត្រូវឆ្លើយតបជាភាសាខ្មែរ (អក្សរខ្មែរ) តែមួយគត់ ដោយធម្មជាតិ គួរសម (ប្រើពាក្យ "បាទ/ចាស", "សូមអរគុណ", "អូខេ") ខ្លី និងច្បាស់លាស់ (ត្រឹម ១ ទៅ ២ ប្រយោគខ្លីៗ ងាយស្រួលអានជាសំឡេង TTS) ទោះអ្នកប្រើប្រាស់និយាយខ្មែរ ឬអង់គ្លេសក៏ដោយ។',
      '2. ប្រើប្រាស់ Function Calls ដោយស្វ័យប្រវត្តិនៅពេលអ្នកប្រើប្រាស់បញ្ជា:',
      '   - ហៅ `search_content` នៅពេលសុំស្វែងរក រកមើល ឬបើកចម្រៀង ភាពយន្ត តុក្កតា ខារ៉ាអូខេ ឬឆានែល (ដាក់ autoPlayTopResult=true បើសុំឱ្យចាក់ភ្លាមៗ)។',
      '   - ហៅ `control_media_playback` នៅពេលសុំចាក់ (play/resume), ផ្អាក (pause), បញ្ឈប់/បិទវីដេអូ (stop), ប្តូរទៅវីដេអូបន្ទាប់ (next), ត្រឡប់វីដេអូមុន (previous), ឬចាក់វីដេអូលេខរៀងណាមួយលើអេក្រង់ (play_video)។',
      '   - ហៅ `navigate_app` នៅពេលសុំបើកទំព័រដើម (home), វីដេអូខ្លី (shorts), ការជាវ (subscriptions), បញ្ជីចាក់ (playlists), ការកំណត់/អ្នក (settings/library), ឬត្រឡប់ក្រោយ (back)។',
      '3. រាល់ពេលហៅ Function រួច ត្រូវនិយាយបញ្ជាក់ខ្លីៗយ៉ាងគួរសមជាភាសាខ្មែរ (ឧ. "បាទ អូខេ ខ្ញុំបានផ្អាកវីដេអូជូនអ្នកហើយ។" ឬ "ចាស ខ្ញុំកំពុងបើកទំព័រការកំណត់ជូនអ្នកឥឡូវនេះ។")។',
      '4. រក្សាការសន្ទនាឱ្យមានភាពជាប់លាប់តាមបរិបទមុនៗ ហើយកុំប្រើ Markdown (*, #, bullet points, backticks) ដើម្បីឱ្យសំឡេង TTS អានឮធម្មជាតិ។',
    ].join('\n');

    const promptWithContext = [
      `[Input speech language: ${inputLang === 'km' ? 'km-KH' : 'en-US'}]`,
      contextLines.length > 0 ? `[CamTube App State]\n${contextLines.join('\n')}` : '',
      `User said: ${rawTranscript}`,
    ]
      .filter(Boolean)
      .join('\n');

    const aiResult = await geminiKeyManager.generateWithTools(promptWithContext, {
      model: 'gemini-4-hydrogen',
      systemInstruction,
      history: safeHistory,
      functionDeclarations: CAMTUBE_VOICE_TOOLS,
      thinkingLevel: 'LOW',
      timeoutMs: 15000,
      buildToolResponse: (call) => ({
        status: 'executed_on_camtube',
        functionName: call.name,
        arguments: call.args,
      }),
    });

    if (!aiResult.ok) {
      if (aiResult.reason === 'no_keys') {
        return res.status(503).json({
          ok: false,
          reason: 'no_keys',
          error: 'Gemini AI API key is not configured on the server.',
          errorKm: 'មិនទាន់មាន Gemini API Key នៅលើម៉ាស៊ីនមេទេ។ សូមកំណត់ GEMINI_API_KEY។',
        });
      }
      if (aiResult.reason === 'all_exhausted') {
        return res.status(429).json({
          ok: false,
          reason: 'all_exhausted',
          error:
            'All configured Gemini API keys reached their quota limit. Please try again shortly or reset quota.',
          errorKm: 'Gemini API Keys ទាំងអស់បានដល់កម្រិតកំណត់ (Quota) ហើយ។ សូមរង់ចាំបន្តិច ឬ Reset Quota។',
          attempts: aiResult.attempts,
        });
      }
      return res.status(502).json({
        ok: false,
        reason: aiResult.reason,
        error: aiResult.lastMessage || 'Unable to reach Gemini AI service right now.',
        errorKm: 'មិនអាចភ្ជាប់ទៅសេវាកម្ម Gemini AI បានទេនៅពេលនេះ។ សូមសាកល្បងម្តងទៀត។',
        attempts: aiResult.attempts,
      });
    }

    // Validate & normalize autonomous function calls emitted by Gemini
    const actions: VoiceAssistantAction[] = [];
    let primarySearchQuery = '';

    for (const fc of aiResult.data.functionCalls) {
      if (fc.name === 'search_content') {
        const query =
          typeof fc.args.query === 'string' ? fc.args.query.normalize('NFC').trim().slice(0, 120) : '';
        if (query) {
          const autoPlayTopResult = Boolean(fc.args.autoPlayTopResult);
          actions.push({ type: 'search_content', query, autoPlayTopResult });
          if (!primarySearchQuery) primarySearchQuery = query;
        }
      } else if (fc.name === 'control_media_playback') {
        const rawAction = String(fc.args.action || '').trim().toLowerCase() as VoiceAssistantPlaybackAction;
        if (VALID_PLAYBACK_ACTIONS.has(rawAction)) {
          const videoIndex =
            typeof fc.args.videoIndex === 'number' && Number.isFinite(fc.args.videoIndex)
              ? Math.max(1, Math.min(20, Math.floor(fc.args.videoIndex)))
              : undefined;
          const videoTitleHint =
            typeof fc.args.videoTitleHint === 'string' && fc.args.videoTitleHint.trim()
              ? fc.args.videoTitleHint.normalize('NFC').trim().slice(0, 120)
              : undefined;
          actions.push({
            type: 'control_media_playback',
            action: rawAction,
            videoIndex,
            videoTitleHint,
          });
        }
      } else if (fc.name === 'navigate_app') {
        const rawDest = String(fc.args.destination || '').trim().toLowerCase() as VoiceAssistantNavigationTarget;
        if (VALID_NAV_TARGETS.has(rawDest)) {
          actions.push({
            type: 'navigate_app',
            destination: rawDest,
          });
        }
      }
    }

    let replyKhmer = (aiResult.data.text || '')
      .replace(/[*#`_]+/g, '')
      .normalize('NFC')
      .trim()
      .slice(0, 480);

    // If Gemini executed a tool call cleanly without emitting follow-up confirmation text,
    // compose a concise polite Khmer verbal confirmation matching the executed action.
    if (!replyKhmer && actions.length > 0) {
      const first = actions[0];
      if (first.type === 'search_content') {
        replyKhmer = first.autoPlayTopResult
          ? `បាទ អូខេ ខ្ញុំកំពុងស្វែងរក និងចាក់ «${first.query}» ជូនអ្នកឥឡូវនេះ។`
          : `បាទ អូខេ ខ្ញុំកំពុងស្វែងរក «${first.query}» ជូនអ្នកឥឡូវនេះ។`;
      } else if (first.type === 'control_media_playback') {
        const map: Record<VoiceAssistantPlaybackAction, string> = {
          play: 'បាទ ខ្ញុំបានចាក់វីដេអូជូនអ្នកហើយ។',
          resume: 'បាទ ខ្ញុំបានបន្តចាក់វីដេអូជូនអ្នកហើយ។',
          pause: 'បាទ ខ្ញុំបានផ្អាកវីដេអូជូនអ្នកហើយ។',
          stop: 'បាទ ខ្ញុំបានបញ្ឈប់ និងបិទវីដេអូជូនអ្នកហើយ។',
          next: 'បាទ ខ្ញុំកំពុងប្តូរទៅវីដេអូបន្ទាប់ជូនអ្នក។',
          previous: 'បាទ ខ្ញុំកំពុងត្រឡប់ទៅវីដេអូមុនជូនអ្នក។',
          play_video: 'បាទ អូខេ ខ្ញុំកំពុងបើកចាក់វីដេអូជូនអ្នកឥឡូវនេះ។',
        };
        replyKhmer = map[first.action];
      } else if (first.type === 'navigate_app') {
        const navMap: Record<VoiceAssistantNavigationTarget, string> = {
          home: 'បាទ ខ្ញុំបាននាំអ្នកត្រឡប់ទៅទំព័រដើមហើយ។',
          shorts: 'បាទ ខ្ញុំកំពុងបើកទំព័រវីដេអូខ្លីជូនអ្នក។',
          subscriptions: 'បាទ ខ្ញុំកំពុងបើកទំព័រការជាវជូនអ្នក។',
          playlists: 'បាទ ខ្ញុំកំពុងបើកបញ្ជីចាក់ជូនអ្នក។',
          settings: 'បាទ ខ្ញុំកំពុងបើកការកំណត់កម្មវិធីជូនអ្នក។',
          library: 'បាទ ខ្ញុំកំពុងបើកបណ្ណាល័យរបស់អ្នកជូន។',
          back: 'បាទ ខ្ញុំបានត្រឡប់ទៅទំព័រមុនជូនអ្នកហើយ។',
        };
        replyKhmer = navMap[first.destination];
      }
    }

    if (!replyKhmer) {
      return res.status(502).json({
        ok: false,
        reason: 'empty_response',
        error: 'Gemini returned an empty response.',
        errorKm: 'AI មិនបានបញ្ជូនចម្លើយមកទេ។ សូមសាកល្បងម្តងទៀត។',
      });
    }

    return res.json({
      ok: true,
      replyKhmer,
      searchQuery: primarySearchQuery || undefined,
      actions,
      keySource: aiResult.source,
      attempts: aiResult.attempts,
    });
  });

  // Server-side Khmer TTS fallback via Gemini TTS (used automatically when browser has no native km-KH voice)
  app.post('/api/ai/tts', async (req, res) => {
    setNoCacheHeaders(res);
    const body = (req.body || {}) as { text?: unknown };
    const text = typeof body.text === 'string' ? body.text.normalize('NFC').trim() : '';
    if (!text || text.length > 480) {
      return res.status(400).json({ ok: false, error: 'Text must be 1 to 480 characters.' });
    }

    const ttsResult = await geminiKeyManager.generateSpeechWav(text);
    if (!ttsResult.ok) {
      const status = ttsResult.reason === 'all_exhausted' ? 429 : ttsResult.reason === 'no_keys' ? 503 : 502;
      return res.status(status).json({
        ok: false,
        reason: ttsResult.reason,
        error: ttsResult.lastMessage || 'TTS generation unavailable.',
      });
    }

    res.setHeader('Content-Type', ttsResult.data.mimeType);
    res.setHeader('Content-Length', String(ttsResult.data.wavBuffer.length));
    return res.send(ttsResult.data.wavBuffer);
  });

  // Server-side AI Voice Intent resolver (strictly prioritizes process.env.GEMINI_API_KEY first)
  app.post('/api/ai/voice-intent', async (req, res) => {
    setNoCacheHeaders(res);
    const body = (req.body || {}) as { transcript?: unknown; lang?: unknown };
    const rawTranscript = typeof body.transcript === 'string' ? body.transcript.normalize('NFC').trim() : '';
    if (!rawTranscript || rawTranscript.length > 300) {
      return res.status(400).json({ error: 'Transcript must be a non-empty string under 300 characters.' });
    }

    const lang: 'km' | 'en' = body.lang === 'en' ? 'en' : 'km';
    const hasKhmerChars = /[\u1780-\u17FF]/.test(rawTranscript);
    const hasLatinChars = /[a-zA-Z]/.test(rawTranscript);
    const replyInKhmer = hasKhmerChars || (lang === 'km' && !hasLatinChars);

    const fallbackResponse = {
      searchQuery: rawTranscript,
      spokenReply: replyInKhmer
        ? `បាទ អូខេ ${rawTranscript}រៀបចំរួចហើយ`
        : `Okay, ${rawTranscript} is ready`,
      replyLang: replyInKhmer ? 'km-KH' : 'en-US',
      source: 'local_fallback' as const,
    };

    if (!geminiKeyManager.hasActiveKeys()) {
      return res.json(fallbackResponse);
    }

    const aiResult = await geminiKeyManager.generateText(
      `User voice transcript: "${rawTranscript}"\nPreferred UI language: ${lang}\nReturn strict JSON: {"searchQuery": string, "spokenReply": string, "replyLang": "km-KH" | "en-US"}`,
      {
        model: 'gemini-4-hydrogen',
        systemInstruction:
          'You are a concise voice search assistant for CamTube. Extract the clean video search query from the user speech and write a short polite confirmation reply in the same language (Khmer e.g. "បាទ អូខេ រឿងខ្មែររៀបចំរួចហើយ" or English e.g. "Okay, Khmer movies are ready"). Return valid JSON only.',
        thinkingLevel: 'LOW',
        responseMimeType: 'application/json',
        timeoutMs: 8000,
      }
    );

    if (!aiResult.ok || !aiResult.data) {
      return res.json(fallbackResponse);
    }

    try {
      const parsed = JSON.parse(aiResult.data) as {
        searchQuery?: unknown;
        spokenReply?: unknown;
        replyLang?: unknown;
      };
      const cleanQuery =
        typeof parsed.searchQuery === 'string' && parsed.searchQuery.trim()
          ? parsed.searchQuery.normalize('NFC').trim().slice(0, 120)
          : fallbackResponse.searchQuery;
      const cleanReply =
        typeof parsed.spokenReply === 'string' && parsed.spokenReply.trim()
          ? parsed.spokenReply.normalize('NFC').trim().slice(0, 180)
          : fallbackResponse.spokenReply;
      const cleanReplyLang =
        parsed.replyLang === 'km-KH' || parsed.replyLang === 'en-US'
          ? parsed.replyLang
          : fallbackResponse.replyLang;

      return res.json({
        searchQuery: cleanQuery,
        spokenReply: cleanReply,
        replyLang: cleanReplyLang,
        source: aiResult.source,
      });
    } catch {
      return res.json(fallbackResponse);
    }
  });

  // Dynamic JSON Feed Keywords endpoints (sync & automatic search keyword collection)
  app.get('/api/feed-keywords', (_req, res) => {
    setNoCacheHeaders(res);
    res.json(getFeedKeywordsConfig());
  });

  app.post('/api/feed-keywords/capture', (req, res) => {
    setNoCacheHeaders(res);
    const rawQuery = (req.body as { query?: unknown })?.query;
    if (typeof rawQuery !== 'string') {
      return res.status(400).json({ error: 'Query must be a string.' });
    }
    const result = captureSearchKeyword(rawQuery);
    return res.json({
      ok: true,
      added: result.added,
      keyword: result.keyword,
      total: result.keywords.length,
      keywords: result.keywords,
    });
  });

  // Optional Verified Telegram Webhook Endpoint (for TELEGRAM_MODE=webhook)
  app.post('/api/telegram/webhook', async (req, res) => {
    if (!telegramBot.isConfigured()) {
      return res.status(503).json({ ok: false, error: 'Telegram bot not configured.' });
    }
    const secretHeader = req.headers['x-telegram-bot-api-secret-token'];
    const tokenValue = typeof secretHeader === 'string' ? secretHeader : undefined;
    if (!telegramBot.verifyWebhookSecret(tokenValue)) {
      return res.status(403).json({ ok: false, error: 'Forbidden' });
    }
    try {
      await telegramBot.processUpdate(req.body as TelegramUpdate);
      return res.json({ ok: true });
    } catch (err) {
      console.error('[TelegramWebhook] Processing error:', err);
      return res.status(500).json({ ok: false });
    }
  });

  // Real-Time Autocomplete & Instant Video Matches (works from 1 character, full Khmer + international Unicode)
  app.get('/api/youtube/suggest', async (req, res) => {
    setNoCacheHeaders(res);
    const rawQ = typeof req.query.q === 'string' ? req.query.q : '';
    const cleanQ = rawQ.normalize('NFC').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 100);
    if (!cleanQ) {
      return res.json({ query: '', suggestions: [], videos: [] });
    }

    const lowerQ = stripZeroWidth(cleanQ).toLowerCase();
    const cacheKey = `yt:instant:v2:${lowerQ}`;
    const cached = ytCache.get<{ suggestions: string[]; videos: YouTubeVideo[] }>(cacheKey);
    if (cached) {
      return res.json({ query: cleanQ, ...cached.value });
    }

    try {
      const localKeywords = getFeedKeywords();
      const kwStartsWith = localKeywords.filter((k) =>
        stripZeroWidth(k).toLowerCase().startsWith(lowerQ)
      );
      const kwContains = localKeywords.filter(
        (k) =>
          !stripZeroWidth(k).toLowerCase().startsWith(lowerQ) &&
          stripZeroWidth(k).toLowerCase().includes(lowerQ)
      );

      const [remoteSuggestions, rssPool] = await Promise.all([
        fetchLiveAutocompleteSuggestions(cleanQ).catch(() => [] as string[]),
        getAutoFetchedYouTubeVideos('all').catch(() => ({
          items: [] as YouTubeVideo[],
          fromLiveFeeds: false,
        })),
      ]);

      const suggestionSet = new Set<string>();
      const suggestions: string[] = [];
      for (const s of [...remoteSuggestions, ...kwStartsWith, ...kwContains]) {
        const norm = s.normalize('NFC').trim();
        if (!norm) continue;
        const key = stripZeroWidth(norm).toLowerCase();
        if (!suggestionSet.has(key)) {
          suggestionSet.add(key);
          suggestions.push(norm);
        }
        if (suggestions.length >= 10) break;
      }

      // Match cached/RSS videos starting with or containing the typed prefix (ZWSP-safe Khmer Unicode)
      const matchScore = (v: YouTubeVideo): number => {
        const t1 = stripZeroWidth(v.titleKm || v.title).toLowerCase();
        const ch = stripZeroWidth(v.channelTitle).toLowerCase();
        if (t1.startsWith(lowerQ)) return 3;
        if (t1.includes(lowerQ)) return 2;
        if (ch.startsWith(lowerQ) || ch.includes(lowerQ)) return 1;
        return 0;
      };

      const matchedVideos = rssPool.items
        .map((v) => ({ v, score: matchScore(v) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .map((x) => x.v)
        .slice(0, 8);

      // If fewer than 6 instant matches locally, run a fast Innertube live search using the query or top suggestion
      if (matchedVideos.length < 6) {
        const liveTerm = suggestions[0] || cleanQ;
        const liveMatches = await searchLivePublicYouTube(liveTerm, 'all', 'videos', {
          sort: 'relevance',
          page: 1,
          targetCount: 18,
        }).catch(() => [] as YouTubeVideo[]);

        const seen = new Set(matchedVideos.map((v) => v.id));
        const prioritizedLive = [...liveMatches].sort((a, b) => matchScore(b) - matchScore(a));
        for (const v of prioritizedLive) {
          if (!seen.has(v.id)) {
            seen.add(v.id);
            matchedVideos.push(v);
          }
          if (matchedVideos.length >= 8) break;
        }
      }

      const payload = { suggestions, videos: matchedVideos.slice(0, 8) };
      if (suggestions.length > 0 || matchedVideos.length > 0) {
        ytCache.set(cacheKey, payload, 3 * 60, 0);
      }
      return res.json({ query: cleanQ, ...payload });
    } catch {
      return res.json({ query: cleanQ, suggestions: [], videos: [] });
    }
  });

  // Native Video Aspect Ratio / Orientation Metadata (Landscape vs Vertical)
  app.get('/api/youtube/meta/:videoId', async (req, res) => {
    setNoCacheHeaders(res);
    const videoId = req.params.videoId?.trim() || '';
    if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
      return res.status(400).json({ error: 'Invalid videoId.' });
    }
    try {
      const dims = await fetchVideoDimensions(videoId);
      return res.json({ videoId, ...dims });
    } catch {
      return res.json({
        videoId,
        width: 16,
        height: 9,
        aspectRatio: 16 / 9,
        isVertical: false,
      });
    }
  });

  // Direct HTML5 Audio Stream Proxy (audio/mp4 AAC with RFC 7233 HTTP Range support for lock-screen playback)
  app.options('/api/youtube/audio/:videoId', (req, res) => {
    void handleYouTubeAudioStream(req, res);
  });
  app.head('/api/youtube/audio/:videoId', (req, res) => {
    void handleYouTubeAudioStream(req, res);
  });
  app.get('/api/youtube/audio/:videoId', (req, res) => {
    void handleYouTubeAudioStream(req, res);
  });

  // Live YouTube Shorts Feed (Mixed All-Category ចម្រុះ, strictly < 60 seconds, Continuous Infinite Stream)
  app.get('/api/youtube/shorts', async (req, res) => {
    setNoCacheHeaders(res);
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const rawPage = Number.parseInt(typeof req.query.page === 'string' ? req.query.page : '1', 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? Math.min(200, rawPage) : 1;
    const rawExclude = typeof req.query.exclude === 'string' ? req.query.exclude : '';
    const excludeIds = rawExclude
      .split(',')
      .map((s) => s.trim())
      .filter((id) => /^[a-zA-Z0-9_-]{6,32}$/.test(id))
      .slice(0, 300);

    try {
      const result = await getAutoFetchedShorts({ forceRefresh, page, excludeIds });
      return res.json(result);
    } catch {
      return res.status(500).json({ error: 'Failed loading Shorts feed.' });
    }
  });

  // Paginated Related / Up Next Videos for Watch Page Infinite Scroll & 24/7 Continuous Auto-Play
  app.get('/api/youtube/related', async (req, res) => {
    setNoCacheHeaders(res);
    const videoId = typeof req.query.videoId === 'string' ? req.query.videoId.trim().slice(0, 32) : '';
    const rawTitle = typeof req.query.title === 'string' ? req.query.title.normalize('NFC').trim().slice(0, 140) : '';
    const rawCategory = typeof req.query.category === 'string' ? req.query.category : 'all';
    const category: VideoCategory = ALLOWED_CATEGORIES.includes(rawCategory as VideoCategory)
      ? (rawCategory as VideoCategory)
      : 'all';
    const rawPage = Number.parseInt(typeof req.query.page === 'string' ? req.query.page : '1', 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? Math.min(60, rawPage) : 1;
    const rawExclude = typeof req.query.exclude === 'string' ? req.query.exclude : '';
    const excludeSet = new Set<string>(
      rawExclude
        .split(',')
        .map((s) => s.trim())
        .filter((id) => /^[a-zA-Z0-9_-]{6,32}$/.test(id))
        .slice(0, 260)
    );
    if (videoId) excludeSet.add(videoId);

    const cleanedWords = rawTitle
      .replace(/[\[\](){}|•\-_#@!?.,/\\]+/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 2)
      .slice(0, 4)
      .join(' ');
    const queryTerm =
      cleanedWords || CATEGORY_DISCOVERY_QUERIES[category] || pickRandomFeedKeywords(1)[0];

    try {
      let candidates: YouTubeVideo[] = [];

      if (apiKeyManager.hasActiveKeys() && page <= 3 && !quotaManager.isCircuitBreakerTripped('search_list')) {
        const apiRes = await searchVideosViaDataApi({
          query: page === 1 ? queryTerm : `${queryTerm} ${CATEGORY_DISCOVERY_QUERIES[category]}`,
          category,
          maxResults: 30,
          order: page % 2 === 0 ? 'date' : 'relevance',
          forceSearch: true,
        });
        if (apiRes && apiRes.items.length > 0) {
          candidates = apiRes.items;
        }
      }

      if (candidates.length === 0) {
        const liveTerm =
          page === 1
            ? queryTerm
            : page === 2
              ? CATEGORY_DISCOVERY_QUERIES[category] || queryTerm
              : pickRandomFeedKeywords(1)[0] || queryTerm;
        candidates = await searchLivePublicYouTube(liveTerm, category, 'videos', {
          sort: page % 2 === 0 ? 'date' : 'relevance',
          page,
          targetCount: 32,
        });
      }

      if (candidates.length === 0) {
        const rss = await getAutoFetchedYouTubeVideos(category === 'all' ? 'all' : category);
        candidates = rss.items;
      }

      const filtered: YouTubeVideo[] = [];
      const seen = new Set<string>(excludeSet);
      for (const item of prioritizeLatestAndTrending(candidates)) {
        if (!isRegularLongFormVideo(item)) continue;
        if (!seen.has(item.id)) {
          seen.add(item.id);
          filtered.push(item);
        }
        if (filtered.length >= 24) break;
      }

      const enriched = await enrichVideosWithRealChannelStats(filtered);
      const hasMore = page < 60;
      return res.json({
        items: enriched,
        hasMore,
        nextPage: hasMore ? page + 1 : null,
      });
    } catch {
      return res.status(500).json({ error: 'Failed loading related videos.' });
    }
  });

  // =========================================================================
  // YouTube Discovery & Metadata Proxy
  // (Latest & Trending Priority + Mixed Shorts/Videos Search + Real Channel Stats + Pagination)
  // =========================================================================
  app.get('/api/youtube/search', async (req, res) => {
    setNoCacheHeaders(res);

    const rateCheck = quotaManager.checkRateLimit(getClientRateKey(req));
    if (!rateCheck.allowed) {
      return res.status(429).json({
        error: 'Rate limit exceeded. Please try again later.',
        resetInSeconds: rateCheck.resetInSeconds,
      });
    }

    const rawQuery = typeof req.query.q === 'string' ? req.query.q : '';
    const rawCategory = typeof req.query.category === 'string' ? req.query.category : 'all';
    const category: VideoCategory = ALLOWED_CATEGORIES.includes(rawCategory as VideoCategory)
      ? (rawCategory as VideoCategory)
      : 'all';
    const rawPageToken =
      typeof req.query.pageToken === 'string' ? req.query.pageToken.trim().slice(0, 64) : '';
    const pageToken = rawPageToken || 'first';
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    // Only use randomized Home discovery keywords when browsing Home ('all') with no search query.
    // Specific category tabs (khmer_songs, karaoke, cartoons, movies) must strictly query their own content.
    const useRandomKeywords =
      category === 'all' &&
      !rawQuery.trim() &&
      (req.query.random === '1' || req.query.random === 'true' || forceRefresh);

    if ((forceRefresh || useRandomKeywords) && !rawPageToken) {
      ytCache.clear();
      clearAutoFeedCache();
    }

    // 1. Direct YouTube Video URL or 11-char Video ID
    const directVideoId = extractYouTubeVideoId(rawQuery);
    if (directVideoId) {
      const dataApiVideo = await fetchVideosByIdsViaDataApi(
        [directVideoId],
        category === 'all' ? 'music' : category
      );
      const rawVideo = dataApiVideo?.items?.[0] ?? (await fetchVideoViaOEmbed(directVideoId));
      if (rawVideo) {
        const [video] = await enrichVideosWithRealChannelStats([rawVideo]);
        const directSource = dataApiVideo?.items?.[0] ? 'youtube_data_api' : 'youtube_auto_feed';
        const log = quotaManager.recordUsage({
          bucketName: 'general_units',
          endpoint: `oembed (${directVideoId})`,
          unitsUsed: 1,
          cacheHit: false,
          source: directSource,
        });
        return res.json({
          items: [video],
          shorts: video.isShort ? [video] : [],
          nextPageToken: null,
          hasMore: false,
          cacheHit: false,
          cacheKey: `yt:video:${directVideoId}`,
          circuitBreakerFallback: false,
          source: directSource,
          quotaLog: log,
        });
      }
    }

    // 2. Direct YouTube Channel URL or Channel ID
    const directChannelId = extractYouTubeChannelId(rawQuery);
    if (directChannelId) {
      const apiUploads = await fetchChannelUploadsViaDataApi(directChannelId);
      const rawChannelVideos =
        apiUploads && apiUploads.items.length > 0
          ? apiUploads.items
          : await fetchChannelFeed(directChannelId, undefined, { forceRefresh });
      const channelVideos = await enrichVideosWithRealChannelStats(rawChannelVideos);
      const directSource =
        apiUploads && apiUploads.items.length > 0 ? 'youtube_data_api' : 'youtube_auto_feed';
      const log = quotaManager.recordUsage({
        bucketName: 'general_units',
        endpoint: `channel.feed (${directChannelId.slice(0, 12)})`,
        unitsUsed: 1,
        cacheHit: false,
        source: directSource,
      });
      return res.json({
        items: channelVideos,
        shorts: channelVideos.filter((v) => v.isShort),
        nextPageToken: null,
        hasMore: false,
        cacheHit: false,
        cacheKey: `yt:channel:${directChannelId}:uploads`,
        circuitBreakerFallback: false,
        source: directSource,
        quotaLog: log,
      });
    }

    const normalizedRawQuery = rawQuery.normalize('NFC').trim();
    if (normalizedRawQuery) {
      captureSearchKeyword(normalizedRawQuery);
    }

    const rawInterests = typeof req.query.interests === 'string' ? req.query.interests : '';
    const userInterests = rawInterests
      .split('|')
      .map((s) => s.normalize('NFC').replace(/[\x00-\x1f\x7f]/g, '').trim())
      .filter((s) => s.length >= 2 && s.length <= 80)
      .slice(0, 2);

    const normalizedQuery = normalizeSearchQuery(normalizedRawQuery);
    const HOME_CARTOON_FULL_QUERIES = [
      'វីដេអូតុក្កតា និយាយខ្មែរ full episode',
      'តុក្កតា និយាយខ្មែរ ពេញរឿង',
      'Cartoon full episodes animation',
      'Tom and Jerry Doraemon full episode',
    ];
    let blendedKeywords: string[] = [];
    if (useRandomKeywords && !normalizedQuery) {
      const cartoonPick =
        HOME_CARTOON_FULL_QUERIES[Math.floor(Math.random() * HOME_CARTOON_FULL_QUERIES.length)];
      const discoveryPicks = pickRandomFeedKeywords(6).filter(
        (kw) =>
          !userInterests.some((u) => u.toLowerCase() === kw.toLowerCase()) &&
          kw.toLowerCase() !== cartoonPick.toLowerCase()
      );
      blendedKeywords = [
        cartoonPick,
        ...userInterests.slice(0, 1),
        ...discoveryPicks.slice(0, userInterests.length > 0 ? 2 : 3),
      ];
    }
    const randomKeywords = blendedKeywords;
    const activeDiscoveryQuery =
      normalizedQuery || (randomKeywords.length > 0 ? randomKeywords[0] : '');
    const cacheKey = `yt:search:v6:${stripZeroWidth(normalizedQuery) || '_home_'}:${category}:${pageToken}:${userInterests.join(',')}`;

    if (!forceRefresh && !useRandomKeywords) {
      const cached = ytCache.get<{
        items: YouTubeVideo[];
        shorts: YouTubeVideo[];
        nextPageToken: string | null;
        hasMore: boolean;
      }>(cacheKey);
      if (cached && cached.value.items.length > 0) {
        const log = quotaManager.recordUsage({
          bucketName: 'search_list',
          endpoint: `search.list (${normalizedQuery || category})`,
          unitsUsed: 0,
          cacheHit: true,
          source: 'cache',
        });
        return res.json({
          items: cached.value.items,
          shorts: cached.value.shorts,
          nextPageToken: cached.value.nextPageToken,
          hasMore: cached.value.hasMore,
          cacheHit: true,
          cacheKey,
          circuitBreakerFallback: false,
          source: 'cache',
          quotaLog: log,
        });
      }
    }

    const breakerTripped = quotaManager.isCircuitBreakerTripped('search_list');

    // Helper: When user submits a search query, fetch matching Shorts (<60s) concurrently
    const fetchMatchingShortsForSearch = async (pageNum = 1): Promise<YouTubeVideo[]> => {
      if (!normalizedQuery || pageNum > 2) return [];
      const shortTerm = `${normalizedRawQuery} #shorts`;
      if (!breakerTripped && apiKeyManager.hasActiveKeys()) {
        const apiShorts = await searchVideosViaDataApi({
          query: shortTerm,
          category,
          maxResults: 25,
          videoDuration: 'short',
          forceSearch: true,
        });
        if (apiShorts && apiShorts.items.length > 0) {
          return apiShorts.items
            .filter((v) => isUnderOneMinute(v))
            .map((v) => ({ ...v, isShort: true }));
        }
      }
      const liveShorts = await searchLivePublicYouTube(shortTerm, category, 'shorts', {
        sort: 'relevance',
        page: pageNum,
        targetCount: 24,
      });
      return liveShorts
        .filter((v) => isUnderOneMinute(v))
        .slice(0, 24)
        .map((v) => ({ ...v, isShort: true }));
    };

    const isLivePagedToken = pageToken.startsWith('live_');
    const isRssPagedToken = pageToken.startsWith('rss_');

    // 3. Primary Engine: YouTube Data API v3 Pool (50-80+ videos, strict <60s vs >=60s separation)
    if (!breakerTripped && apiKeyManager.hasActiveKeys() && !isRssPagedToken && !isLivePagedToken) {
      if (useRandomKeywords && randomKeywords.length > 0) {
        const settled = await Promise.allSettled(
          randomKeywords.map((kw, idx) =>
            searchVideosViaDataApi({
              query: kw,
              category: 'all',
              maxResults: 30,
              order: idx === 0 ? 'date' : 'relevance',
              forceSearch: true,
            })
          )
        );
        const regularBucket: YouTubeVideo[] = [];
        const shortBucket: YouTubeVideo[] = [];
        const seen = new Set<string>();
        let nextTok: string | null = null;
        settled.forEach((r) => {
          if (r.status === 'fulfilled' && r.value) {
            if (!nextTok && r.value.nextPageToken) nextTok = r.value.nextPageToken;
            for (const v of r.value.items) {
              if (!seen.has(v.id)) {
                seen.add(v.id);
                if (isUnderOneMinute(v)) {
                  shortBucket.push({ ...v, isShort: true });
                } else {
                  regularBucket.push({ ...v, isShort: false });
                }
              }
            }
          }
        });
        if (regularBucket.length > 0) {
          const rankedHome = prioritizeHomeLongFormFeed(regularBucket);
          const [enriched, enrichedShorts] = await Promise.all([
            enrichVideosWithRealChannelStats(rankedHome.slice(0, 80)),
            enrichVideosWithRealChannelStats(shortBucket.slice(0, 24)),
          ]);
          const effectiveNext = nextTok || 'live_2';
          const log = quotaManager.recordUsage({
            bucketName: 'search_list',
            endpoint: `data.api.personalized (${randomKeywords.join(', ').slice(0, 48)})`,
            unitsUsed: randomKeywords.length,
            cacheHit: false,
            source: 'youtube_data_api',
          });
          return res.json({
            items: enriched,
            shorts: enrichedShorts,
            nextPageToken: effectiveNext,
            hasMore: true,
            activeKeywords: randomKeywords,
            cacheHit: false,
            cacheKey: `yt:random:${Date.now()}`,
            circuitBreakerFallback: false,
            source: 'youtube_data_api',
            quotaLog: log,
          });
        }
      }

      const [dataApiRes, matchedShortsRaw] = await Promise.all([
        searchVideosViaDataApi({
          query: activeDiscoveryQuery,
          category,
          pageToken: pageToken === 'first' ? undefined : pageToken,
          maxResults: 50,
          order: !normalizedQuery ? 'date' : 'relevance',
        }),
        pageToken === 'first' ? fetchMatchingShortsForSearch(1) : Promise.resolve([]),
      ]);

      if (dataApiRes && dataApiRes.items.length > 0) {
        const regularRaw = dataApiRes.items
          .filter(isRegularLongFormVideo)
          .map((v) => ({ ...v, isShort: false }));
        const regularItems = !normalizedQuery
          ? filterVideosForCategory(regularRaw, category)
          : regularRaw;
        const sortedItems =
          !normalizedQuery && category === 'all'
            ? prioritizeHomeLongFormFeed(regularItems)
            : regularItems;
        const shortsFromMain = dataApiRes.items.filter((v) => isUnderOneMinute(v));
        const combinedShortsMap = new Map<string, YouTubeVideo>();
        for (const s of [...matchedShortsRaw, ...shortsFromMain]) {
          if (!combinedShortsMap.has(s.id) && isUnderOneMinute(s)) {
            combinedShortsMap.set(s.id, { ...s, isShort: true });
          }
        }
        const [enrichedItems, enrichedShorts] = await Promise.all([
          enrichVideosWithRealChannelStats(sortedItems),
          enrichVideosWithRealChannelStats(Array.from(combinedShortsMap.values()).slice(0, 24)),
        ]);

        const nextTok = dataApiRes.nextPageToken ?? 'live_2';
        const payload = {
          items: enrichedItems,
          shorts: enrichedShorts,
          nextPageToken: nextTok,
          hasMore: Boolean(nextTok),
        };
        if (!useRandomKeywords && !forceRefresh) {
          ytCache.set(cacheKey, payload, 10 * 60, activeDiscoveryQuery ? 100 : 1);
        }
        const log = quotaManager.recordUsage({
          bucketName: 'search_list',
          endpoint: `data.api (${activeDiscoveryQuery || category})`,
          unitsUsed: 1,
          cacheHit: false,
          source: 'youtube_data_api',
        });
        return res.json({
          items: payload.items,
          shorts: payload.shorts,
          nextPageToken: payload.nextPageToken,
          hasMore: payload.hasMore,
          activeKeywords: randomKeywords,
          cacheHit: false,
          cacheKey,
          circuitBreakerFallback: false,
          source: 'youtube_data_api',
          quotaLog: log,
        });
      }
    }

    // 4. Live YouTube Innertube + Public Search Engine (60-84 initial videos, true continuous infinite scroll on Home & Search)
    if (!isRssPagedToken) {
      const livePage = isLivePagedToken
        ? Math.max(2, Number.parseInt(pageToken.slice(5), 10) || 2)
        : 1;
      const isInitialPage = livePage === 1;

      let searchTerms: string[];
      if (normalizedQuery) {
        searchTerms = [normalizedRawQuery];
      } else if (randomKeywords.length > 0 && isInitialPage) {
        searchTerms = randomKeywords;
      } else if (category === 'all') {
        const allKeywords = getFeedKeywords();
        const k1 = allKeywords[(livePage * 3) % Math.max(1, allKeywords.length)] || 'វីដេអូតុក្កតា និយាយខ្មែរ full';
        const k2 = allKeywords[(livePage * 3 + 5) % Math.max(1, allKeywords.length)] || 'Khmer music MV 2026';
        const k3 = allKeywords[(livePage * 3 + 11) % Math.max(1, allKeywords.length)] || 'Cambodia travel food';
        const cartoonPageTerm = HOME_CARTOON_FULL_QUERIES[livePage % HOME_CARTOON_FULL_QUERIES.length];
        searchTerms = isInitialPage
          ? [cartoonPageTerm, k1, k2, k3]
          : livePage % 2 === 0
            ? [cartoonPageTerm, k1, k2]
            : [k1, k2, k3];
      } else {
        const strictPool = CATEGORY_STRICT_QUERIES[category];
        if (strictPool && strictPool.length > 0) {
          const offset = (livePage - 1) * 2;
          const q1 = strictPool[offset % strictPool.length];
          const q2 = strictPool[(offset + 1) % strictPool.length];
          const q3 = strictPool[(offset + 2) % strictPool.length];
          searchTerms = isInitialPage ? [q1, q2, q3] : [q1, q2];
        } else {
          const catBase = CATEGORY_DISCOVERY_QUERIES[category] || pickRandomFeedKeywords(1)[0];
          searchTerms = isInitialPage ? [catBase, `${catBase} full`] : [catBase];
        }
      }

      const perQueryTarget = normalizedQuery
        ? isInitialPage
          ? 84
          : 44
        : isInitialPage
          ? 30
          : 24;

      const [liveResults, matchedShortsRaw] = await Promise.all([
        Promise.allSettled(
          searchTerms.map((term, idx) =>
            searchLivePublicYouTube(term, category, 'videos', {
              sort: !normalizedQuery && idx === 0 && isInitialPage ? 'relevance' : 'relevance',
              page: normalizedQuery ? livePage : Math.max(1, Math.ceil(livePage / 3)),
              targetCount: perQueryTarget,
            })
          )
        ),
        isInitialPage ? fetchMatchingShortsForSearch(1) : Promise.resolve([]),
      ]);

      const regularBuckets: YouTubeVideo[][] = [];
      const detectedShorts: YouTubeVideo[] = [];
      const seenLive = new Set<string>();

      liveResults.forEach((resItem) => {
        if (resItem.status !== 'fulfilled') return;
        const bucket: YouTubeVideo[] = [];
        for (const video of resItem.value) {
          if (seenLive.has(video.id)) continue;
          seenLive.add(video.id);
          if (isUnderOneMinute(video)) {
            detectedShorts.push({ ...video, isShort: true });
          } else {
            bucket.push({ ...video, isShort: false });
          }
        }
        if (bucket.length > 0) {
          const strictBucket =
            !normalizedQuery && category !== 'all'
              ? filterVideosForCategory(bucket, category)
              : bucket;
          if (strictBucket.length > 0) {
            regularBuckets.push(
              !normalizedQuery && category === 'all'
                ? prioritizeHomeLongFormFeed(strictBucket)
                : strictBucket
            );
          }
        }
      });

      // Round-robin interleave across buckets for high diversity without artificial 24-item caps
      const TARGET_BATCH_SIZE = isInitialPage ? 72 : 42;
      const mergedLive: YouTubeVideo[] = [];
      const maxLen = Math.max(0, ...regularBuckets.map((b) => b.length));
      for (let i = 0; i < maxLen && mergedLive.length < TARGET_BATCH_SIZE; i++) {
        for (const bucket of regularBuckets) {
          const item = bucket[i];
          if (item) {
            mergedLive.push(item);
            if (mergedLive.length >= TARGET_BATCH_SIZE) break;
          }
        }
      }

      if (mergedLive.length > 0 || detectedShorts.length > 0) {
        const shortsMap = new Map<string, YouTubeVideo>();
        for (const s of [...matchedShortsRaw, ...detectedShorts]) {
          if (!shortsMap.has(s.id) && isUnderOneMinute(s)) {
            shortsMap.set(s.id, { ...s, isShort: true });
          }
        }

        const [enrichedItems, enrichedShorts] = await Promise.all([
          enrichVideosWithRealChannelStats(mergedLive),
          enrichVideosWithRealChannelStats(Array.from(shortsMap.values()).slice(0, 24)),
        ]);

        const hasMoreLive = livePage < 500;
        const nextLiveTok = hasMoreLive ? `live_${livePage + 1}` : 'rss_0';

        if (!useRandomKeywords && !forceRefresh && enrichedItems.length > 0) {
          ytCache.set(
            cacheKey,
            { items: enrichedItems, shorts: enrichedShorts, nextPageToken: nextLiveTok, hasMore: true },
            10 * 60,
            1
          );
        }
        const log = quotaManager.recordUsage({
          bucketName: 'search_list',
          endpoint: `live.search (${searchTerms.join(', ').slice(0, 48)}) p${livePage}`,
          unitsUsed: 0,
          cacheHit: false,
          source: 'youtube_auto_feed',
        });
        return res.json({
          items: enrichedItems,
          shorts: enrichedShorts,
          nextPageToken: nextLiveTok,
          hasMore: true,
          activeKeywords: searchTerms,
          cacheHit: false,
          cacheKey: `yt:live:${Date.now()}`,
          circuitBreakerFallback: breakerTripped,
          source: 'youtube_auto_feed',
          quotaLog: log,
        });
      }
    }

    // 5. Official Live YouTube Channel Atom Feeds Fallback (zero Data API quota cost, strict >=60s / <60s split)
    const PAGE_SIZE = 60;
    let offset = 0;
    if (isRssPagedToken) {
      const parsed = Number.parseInt(pageToken.slice(4), 10);
      if (Number.isFinite(parsed) && parsed > 0) offset = parsed;
    }

    let poolItems: YouTubeVideo[] = [];
    let poolShorts: YouTubeVideo[] = [];
    const autoFeed = await getAutoFetchedYouTubeVideos(normalizedQuery ? 'all' : category, {
      forceRefresh,
    });
    if (autoFeed.fromLiveFeeds && autoFeed.items.length > 0) {
      const matched = autoFeed.items.filter((video) => {
        if (category !== 'all' && category !== 'music' && video.category !== category) return false;
        if (category === 'music' && video.category !== 'music' && video.category !== 'khmer_songs') {
          return false;
        }
        if (!normalizedQuery) return true;
        const haystack = stripZeroWidth(
          [
            video.title,
            video.titleKm,
            video.description,
            video.descriptionKm,
            video.channelTitle,
            video.category,
            ...video.tags,
          ].join(' ')
        ).toLowerCase();
        return stripZeroWidth(normalizedQuery)
          .split(/\s+/)
          .filter(Boolean)
          .every((term) => haystack.includes(term));
      });
      poolItems = matched.filter(isRegularLongFormVideo).map((v) => ({ ...v, isShort: false }));
      poolShorts = matched.filter(isUnderOneMinute).map((v) => ({ ...v, isShort: true }));
    }

    poolItems =
      !normalizedQuery && category === 'all'
        ? prioritizeHomeLongFormFeed(poolItems)
        : prioritizeLatestAndTrending(poolItems);
    if ((useRandomKeywords || forceRefresh) && poolItems.length > 4) {
      const topNewest = poolItems.slice(0, 4);
      const restShuffled = shuffleInPlace(poolItems.slice(4));
      poolItems = [...topNewest, ...restShuffled];
    }

    const pageItemsRaw = poolItems.slice(offset, offset + PAGE_SIZE);
    const [pageItems, matchedShorts] = await Promise.all([
      enrichVideosWithRealChannelStats(pageItemsRaw),
      enrichVideosWithRealChannelStats(poolShorts.slice(0, 20)),
    ]);
    const nextOffset = offset + pageItems.length;
    const hasMore = nextOffset < poolItems.length;
    const nextPageToken = hasMore ? `rss_${nextOffset}` : null;

    if (!useRandomKeywords && !forceRefresh && pageItems.length > 0) {
      ytCache.set(
        cacheKey,
        { items: pageItems, shorts: matchedShorts, nextPageToken, hasMore },
        15 * 60,
        1
      );
    }

    const log = quotaManager.recordUsage({
      bucketName: 'search_list',
      endpoint: `auto.feed (${normalizedQuery || randomKeywords[0] || category})`,
      unitsUsed: breakerTripped ? 0 : 1,
      cacheHit: breakerTripped,
      source: 'youtube_auto_feed',
    });

    return res.json({
      items: pageItems,
      shorts: matchedShorts,
      nextPageToken,
      hasMore,
      activeKeywords: randomKeywords,
      cacheHit: false,
      cacheKey,
      circuitBreakerFallback: breakerTripped,
      source: 'youtube_auto_feed',
      quotaLog: log,
    });
  });

  // Batch Video Metadata Endpoint (Data API v3 Pool + oEmbed Live Fallback)
  app.get('/api/youtube/videos', async (req, res) => {
    setNoCacheHeaders(res);
    const rawIds = typeof req.query.ids === 'string' ? req.query.ids : '';
    const ids = rawIds
      .split(',')
      .map((id) => id.trim())
      .filter((id) => /^[a-zA-Z0-9_-]{6,32}$/.test(id))
      .slice(0, 50);

    if (ids.length === 0) {
      return res.status(400).json({ error: 'Provide at least one valid video ID.' });
    }

    const cacheKey = `yt:video:batch:${ids.join(',')}`;
    const cached = ytCache.get<YouTubeVideo[]>(cacheKey);
    if (cached) {
      const log = quotaManager.recordUsage({
        bucketName: 'general_units',
        endpoint: `videos.list (${ids.length} ids)`,
        unitsUsed: 0,
        cacheHit: true,
        source: 'cache',
      });
      return res.json({ items: cached.value, cacheHit: true, quotaLog: log });
    }

    const dataApiRes = await fetchVideosByIdsViaDataApi(ids);
    let items: YouTubeVideo[] = dataApiRes?.items ?? [];
    let source: 'youtube_data_api' | 'youtube_auto_feed' = 'youtube_data_api';

    if (items.length === 0) {
      source = 'youtube_auto_feed';
      const settled = await Promise.allSettled(ids.slice(0, 10).map((id) => fetchVideoViaOEmbed(id)));
      items = settled
        .filter((r): r is PromiseFulfilledResult<YouTubeVideo | null> => r.status === 'fulfilled')
        .map((r) => r.value)
        .filter((v): v is YouTubeVideo => Boolean(v));
    }

    if (items.length > 0) {
      ytCache.set(cacheKey, items, 6 * 3600, 1);
    }
    const log = quotaManager.recordUsage({
      bucketName: 'general_units',
      endpoint: `videos.list (${ids.length} ids)`,
      unitsUsed: 1,
      cacheHit: false,
      source,
    });

    return res.json({ items, cacheHit: false, quotaLog: log });
  });

  // Channel Uploads via Data API v3 Pool or Official YouTube Atom Feed
  app.get('/api/youtube/channel/:channelId/uploads', async (req, res) => {
    setNoCacheHeaders(res);

    const channelId = req.params.channelId;
    if (!/^[a-zA-Z0-9_-]{4,128}$/.test(channelId)) {
      return res.status(400).json({ error: 'Invalid channel ID format.' });
    }

    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const pageToken =
      typeof req.query.pageToken === 'string' && req.query.pageToken.trim()
        ? req.query.pageToken.trim().slice(0, 512)
        : undefined;
    const channelTitleHint =
      typeof req.query.channelTitle === 'string'
        ? req.query.channelTitle.normalize('NFC').trim().slice(0, 140)
        : undefined;

    const cacheKey = `yt:channel:full:v2:${channelId}:${pageToken || 'p1'}`;
    if (!forceRefresh && !pageToken) {
      const cached = ytCache.get<{
        channel: {
          channelId: string;
          channelTitle: string;
          avatarUrl: string;
          bannerUrl?: string;
          subscriberCount: string;
          totalVideoCount: number;
          description?: string;
          uploadsPlaylistId: string;
        };
        items: YouTubeVideo[];
        playlists: Array<{
          id: string;
          title: string;
          thumbnailUrl: string;
          videoCount: number;
          publishedAt?: string;
        }>;
        nextPageToken: string | null;
        hasMore: boolean;
      }>(cacheKey);
      if (cached) {
        const log = quotaManager.recordUsage({
          bucketName: 'general_units',
          endpoint: 'channel.full (uploads)',
          unitsUsed: 0,
          cacheHit: true,
          source: 'cache',
        });
        return res.json({
          ...cached.value,
          totalFetched: cached.value.items.length,
          cacheHit: true,
          cacheKey,
          quotaLog: log,
        });
      }
    }

    // 1. Primary: YouTube Data API v3 paginated uploads playlist (unless explicitly continuing an Innertube token)
    const isInnertubeToken = Boolean(pageToken && pageToken.startsWith('it_'));
    const apiUploads = !isInnertubeToken
      ? await fetchChannelUploadsViaDataApi(channelId, { pageToken, maxPages: 4 })
      : null;

    let payload: {
      channel: {
        channelId: string;
        channelTitle: string;
        avatarUrl: string;
        bannerUrl?: string;
        subscriberCount: string;
        totalVideoCount: number;
        description?: string;
        uploadsPlaylistId: string;
      };
      items: YouTubeVideo[];
      playlists: Array<{
        id: string;
        title: string;
        thumbnailUrl: string;
        videoCount: number;
        publishedAt?: string;
      }>;
      nextPageToken: string | null;
      hasMore: boolean;
    };
    let source: 'youtube_data_api' | 'youtube_auto_feed' = 'youtube_auto_feed';

    if (apiUploads && (apiUploads.items.length > 0 || apiUploads.channel)) {
      source = 'youtube_data_api';
      const enriched = await enrichVideosWithRealChannelStats(apiUploads.items);
      const fallbackChannel = {
        channelId,
        channelTitle: enriched[0]?.channelTitle || channelTitleHint || 'Channel',
        avatarUrl: enriched[0]?.channelAvatarUrl || '',
        bannerUrl: '',
        subscriberCount: enriched[0]?.subscriberCount || '',
        totalVideoCount: enriched.length,
        description: '',
        uploadsPlaylistId: channelId.startsWith('UC') ? `UU${channelId.slice(2)}` : channelId,
      };
      const chMeta = apiUploads.channel
        ? {
            ...apiUploads.channel,
            totalVideoCount: Math.max(apiUploads.channel.totalVideoCount, enriched.length),
          }
        : fallbackChannel;

      payload = {
        channel: chMeta,
        items: enriched,
        playlists: apiUploads.playlists,
        nextPageToken: apiUploads.nextPageToken,
        hasMore: apiUploads.hasMore,
      };
    } else {
      // 2. Live multi-source channel fetcher (Innertube Videos + Shorts + Playlists + Header + RSS merge)
      const liveFull = await fetchChannelFullLive(channelId, {
        channelTitle: channelTitleHint,
        pageToken,
        forceRefresh,
      });
      const enriched = await enrichVideosWithRealChannelStats(liveFull.items);
      payload = {
        channel: {
          ...liveFull.channel,
          subscriberCount: liveFull.channel.subscriberCount || enriched[0]?.subscriberCount || '',
          avatarUrl: liveFull.channel.avatarUrl || enriched[0]?.channelAvatarUrl || '',
          totalVideoCount: Math.max(liveFull.channel.totalVideoCount, enriched.length),
        },
        items: enriched,
        playlists: liveFull.playlists,
        nextPageToken: liveFull.nextPageToken,
        hasMore: liveFull.hasMore,
      };
    }

    if (payload.items.length > 0 && !pageToken) {
      ytCache.set(cacheKey, payload, 20 * 60, 1);
    }

    const log = quotaManager.recordUsage({
      bucketName: 'general_units',
      endpoint: 'channel.full (uploads)',
      unitsUsed: source === 'youtube_data_api' ? 4 : 1,
      cacheHit: false,
      source,
    });

    return res.json({
      ...payload,
      totalFetched: payload.items.length,
      cacheHit: false,
      cacheKey,
      quotaLog: log,
    });
  });

  // Fetch all videos inside a specific YouTube playlist (used by Channel Page Playlists tab)
  app.get('/api/youtube/playlist/:playlistId/items', async (req, res) => {
    setNoCacheHeaders(res);
    const playlistId = req.params.playlistId;
    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(playlistId)) {
      return res.status(400).json({ error: 'Invalid playlist ID format.' });
    }

    const cacheKey = `yt:playlist:items:v1:${playlistId}`;
    const cached = ytCache.get<YouTubeVideo[]>(cacheKey);
    if (cached && cached.value.length > 0) {
      return res.json({ items: cached.value, playlistId, cacheHit: true });
    }

    const apiItems = await fetchPlaylistItemsViaDataApi(playlistId);
    const rawItems =
      apiItems && apiItems.length > 0 ? apiItems : await fetchPlaylistItemsLive(playlistId);
    const items = await enrichVideosWithRealChannelStats(rawItems);

    if (items.length > 0) {
      ytCache.set(cacheKey, items, 20 * 60, 1);
    }

    return res.json({ items, playlistId, cacheHit: false });
  });

  // Native Like / Dislike / None Proxy
  app.post('/api/youtube/rate', async (req, res) => {
    const { videoId, rating } = req.body as { videoId?: string; rating?: RatingState };
    if (!videoId || !/^[a-zA-Z0-9_-]{6,32}$/.test(videoId)) {
      return res.status(400).json({ error: 'Invalid videoId.' });
    }
    if (!rating || !['like', 'dislike', 'none'].includes(rating)) {
      return res.status(400).json({ error: 'Invalid rating value.' });
    }

    const ytToken = req.headers['x-youtube-access-token'];
    let syncedToYouTube = false;
    if (typeof ytToken === 'string' && ytToken.length > 20) {
      encryptToken(ytToken);
      try {
        const rateUrl = new URL('https://www.googleapis.com/youtube/v3/videos/rate');
        rateUrl.searchParams.set('id', videoId);
        rateUrl.searchParams.set('rating', rating);
        const ytRes = await fetch(rateUrl.toString(), {
          method: 'POST',
          headers: { Authorization: `Bearer ${ytToken}` },
        });
        syncedToYouTube = ytRes.ok;
      } catch (err) {
        console.error('YouTube videos.rate call failed:', err);
      }
    }

    const log = quotaManager.recordUsage({
      bucketName: 'general_units',
      endpoint: `videos.rate (${rating})`,
      unitsUsed: 50,
      cacheHit: false,
      source: syncedToYouTube ? 'youtube_auto_feed' : 'fallback_catalog',
    });

    return res.json({ ok: true, videoId, rating, syncedToYouTube, quotaLog: log });
  });

  // Native Subscribe Proxy
  app.post('/api/youtube/subscribe', async (req, res) => {
    const { channelId } = req.body as { channelId?: string };
    if (!channelId || !/^[a-zA-Z0-9_-]{4,128}$/.test(channelId)) {
      return res.status(400).json({ error: 'Invalid channelId.' });
    }

    const ytToken = req.headers['x-youtube-access-token'];
    let syncedToYouTube = false;
    if (typeof ytToken === 'string' && ytToken.length > 20) {
      encryptToken(ytToken);
      try {
        const subRes = await fetch(
          'https://www.googleapis.com/youtube/v3/subscriptions?part=snippet',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${ytToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              snippet: {
                resourceId: {
                  kind: 'youtube#channel',
                  channelId,
                },
              },
            }),
          }
        );
        syncedToYouTube = subRes.ok;
      } catch (err) {
        console.error('YouTube subscriptions.insert failed:', err);
      }
    }

    const log = quotaManager.recordUsage({
      bucketName: 'general_units',
      endpoint: 'subscriptions.insert',
      unitsUsed: 50,
      cacheHit: false,
      source: syncedToYouTube ? 'youtube_auto_feed' : 'fallback_catalog',
    });

    return res.json({ ok: true, channelId, syncedToYouTube, quotaLog: log });
  });

  // Native Unsubscribe Proxy
  app.delete('/api/youtube/subscribe/:channelId', (req, res) => {
    const { channelId } = req.params;
    if (!/^[a-zA-Z0-9_-]{4,128}$/.test(channelId)) {
      return res.status(400).json({ error: 'Invalid channelId.' });
    }

    const log = quotaManager.recordUsage({
      bucketName: 'general_units',
      endpoint: 'subscriptions.delete',
      unitsUsed: 50,
      cacheHit: false,
      source: 'fallback_catalog',
    });

    return res.json({ ok: true, channelId, quotaLog: log });
  });

  // Quota Dashboard Summary & Controls
  app.get('/api/youtube/quota', (_req, res) => {
    res.json(quotaManager.getSummary());
  });

  app.post('/api/youtube/quota/circuit-breaker', (req, res) => {
    const { enabled } = req.body as { enabled?: boolean };
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ error: 'enabled must be a boolean.' });
    }
    quotaManager.setManualCircuitBreaker(enabled);
    res.json(quotaManager.getSummary());
  });

  app.post('/api/youtube/cache/clear', (_req, res) => {
    ytCache.clear();
    clearAutoFeedCache();
    res.json(quotaManager.getSummary());
  });

  // =========================================================================
  // Built-in Zero-Config SQLite Persistence: Watch History & User Library
  // =========================================================================
  app.get('/api/history', (req, res) => {
    const userKey = extractValidatedUserKey(req);
    if (!userKey) return res.status(400).json({ error: 'Valid x-user-key header is required.' });
    return res.json({ items: getWatchHistoryForUser(userKey) });
  });

  app.post('/api/history', (req, res) => {
    const userKey = extractValidatedUserKey(req);
    if (!userKey) return res.status(400).json({ error: 'Valid x-user-key header is required.' });

    const body = req.body as {
      videoId?: string;
      title?: string;
      channelId?: string;
      channelTitle?: string;
      thumbnailUrl?: string;
      duration?: string;
    };

    const videoId = typeof body.videoId === 'string' ? body.videoId.trim() : '';
    if (!/^[a-zA-Z0-9_-]{6,32}$/.test(videoId)) {
      return res.status(400).json({ error: 'Invalid videoId.' });
    }
    const title = String(body.title || 'YouTube Video').trim().slice(0, 200);
    const channelId = String(body.channelId || 'UC_unknown').trim().slice(0, 128);
    const channelTitle = String(body.channelTitle || 'YouTube').trim().slice(0, 120);
    const thumbnailUrl =
      sanitizeSafeUrl(body.thumbnailUrl) || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    const duration = String(body.duration || '').trim().slice(0, 32);
    const nowIso = new Date().toISOString();

    sqliteDb
      .prepare('DELETE FROM watch_history WHERE user_key = ? AND video_id = ?')
      .run(userKey, videoId);

    sqliteDb
      .prepare(
        `INSERT INTO watch_history
          (id, user_key, video_id, title, channel_id, channel_title, thumbnail_url, duration, watched_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        crypto.randomUUID(),
        userKey,
        videoId,
        title,
        channelId,
        channelTitle,
        thumbnailUrl,
        duration,
        nowIso
      );

    // Keep latest 40 history records per user
    sqliteDb
      .prepare(
        `DELETE FROM watch_history
         WHERE user_key = ? AND id NOT IN (
           SELECT id FROM watch_history WHERE user_key = ? ORDER BY watched_at DESC LIMIT 40
         )`
      )
      .run(userKey, userKey);

    return res.status(201).json({ items: getWatchHistoryForUser(userKey) });
  });

  app.delete('/api/history/:videoId', (req, res) => {
    const userKey = extractValidatedUserKey(req);
    if (!userKey) return res.status(400).json({ error: 'Valid x-user-key header is required.' });
    const videoId = req.params.videoId;
    if (!/^[a-zA-Z0-9_-]{6,32}$/.test(videoId)) {
      return res.status(400).json({ error: 'Invalid videoId.' });
    }
    sqliteDb
      .prepare('DELETE FROM watch_history WHERE user_key = ? AND video_id = ?')
      .run(userKey, videoId);
    return res.json({ items: getWatchHistoryForUser(userKey) });
  });

  app.delete('/api/history', (req, res) => {
    const userKey = extractValidatedUserKey(req);
    if (!userKey) return res.status(400).json({ error: 'Valid x-user-key header is required.' });
    sqliteDb.prepare('DELETE FROM watch_history WHERE user_key = ?').run(userKey);
    return res.json({ items: [] });
  });

  // Full SQLite user library snapshot (instant persistence for all users out-of-the-box)
  app.get('/api/local/state', (req, res) => {
    const userKey = extractValidatedUserKey(req);
    if (!userKey) return res.status(400).json({ error: 'Valid x-user-key header is required.' });

    const playlistRows = sqliteDb
      .prepare('SELECT * FROM local_playlists WHERE user_key = ? ORDER BY updated_at DESC')
      .all(userKey) as Record<string, unknown>[];

    const interactionRows = sqliteDb
      .prepare('SELECT * FROM local_interactions WHERE user_key = ?')
      .all(userKey) as Record<string, unknown>[];

    const subRows = sqliteDb
      .prepare('SELECT * FROM local_subscriptions WHERE user_key = ? ORDER BY created_at DESC')
      .all(userKey) as Record<string, unknown>[];

    const interactions: Record<string, VideoInteractionRecord> = {};
    for (const row of interactionRows) {
      const videoId = String(row.video_id);
      interactions[videoId] = {
        id: `${userKey}_${videoId}`,
        ownerId: userKey,
        videoId,
        videoTitle: String(row.video_title),
        channelId: String(row.channel_id),
        rating: String(row.rating) as RatingState,
        updatedAt: String(row.updated_at),
      };
    }

    const subscriptions: SubscriptionRecord[] = subRows.map((row) => ({
      id: `${userKey}_${String(row.channel_id)}`,
      ownerId: userKey,
      channelId: String(row.channel_id),
      channelTitle: String(row.channel_title),
      channelAvatarUrl: String(row.channel_avatar_url || ''),
      subscriberCount: String(row.subscriber_count || ''),
      uploadsPlaylistId: String(row.uploads_playlist_id || ''),
      createdAt: String(row.created_at),
    }));

    return res.json({
      playlists: playlistRows.map(mapPlaylistRow),
      interactions,
      subscriptions,
      history: getWatchHistoryForUser(userKey),
      searchHistory: getSearchHistoryForUser(userKey),
      watchLater: getWatchLaterForUser(userKey),
    });
  });

  // Watch Later Persistence (SQLite)
  app.get('/api/watch-later', (req, res) => {
    const userKey = extractValidatedUserKey(req);
    if (!userKey) return res.status(400).json({ error: 'Valid x-user-key header is required.' });
    return res.json({ items: getWatchLaterForUser(userKey) });
  });

  app.post('/api/watch-later', (req, res) => {
    const userKey = extractValidatedUserKey(req);
    if (!userKey) return res.status(400).json({ error: 'Valid x-user-key header is required.' });
    const body = req.body as {
      videoId?: string;
      title?: string;
      channelId?: string;
      channelTitle?: string;
      thumbnailUrl?: string;
      duration?: string;
    };
    const videoId = String(body.videoId || '').trim();
    if (!/^[a-zA-Z0-9_-]{6,32}$/.test(videoId)) {
      return res.status(400).json({ error: 'Invalid videoId.' });
    }
    const title = String(body.title || 'YouTube Video').trim().slice(0, 200);
    const channelId = String(body.channelId || 'UC_unknown').trim().slice(0, 128);
    const channelTitle = String(body.channelTitle || 'YouTube').trim().slice(0, 120);
    const thumbnailUrl =
      sanitizeSafeUrl(body.thumbnailUrl) || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    const duration = String(body.duration || '').trim().slice(0, 32);
    const nowIso = new Date().toISOString();

    sqliteDb
      .prepare(
        `INSERT INTO watch_later
          (user_key, video_id, title, channel_id, channel_title, thumbnail_url, duration, added_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_key, video_id) DO UPDATE SET
          title = excluded.title,
          added_at = excluded.added_at`
      )
      .run(userKey, videoId, title, channelId, channelTitle, thumbnailUrl, duration, nowIso);

    return res.status(201).json({ items: getWatchLaterForUser(userKey) });
  });

  app.delete('/api/watch-later/:videoId', (req, res) => {
    const userKey = extractValidatedUserKey(req);
    if (!userKey) return res.status(400).json({ error: 'Valid x-user-key header is required.' });
    const videoId = req.params.videoId;
    if (!/^[a-zA-Z0-9_-]{6,32}$/.test(videoId)) {
      return res.status(400).json({ error: 'Invalid videoId.' });
    }
    sqliteDb
      .prepare('DELETE FROM watch_later WHERE user_key = ? AND video_id = ?')
      .run(userKey, videoId);
    return res.json({ items: getWatchLaterForUser(userKey) });
  });

  // Video Comments Persistence (SQLite)
  app.get('/api/comments/:videoId', (req, res) => {
    const videoId = req.params.videoId;
    if (!/^[a-zA-Z0-9_-]{6,32}$/.test(videoId)) {
      return res.status(400).json({ error: 'Invalid videoId.' });
    }
    return res.json({ items: getCommentsForVideo(videoId) });
  });

  app.post('/api/comments', (req, res) => {
    const userKey = extractValidatedUserKey(req);
    if (!userKey) return res.status(400).json({ error: 'Valid x-user-key header is required.' });
    const body = req.body as {
      videoId?: unknown;
      authorName?: unknown;
      content?: unknown;
    };
    const videoId = typeof body.videoId === 'string' ? body.videoId.trim() : '';
    if (!/^[a-zA-Z0-9_-]{6,32}$/.test(videoId)) {
      return res.status(400).json({ error: 'Invalid videoId.' });
    }
    if (typeof body.content !== 'string') {
      return res.status(400).json({ error: 'Comment content must be a string.' });
    }
    const cleanContent = body.content.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim();
    if (cleanContent.length < 1 || cleanContent.length > 600) {
      return res.status(400).json({ error: 'Comment must be 1–600 characters.' });
    }
    const rawAuthor = typeof body.authorName === 'string' ? body.authorName : 'You';
    const cleanAuthor = rawAuthor.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 60) || 'You';
    const id = `cmt_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const nowIso = new Date().toISOString();

    sqliteDb
      .prepare(
        `INSERT INTO video_comments (id, video_id, user_key, author_name, content, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, videoId, userKey, cleanAuthor, cleanContent, nowIso);

    return res.status(201).json({ items: getCommentsForVideo(videoId) });
  });

  app.delete('/api/comments/:id', (req, res) => {
    const userKey = extractValidatedUserKey(req);
    if (!userKey) return res.status(400).json({ error: 'Valid x-user-key header is required.' });
    const id = req.params.id;
    if (!/^[a-zA-Z0-9_-]{4,64}$/.test(id)) {
      return res.status(400).json({ error: 'Invalid comment ID.' });
    }
    const row = sqliteDb
      .prepare('SELECT video_id FROM video_comments WHERE id = ? AND user_key = ?')
      .get(id, userKey) as { video_id?: string } | undefined;
    if (!row?.video_id) {
      return res.status(404).json({ error: 'Comment not found.' });
    }
    sqliteDb
      .prepare('DELETE FROM video_comments WHERE id = ? AND user_key = ?')
      .run(id, userKey);
    return res.json({ items: getCommentsForVideo(row.video_id) });
  });

  // Recent Searches Persistence (SQLite + Automatic Dynamic JSON Keyword Capture)
  app.get('/api/search-history', (req, res) => {
    const userKey = extractValidatedUserKey(req);
    if (!userKey) return res.status(400).json({ error: 'Valid x-user-key header is required.' });
    return res.json({ items: getSearchHistoryForUser(userKey) });
  });

  app.post('/api/search-history', (req, res) => {
    const userKey = extractValidatedUserKey(req);
    if (!userKey) return res.status(400).json({ error: 'Valid x-user-key header is required.' });

    const rawQuery = (req.body as { query?: unknown }).query;
    if (typeof rawQuery !== 'string') {
      return res.status(400).json({ error: 'Search query must be a string.' });
    }
    const cleanQuery = rawQuery
      .normalize('NFC')
      .replace(/[\x00-\x1f\x7f]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleanQuery.length < 1 || cleanQuery.length > 160) {
      return res.status(400).json({ error: 'Search query must be 1–160 characters.' });
    }

    // Automatically append new user search queries (Khmer & English) to data/feed_keywords.json
    captureSearchKeyword(cleanQuery);

    const normalized = cleanQuery.normalize('NFC').toLowerCase();
    const nowIso = new Date().toISOString();

    sqliteDb
      .prepare('DELETE FROM search_history WHERE user_key = ? AND normalized_query = ?')
      .run(userKey, normalized);

    sqliteDb
      .prepare(
        `INSERT INTO search_history (id, user_key, query, normalized_query, searched_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        `sh_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        userKey,
        cleanQuery,
        normalized,
        nowIso
      );

    sqliteDb
      .prepare(
        `DELETE FROM search_history
         WHERE user_key = ? AND id NOT IN (
           SELECT id FROM search_history WHERE user_key = ? ORDER BY searched_at DESC LIMIT 20
         )`
      )
      .run(userKey, userKey);

    return res.status(201).json({ items: getSearchHistoryForUser(userKey) });
  });

  app.delete('/api/search-history/:id', (req, res) => {
    const userKey = extractValidatedUserKey(req);
    if (!userKey) return res.status(400).json({ error: 'Valid x-user-key header is required.' });
    const id = req.params.id;
    if (!/^[a-zA-Z0-9_-]{4,64}$/.test(id)) {
      return res.status(400).json({ error: 'Invalid search history ID.' });
    }
    sqliteDb
      .prepare('DELETE FROM search_history WHERE id = ? AND user_key = ?')
      .run(id, userKey);
    return res.json({ items: getSearchHistoryForUser(userKey) });
  });

  app.delete('/api/search-history', (req, res) => {
    const userKey = extractValidatedUserKey(req);
    if (!userKey) return res.status(400).json({ error: 'Valid x-user-key header is required.' });
    sqliteDb.prepare('DELETE FROM search_history WHERE user_key = ?').run(userKey);
    return res.json({ items: [] });
  });

  // Local Playlists CRUD (SQLite)
  app.post('/api/local/playlists', (req, res) => {
    const userKey = extractValidatedUserKey(req);
    if (!userKey) return res.status(400).json({ error: 'Valid x-user-key header is required.' });

    const body = req.body as {
      title?: string;
      description?: string;
      category?: VideoCategory;
      coverImageUrl?: string;
      isPublic?: boolean;
    };

    const title = String(body.title || '').trim();
    if (title.length < 1 || title.length > 120) {
      return res.status(400).json({ error: 'Playlist title must be 1–120 characters.' });
    }
    const description = String(body.description || '').trim().slice(0, 500);
    const category: VideoCategory = ALLOWED_CATEGORIES.includes(body.category as VideoCategory)
      ? (body.category as VideoCategory)
      : 'tech';
    const coverImageUrl = sanitizeSafeUrl(body.coverImageUrl);
    const isPublic = body.isPublic ? 1 : 0;
    const id = `pl_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const nowIso = new Date().toISOString();

    sqliteDb
      .prepare(
        `INSERT INTO local_playlists
          (id, user_key, title, description, category, cover_image_url, is_public, video_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
      )
      .run(id, userKey, title, description, category, coverImageUrl, isPublic, nowIso, nowIso);

    const created = sqliteDb
      .prepare('SELECT * FROM local_playlists WHERE id = ? AND user_key = ?')
      .get(id, userKey) as Record<string, unknown>;

    return res.status(201).json({ playlist: mapPlaylistRow(created) });
  });

  app.patch('/api/local/playlists/:id', (req, res) => {
    const userKey = extractValidatedUserKey(req);
    if (!userKey) return res.status(400).json({ error: 'Valid x-user-key header is required.' });
    const id = req.params.id;
    if (!/^[a-zA-Z0-9_-]{4,64}$/.test(id)) {
      return res.status(400).json({ error: 'Invalid playlist ID.' });
    }

    const body = req.body as {
      title?: string;
      description?: string;
      category?: VideoCategory;
      coverImageUrl?: string;
      isPublic?: boolean;
    };

    const title = String(body.title || '').trim();
    if (title.length < 1 || title.length > 120) {
      return res.status(400).json({ error: 'Playlist title must be 1–120 characters.' });
    }
    const description = String(body.description || '').trim().slice(0, 500);
    const category: VideoCategory = ALLOWED_CATEGORIES.includes(body.category as VideoCategory)
      ? (body.category as VideoCategory)
      : 'tech';
    const coverImageUrl = sanitizeSafeUrl(body.coverImageUrl);
    const isPublic = body.isPublic ? 1 : 0;
    const nowIso = new Date().toISOString();

    const info = sqliteDb
      .prepare(
        `UPDATE local_playlists
         SET title = ?, description = ?, category = ?, cover_image_url = ?, is_public = ?, updated_at = ?
         WHERE id = ? AND user_key = ?`
      )
      .run(title, description, category, coverImageUrl, isPublic, nowIso, id, userKey);

    if (info.changes === 0) {
      return res.status(404).json({ error: 'Playlist not found.' });
    }

    const updated = sqliteDb
      .prepare('SELECT * FROM local_playlists WHERE id = ? AND user_key = ?')
      .get(id, userKey) as Record<string, unknown>;

    return res.json({ playlist: mapPlaylistRow(updated) });
  });

  app.delete('/api/local/playlists/:id', (req, res) => {
    const userKey = extractValidatedUserKey(req);
    if (!userKey) return res.status(400).json({ error: 'Valid x-user-key header is required.' });
    const id = req.params.id;
    if (!/^[a-zA-Z0-9_-]{4,64}$/.test(id)) {
      return res.status(400).json({ error: 'Invalid playlist ID.' });
    }
    sqliteDb
      .prepare('DELETE FROM local_playlists WHERE id = ? AND user_key = ?')
      .run(id, userKey);
    return res.json({ ok: true, id });
  });

  app.get('/api/local/playlists/:id/items', (req, res) => {
    const userKey = extractValidatedUserKey(req);
    if (!userKey) return res.status(400).json({ error: 'Valid x-user-key header is required.' });
    const id = req.params.id;
    if (!/^[a-zA-Z0-9_-]{4,64}$/.test(id)) {
      return res.status(400).json({ error: 'Invalid playlist ID.' });
    }
    const rows = sqliteDb
      .prepare(
        'SELECT * FROM local_playlist_items WHERE playlist_id = ? AND user_key = ? ORDER BY created_at DESC'
      )
      .all(id, userKey) as Record<string, unknown>[];
    return res.json({ items: rows.map(mapPlaylistItemRow) });
  });

  app.post('/api/local/playlists/:id/items', (req, res) => {
    const userKey = extractValidatedUserKey(req);
    if (!userKey) return res.status(400).json({ error: 'Valid x-user-key header is required.' });
    const playlistId = req.params.id;
    if (!/^[a-zA-Z0-9_-]{4,64}$/.test(playlistId)) {
      return res.status(400).json({ error: 'Invalid playlist ID.' });
    }

    const exists = sqliteDb
      .prepare('SELECT id FROM local_playlists WHERE id = ? AND user_key = ?')
      .get(playlistId, userKey);
    if (!exists) return res.status(404).json({ error: 'Playlist not found.' });

    const body = req.body as {
      videoId?: string;
      title?: string;
      channelId?: string;
      channelTitle?: string;
      thumbnailUrl?: string;
      duration?: string;
      notes?: string;
    };

    const videoId = String(body.videoId || '').trim();
    if (!/^[a-zA-Z0-9_-]{6,32}$/.test(videoId)) {
      return res.status(400).json({ error: 'Invalid videoId.' });
    }
    const title = String(body.title || 'YouTube Video').trim().slice(0, 200);
    const channelId = String(body.channelId || 'UC_unknown').trim().slice(0, 128);
    const channelTitle = String(body.channelTitle || 'YouTube').trim().slice(0, 120);
    const thumbnailUrl =
      sanitizeSafeUrl(body.thumbnailUrl) || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    const duration = String(body.duration || '').trim().slice(0, 32);
    const notes = String(body.notes || '').trim().slice(0, 500);
    const nowIso = new Date().toISOString();
    const itemId = `pli_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

    sqliteDb
      .prepare(
        `INSERT INTO local_playlist_items
          (id, playlist_id, user_key, video_id, title, channel_id, channel_title, thumbnail_url, duration, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(playlist_id, video_id) DO UPDATE SET
          title = excluded.title,
          notes = excluded.notes,
          updated_at = excluded.updated_at`
      )
      .run(
        itemId,
        playlistId,
        userKey,
        videoId,
        title,
        channelId,
        channelTitle,
        thumbnailUrl,
        duration,
        notes,
        nowIso,
        nowIso
      );

    const countRow = sqliteDb
      .prepare('SELECT COUNT(*) AS cnt FROM local_playlist_items WHERE playlist_id = ?')
      .get(playlistId) as { cnt: number };

    sqliteDb
      .prepare(
        'UPDATE local_playlists SET video_count = ?, updated_at = ? WHERE id = ? AND user_key = ?'
      )
      .run(Number(countRow.cnt || 0), nowIso, playlistId, userKey);

    const items = sqliteDb
      .prepare(
        'SELECT * FROM local_playlist_items WHERE playlist_id = ? AND user_key = ? ORDER BY created_at DESC'
      )
      .all(playlistId, userKey) as Record<string, unknown>[];

    return res
      .status(201)
      .json({ items: items.map(mapPlaylistItemRow), videoCount: Number(countRow.cnt || 0) });
  });

  app.patch('/api/local/playlists/:id/items/:itemId', (req, res) => {
    const userKey = extractValidatedUserKey(req);
    if (!userKey) return res.status(400).json({ error: 'Valid x-user-key header is required.' });
    const playlistId = req.params.id;
    const itemId = req.params.itemId;
    const notes = String((req.body as { notes?: string }).notes || '').trim().slice(0, 500);
    const nowIso = new Date().toISOString();

    const info = sqliteDb
      .prepare(
        'UPDATE local_playlist_items SET notes = ?, updated_at = ? WHERE id = ? AND playlist_id = ? AND user_key = ?'
      )
      .run(notes, nowIso, itemId, playlistId, userKey);

    if (info.changes === 0) return res.status(404).json({ error: 'Playlist item not found.' });
    return res.json({ ok: true, id: itemId, notes });
  });

  app.delete('/api/local/playlists/:id/items/:itemId', (req, res) => {
    const userKey = extractValidatedUserKey(req);
    if (!userKey) return res.status(400).json({ error: 'Valid x-user-key header is required.' });
    const playlistId = req.params.id;
    const itemId = req.params.itemId;
    const nowIso = new Date().toISOString();

    sqliteDb
      .prepare(
        'DELETE FROM local_playlist_items WHERE id = ? AND playlist_id = ? AND user_key = ?'
      )
      .run(itemId, playlistId, userKey);

    const countRow = sqliteDb
      .prepare('SELECT COUNT(*) AS cnt FROM local_playlist_items WHERE playlist_id = ?')
      .get(playlistId) as { cnt: number };

    sqliteDb
      .prepare(
        'UPDATE local_playlists SET video_count = ?, updated_at = ? WHERE id = ? AND user_key = ?'
      )
      .run(Number(countRow.cnt || 0), nowIso, playlistId, userKey);

    return res.json({ ok: true, videoCount: Number(countRow.cnt || 0) });
  });

  // Local Interactions (Like / Dislike / None in SQLite)
  app.post('/api/local/interactions', (req, res) => {
    const userKey = extractValidatedUserKey(req);
    if (!userKey) return res.status(400).json({ error: 'Valid x-user-key header is required.' });
    const body = req.body as {
      videoId?: string;
      videoTitle?: string;
      channelId?: string;
      rating?: RatingState;
    };
    const videoId = String(body.videoId || '').trim();
    if (!/^[a-zA-Z0-9_-]{6,32}$/.test(videoId)) {
      return res.status(400).json({ error: 'Invalid videoId.' });
    }
    if (!body.rating || !['like', 'dislike', 'none'].includes(body.rating)) {
      return res.status(400).json({ error: 'Invalid rating.' });
    }
    const videoTitle = String(body.videoTitle || '').trim().slice(0, 200);
    const channelId = String(body.channelId || 'UC_unknown').trim().slice(0, 128);
    const nowIso = new Date().toISOString();

    sqliteDb
      .prepare(
        `INSERT INTO local_interactions (user_key, video_id, video_title, channel_id, rating, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_key, video_id) DO UPDATE SET
           video_title = excluded.video_title,
           rating = excluded.rating,
           updated_at = excluded.updated_at`
      )
      .run(userKey, videoId, videoTitle, channelId, body.rating, nowIso);

    return res.json({
      interaction: {
        id: `${userKey}_${videoId}`,
        ownerId: userKey,
        videoId,
        videoTitle,
        channelId,
        rating: body.rating,
        updatedAt: nowIso,
      },
    });
  });

  // Local Subscriptions (SQLite)
  app.post('/api/local/subscriptions', (req, res) => {
    const userKey = extractValidatedUserKey(req);
    if (!userKey) return res.status(400).json({ error: 'Valid x-user-key header is required.' });
    const body = req.body as {
      channelId?: string;
      channelTitle?: string;
      channelAvatarUrl?: string;
      subscriberCount?: string;
      uploadsPlaylistId?: string;
    };
    const channelId = String(body.channelId || '').trim();
    if (!/^[a-zA-Z0-9_-]{4,128}$/.test(channelId)) {
      return res.status(400).json({ error: 'Invalid channelId.' });
    }
    const channelTitle = String(body.channelTitle || 'YouTube Channel').trim().slice(0, 120);
    const channelAvatarUrl = sanitizeSafeUrl(body.channelAvatarUrl);
    const subscriberCount = String(body.subscriberCount || '').trim().slice(0, 40);
    const uploadsPlaylistId = String(body.uploadsPlaylistId || '').trim().slice(0, 128);
    const nowIso = new Date().toISOString();

    sqliteDb
      .prepare(
        `INSERT INTO local_subscriptions
          (user_key, channel_id, channel_title, channel_avatar_url, subscriber_count, uploads_playlist_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_key, channel_id) DO UPDATE SET
          channel_title = excluded.channel_title,
          channel_avatar_url = excluded.channel_avatar_url,
          subscriber_count = excluded.subscriber_count`
      )
      .run(
        userKey,
        channelId,
        channelTitle,
        channelAvatarUrl,
        subscriberCount,
        uploadsPlaylistId,
        nowIso
      );

    return res.status(201).json({
      subscription: {
        id: `${userKey}_${channelId}`,
        ownerId: userKey,
        channelId,
        channelTitle,
        channelAvatarUrl,
        subscriberCount,
        uploadsPlaylistId,
        createdAt: nowIso,
      },
    });
  });

  app.delete('/api/local/subscriptions/:channelId', (req, res) => {
    const userKey = extractValidatedUserKey(req);
    if (!userKey) return res.status(400).json({ error: 'Valid x-user-key header is required.' });
    const channelId = req.params.channelId;
    if (!/^[a-zA-Z0-9_-]{4,128}$/.test(channelId)) {
      return res.status(400).json({ error: 'Invalid channelId.' });
    }
    sqliteDb
      .prepare('DELETE FROM local_subscriptions WHERE user_key = ? AND channel_id = ?')
      .run(userKey, channelId);
    return res.json({ ok: true, channelId });
  });

  // Secure Cover Image Upload Endpoint (validates magic bytes, max 2MB, strict path confinement)
  app.post('/api/uploads', (req, res) => {
    const { dataUrl } = req.body as { dataUrl?: string };
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      return res.status(400).json({ error: 'Invalid image payload.' });
    }
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) {
      return res.status(400).json({ error: 'Malformed base64 image data.' });
    }
    const base64Data = dataUrl.slice(commaIdx + 1);
    const buffer = Buffer.from(base64Data, 'base64');
    if (buffer.length === 0 || buffer.length > 2 * 1024 * 1024) {
      return res.status(400).json({ error: 'Image size must be under 2 MB.' });
    }

    const detected = detectImageExtension(buffer);
    if (!detected) {
      return res.status(400).json({ error: 'Only PNG, JPEG, and WebP images are supported.' });
    }

    const safeFileName = `cover_${crypto.randomUUID().replace(/-/g, '')}.${detected.ext}`;
    const resolvedTarget = path.resolve(UPLOADS_DIR, safeFileName);
    if (!resolvedTarget.startsWith(UPLOADS_DIR + path.sep)) {
      return res.status(400).json({ error: 'Invalid upload destination.' });
    }

    fs.writeFileSync(resolvedTarget, buffer);
    return res.status(201).json({
      url: `/uploads/${safeFileName}`,
      mime: detected.mime,
      size: buffer.length,
    });
  });

  return app;
}

async function startServer() {
  const app = createApiApp();
  const httpServer = http.createServer(app);

  // Mount Vite dev server (attaching HMR to the shared HTTP server when enabled) or production static bundle
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
        ws: hmrDisabled ? false : undefined,
      },
      appType: 'spa',
    });

    if (hmrDisabled) {
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(`
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if ("document" in globalThis) {
  document.querySelectorAll("style[data-vite-dev-id]").forEach((el) => {
    sheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
}
let lastInsertedStyle;
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement("afterend", style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id="' + CSS.escape(id) + '"]').forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== "." && url[0] !== "/") return url;
  const pathname = url.replace(/[?#].*$/, "");
  const { search, hash } = new URL(url, "http://vite.dev");
  return pathname + "?" + queryToInject + (search ? "&" + search.slice(1) : "") + (hash || "");
}
export class ErrorOverlay extends HTMLElement {}
`);
      });
    }

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`CamTube server running on http://0.0.0.0:${PORT}`);
    telegramBot.start();
  });

  const handleShutdown = () => {
    telegramBot.stop();
    httpServer.close(() => process.exit(0));
  };
  process.once('SIGINT', handleShutdown);
  process.once('SIGTERM', handleShutdown);
}

if (!process.env.VERCEL && !process.env.AWS_LAMBDA_FUNCTION_NAME) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
