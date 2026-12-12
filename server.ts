import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apiKeyManager } from './src/server/apiKeyManager.ts';
import {
  handleOfflineMediaStream,
  handleYouTubeAudioStream,
} from './src/server/audioStream.ts';
import {
  TRENDING_SEARCH_KEYWORDS,
  detectVideoLanguage,
  inferVideoSemanticCategory,
  rankBilingualSuggestions,
  scoreRelatedVideoMatch,
} from './src/config/trendingKeywords.ts';
import { normalizeSearchQuery, ytCache } from './src/server/cache.ts';
import { encryptToken } from './src/server/crypto.ts';
import { getOrCreateAppSecret, sqliteDb } from './src/server/db.ts';
import {
  captureSearchKeyword,
  getFeedKeywords,
  getFeedKeywordsConfig,
  pickRandomFeedKeywords,
} from './src/server/feedKeywords.ts';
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
  resolveYouTubeChannelId,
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
  'trending',
  'khmer_songs',
  'kun_khmer',
  'khmer_drama',
  'dubbed_drama',
  'cartoons',
  'news',
  'comedy',
  'football',
  'gaming',
  'tech',
  'food',
  'travel',
  'education',
  'music',
  'drama',
  'karaoke',
  'sports',
  'movies',
  'cambodia',
  'live',
  'kids',
];

const CATEGORY_DISCOVERY_QUERIES: Record<VideoCategory, string> = {
  all: 'ចម្រៀងខ្មែរថ្មីៗ ២០២៦ trending',
  trending: 'កំពុងល្បី នៅកម្ពុជា trending cambodia',
  khmer_songs: 'ចម្រៀងខ្មែរ ថ្មីៗ khmer song mv 2026',
  kun_khmer: 'ការប្រកួតគុនខ្មែរ ថ្មីៗ kun khmer full match',
  khmer_drama: 'រឿងភាគខ្មែរ ពេញរឿង full',
  dubbed_drama: 'រឿងភាគចិន ថៃ និយាយខ្មែរ ពេញរឿង',
  cartoons: 'វីដេអូតុក្កតា និយាយខ្មែរ full episode',
  news: 'ព័ត៌មានខ្មែរ ថ្មីៗ ថ្ងៃនេះ cambodia news today',
  comedy: 'វីដេអូកំប្លែងខ្មែរ ផ្ទុះសំណើច khmer comedy',
  football: 'Cambodia Premier League football match highlights',
  gaming: 'Gaming gameplay trailer mobile legends pubg khmer',
  tech: 'Tech smartphone review khmer',
  food: 'Phnom Penh street food ម្ហូបខ្មែរ',
  travel: 'Cambodia travel Angkor Wat ទេសចរណ៍ខ្មែរ',
  education: 'Podcast ខ្មែរ ចែករំលែកចំណេះដឹង',
  music: 'Top global music hits lofi chill',
  drama: 'រឿងភាគខ្មែរ ពេញរឿង full រឿងភាគថៃ រឿងភាគចិន និយាយខ្មែរ',
  karaoke: 'ខារ៉ាអូខេ ចម្រៀងខ្មែរ ភ្លេងសុទ្ធ Khmer Karaoke popular',
  sports: 'គុនខ្មែរ Kun Khmer Cambodia Premier League football highlights',
  movies: 'ភាពយន្ត និយាយខ្មែរ រឿងកុនខ្មែរ សម្រាយរឿង full movie',
  cambodia: 'Cambodia travel Angkor Wat Phnom Penh street food ទេសចរណ៍ខ្មែរ',
  live: 'Lofi chill live radio 24/7',
  kids: 'Kids educational cartoon songs animation',
};

const CATEGORY_STRICT_QUERIES: Partial<Record<Exclude<VideoCategory, 'all'>, string[]>> = {
  trending: [
    'កំពុងល្បី នៅកម្ពុជា trending cambodia',
    'ចម្រៀងខ្មែរល្បីៗ ក្នុង TikTok 2026 VannDa official',
    'Hang Meas HDTV official Galaxy Navatra Town Production new',
    'ព័ត៌មានខ្មែរ ថ្មីៗ ថ្ងៃនេះ cambodia viral trending',
    'ការប្រកួតគុនខ្មែរ វីដេអូកំប្លែងខ្មែរ ផ្ទុះសំណើច',
  ],
  khmer_songs: [
    'ចម្រៀងខ្មែរ ថ្មីៗ khmer song mv 2026',
    'VannDa official Hang Meas HDTV Galaxy Navatra Town Production',
    'ចម្រៀងខ្មែរល្បីៗ ក្នុង TikTok 2026 ចម្រៀងមនោសញ្ចេតនា',
    'ចម្រៀង មរតកដើម Remix ចម្រៀងបុរាណ និងសម័យ អកកេះ',
    'Khmer acoustic song ពិរោះៗ ពេញនិយម Tena G-Devith',
  ],
  kun_khmer: [
    'ការប្រកួតគុនខ្មែរ ថ្មីៗ kun khmer full match',
    'គុនខ្មែរ Kun Khmer fight highlights 2026 knockout',
    'ប្រដាល់គុនខ្មែរ Town Boxing Bayon TV CNC BTV full fight',
    'Kun Khmer championship Cambodia boxing full match',
    'គុនខ្មែរ ថ្មីៗ ពេញទឹក Kun Khmer World Fight',
  ],
  khmer_drama: [
    'រឿងភាគខ្មែរ ពេញរឿង full',
    'រឿងភាគខ្មែរ ថ្មីៗ Hang Meas PNN TV full episode',
    'រឿងភាគខ្មែរ បុរាណ និងសម័យ ពេញរឿង Bayon TV CTN',
    'Khmer drama series full episode Cambodia TV drama',
  ],
  dubbed_drama: [
    'រឿងភាគចិន ថៃ និយាយខ្មែរ ពេញរឿង',
    'រឿងភាគចិន និយាយខ្មែរ ពេញរឿង full episode',
    'រឿងភាគថៃ និយាយខ្មែរ ពេញរឿង Khmer dubbed lakorn',
    'រឿងកូរ៉េ និយាយខ្មែរ ពេញរឿង Khmer dubbed drama series',
  ],
  cartoons: [
    'វីដេអូតុក្កតា និយាយខ្មែរ full episode',
    'តុក្កតា និយាយខ្មែរ ពេញរឿង',
    'តុក្កតា anime និយាយខ្មែរ full',
    'Cartoon full episodes animation Tom and Jerry Doraemon Oggy',
    'រឿងនិទានតុក្កតាខ្មែរ តុក្កតាភាសាខ្មែរ 3D animation',
  ],
  news: [
    'ព័ត៌មានខ្មែរ ថ្មីៗ ថ្ងៃនេះ cambodia news today',
    'ព័ត៌មានជាតិ និងអន្តរជាតិក្តៅៗ Fresh News CNC BTV Hang Meas',
    'ព័ត៌មានកម្ពុជាថ្ងៃនេះ ព័ត៌មានថ្មីៗ PNN News Bayon TV',
    'VOA Khmer RFA Khmer Cambodia news latest today',
  ],
  comedy: [
    'វីដេអូកំប្លែងខ្មែរ ផ្ទុះសំណើច khmer comedy',
    'កំប្លែងពែកមី កំប្លែងនាយក្រឹម CTN comedy full show',
    'កំប្លែងខ្មែរ ថ្មីៗ សើចចុកពោះ Khmer funny comedy skit',
    'Khmer comedy show full episode Cambodia entertainment',
  ],
  football: [
    'Cambodia Premier League football match highlights',
    'បាល់ទាត់កម្ពុជា Cambodia national football team highlights',
    'Football match highlights Premier League Champions League goals',
    'បាល់ទាត់ ថ្មីៗ CPL football full match highlights',
  ],
  gaming: [
    'Gaming gameplay trailer mobile legends pubg khmer',
    'Mobile Legends Cambodia gameplay highlights MLBB Khmer',
    'PUBG Mobile Khmer gameplay tournament highlights',
    'New gaming trailer gameplay 2026 esports highlights',
  ],
  tech: [
    'Tech smartphone review khmer',
    'រីវីវទូរស័ព្ទ ថ្មីៗ Cambo Report Khmer tech review',
    'បច្ចេកវិទ្យា ថ្មីៗ iPhone Samsung smartphone review Cambodia',
    'Tech gadget laptop AI smartphone review 2026',
  ],
  food: [
    'Phnom Penh street food ម្ហូបខ្មែរ',
    'ម្ហូបខ្មែរ ឆ្ងាញ់ៗ វិធីធ្វើម្ហូប Khmer cooking recipe',
    'Cambodia street food review Phnom Penh Siem Reap food vlog',
    'ញ៉ាំអាហារខ្មែរ mukbang Khmer traditional food tour',
  ],
  travel: [
    'Cambodia travel Angkor Wat ទេសចរណ៍ខ្មែរ',
    'ទេសចរណ៍កម្ពុជា Siem Reap Koh Rong Kampot travel vlog',
    'ដំណើរកម្សាន្ត នៅកម្ពុជា Mondulkiri Ratanakiri Kep travel',
    'Explore Cambodia Angkor Wat Phnom Penh travel guide',
  ],
  education: [
    'Podcast ខ្មែរ ចែករំលែកចំណេះដឹង',
    'ចំណេះដឹងទូទៅ ការអភិវឌ្ឍខ្លួន Khmer podcast motivation',
    'រៀនភាសាអង់គ្លេស រៀនកុំព្យូទ័រ Khmer educational tutorial',
    'Business finance science podcast Cambodia learning',
  ],
  music: [
    'Top global music hits lofi chill',
    'Top global pop music hits official MV 2026',
    'Lofi chill study beats relaxing music mix',
    'Best English songs playlist acoustic chill hits',
  ],
  drama: [
    'រឿងភាគខ្មែរ ពេញរឿង full',
    'រឿងភាគថៃ និយាយខ្មែរ ពេញរឿង',
    'រឿងភាគចិន និយាយខ្មែរ ពេញរឿង',
    'រឿងភាគថ្មីៗ Hang Meas PNN TV Khmer drama full episode',
  ],
  karaoke: [
    'ខារ៉ាអូខេ ចម្រៀងខ្មែរ ភ្លេងសុទ្ធ Khmer Karaoke',
    'ភ្លេងសុទ្ធ ខារ៉ាអូខេ ពិរោះៗ ពេញនិយម Khmer Karaoke',
    'Khmer Karaoke រាំវង់ ភ្លេងសុទ្ធ សម្លេងច្បាស់',
    'ចម្រៀងខារ៉ាអូខេខ្មែរ ថ្មីៗ Pleng Sot Karaoke',
  ],
  movies: [
    'រឿងកុនខ្មែរ ភាពយន្ត និយាយខ្មែរ ពេញរឿង full movie',
    'សម្រាយរឿង ភាពយន្តល្បីៗ Khmer movie recap',
    'រឿងភាគខ្មែរ និយាយខ្មែរ ភាពយន្តថ្មីៗ Khmer dubbed movie',
    'Official movie trailer 2026 action film cinema',
  ],
};

function filterVideosForCategory(items: YouTubeVideo[], category: VideoCategory): YouTubeVideo[] {
  if (category === 'all' || items.length === 0) return items;

  const KARAOKE_RE =
    /(karaoke|ខារ៉ាអូខេ|ភ្លេងសុទ្ធ|pleng\s*sot|instrumental|sing\s*along|backing\s*track|beats?\s*only|lyrics?\s*karaoke|ការ៉ាអូខេ|ភ្លេង\s*សុទ្ធ)/i;
  const CARTOON_RE =
    /(cartoon|តុក្កតា|animation|animated|anime|tom\s*(and|&)\s*jerry|doraemon|oggy|looney|disney|pixar|mr\s*bean\s*animated|peppa|cocomelon|និទានរឿង|kids\s*episode|3d\s*short)/i;
  const DRAMA_RE =
    /(រឿងភាគ|drama|series|lakorn|ភាពយន្ត|រឿងកុន|សម្រាយរឿង|ពេញរឿង|និយាយខ្មែរ|dubbed|full\s*movie|episode|ep\s*\d+|ភាគទី|រឿង\s*ចិន|រឿង\s*ថៃ|រឿង\s*កូរ៉េ)/i;
  const KUN_KHMER_RE =
    /(គុនខ្មែរ|kun\s*khmer|ប្រដាល់|boxing|town\s*boxing|mas\s*fight|kickboxing|world\s*fight|bayon\s*boxing|cnc\s*boxing|knockout|កីឡាប្រដាល់)/i;
  const NEWS_RE =
    /(fresh\s*news|voa\s*khmer|rfa\s*khmer|bbc\s*news|breaking\s*news|ព័ត៌មាន|cambodia\s*news|cnc\s*news|btv\s*news|pnn\s*news|hang\s*meas\s*news|bayon\s*news|ក្តៅៗ)/i;
  const FOOTBALL_RE =
    /(football|soccer|បាល់ទាត់|premier\s*league|champions\s*league|cpl|goal|match\s*highlights|fifa|afc|world\s*cup|stadium)/i;
  const COMEDY_RE =
    /(កំប្លែង|comedy|funny|សំណើច|ពែកមី|នាយក្រឹម|pekmi|prank|laugh|skit|humor)/i;
  const GAMING_RE =
    /(gaming|gameplay|game|ហ្គេម|mobile\s*legends|mlbb|pubg|free\s*fire|esports|valorant|minecraft|gta|trailer|playthrough)/i;
  const TECH_RE =
    /(tech|បច្ចេកវិទ្យា|smartphone|iphone|samsung|android|review|cambo\s*report|laptop|gadget|unboxing|camera|processor|ai\s*tool)/i;
  const FOOD_RE =
    /(food|ម្ហូប|អាហារ|street\s*food|cooking|recipe|mukbang|eat|ញ៉ាំ|restaurant|kitchen|ភ្នំពេញ|cuisine|bbq|noodle)/i;
  const TRAVEL_RE =
    /(travel|ទេសចរណ៍|angkor|អង្គរ|siem\s*reap|សៀមរាប|koh\s*rong|កោះរ៉ុង|kampot|កំពត|vlog|ដំណើរកម្សាន្ត|tour|beach|island|temple)/i;
  const EDUCATION_RE =
    /(podcast|ចំណេះដឹង|education|learn|tutorial|រៀន|course|lesson|science|history|motivation|អភិវឌ្ឍ|book|finance|business|talk)/i;

  const textOf = (v: YouTubeVideo) =>
    stripZeroWidth(`${v.title} ${v.titleKm} ${v.channelTitle} ${v.description}`).toLowerCase();

  let filtered: YouTubeVideo[] = items;

  if (category === 'trending') {
    // Prioritize popular Cambodian content first, then high-engagement trending items
    filtered = [...items].sort((a, b) => {
      const aKh = detectVideoLanguage(a) === 'km' ? 1 : 0;
      const bKh = detectVideoLanguage(b) === 'km' ? 1 : 0;
      if (aKh !== bKh) return bKh - aKh;
      return (b.viewCount || 0) - (a.viewCount || 0);
    });
  } else if (category === 'karaoke') {
    const strict = items.filter((v) => {
      const txt = textOf(v);
      return KARAOKE_RE.test(txt) && !CARTOON_RE.test(txt) && !NEWS_RE.test(txt);
    });
    filtered = strict.length >= 6 ? strict : items.filter((v) => !CARTOON_RE.test(textOf(v)) && !NEWS_RE.test(textOf(v)));
  } else if (category === 'khmer_songs' || category === 'music') {
    const strict = items.filter((v) => {
      const txt = textOf(v);
      if (KARAOKE_RE.test(txt) || CARTOON_RE.test(txt) || NEWS_RE.test(txt) || KUN_KHMER_RE.test(txt)) return false;
      if (/(សម្រាយរឿង|full\s*movie|official\s*trailer|ភាពយន្ត|រឿងភាគ)/i.test(txt)) return false;
      return true;
    });
    filtered = strict.length >= 6 ? strict : items.filter((v) => !CARTOON_RE.test(textOf(v)) && !NEWS_RE.test(textOf(v)));
  } else if (category === 'kun_khmer') {
    const strict = items.filter((v) => {
      const txt = textOf(v);
      return KUN_KHMER_RE.test(txt) && !CARTOON_RE.test(txt) && !KARAOKE_RE.test(txt);
    });
    filtered = strict.length >= 5 ? strict : items.filter((v) => !CARTOON_RE.test(textOf(v)) && !KARAOKE_RE.test(textOf(v)));
  } else if (category === 'khmer_drama' || category === 'dubbed_drama' || category === 'drama' || category === 'movies') {
    const strict = items.filter((v) => {
      const txt = textOf(v);
      if (KARAOKE_RE.test(txt) || CARTOON_RE.test(txt) || NEWS_RE.test(txt) || KUN_KHMER_RE.test(txt)) return false;
      return DRAMA_RE.test(txt);
    });
    filtered = strict.length >= 6 ? strict : items.filter((v) => !KARAOKE_RE.test(textOf(v)) && !CARTOON_RE.test(textOf(v)) && !NEWS_RE.test(textOf(v)));
  } else if (category === 'cartoons') {
    const strict = items.filter((v) => {
      const txt = textOf(v);
      return CARTOON_RE.test(txt) && !KARAOKE_RE.test(txt) && !NEWS_RE.test(txt);
    });
    filtered = strict.length >= 6 ? strict : items.filter((v) => !KARAOKE_RE.test(textOf(v)) && !NEWS_RE.test(textOf(v)));
  } else if (category === 'news') {
    const strict = items.filter((v) => {
      const txt = textOf(v);
      return NEWS_RE.test(txt) && !CARTOON_RE.test(txt) && !KARAOKE_RE.test(txt);
    });
    filtered = strict.length >= 5 ? strict : items.filter((v) => !CARTOON_RE.test(textOf(v)) && !KARAOKE_RE.test(textOf(v)));
  } else if (category === 'comedy') {
    const strict = items.filter((v) => COMEDY_RE.test(textOf(v)) && !NEWS_RE.test(textOf(v)) && !KARAOKE_RE.test(textOf(v)));
    filtered = strict.length >= 5 ? strict : items.filter((v) => !NEWS_RE.test(textOf(v)) && !KARAOKE_RE.test(textOf(v)));
  } else if (category === 'football') {
    const strict = items.filter((v) => FOOTBALL_RE.test(textOf(v)) && !CARTOON_RE.test(textOf(v)) && !KARAOKE_RE.test(textOf(v)));
    filtered = strict.length >= 5 ? strict : items.filter((v) => !CARTOON_RE.test(textOf(v)) && !KARAOKE_RE.test(textOf(v)));
  } else if (category === 'gaming') {
    const strict = items.filter((v) => GAMING_RE.test(textOf(v)) && !NEWS_RE.test(textOf(v)) && !KARAOKE_RE.test(textOf(v)));
    filtered = strict.length >= 5 ? strict : items.filter((v) => !NEWS_RE.test(textOf(v)) && !KARAOKE_RE.test(textOf(v)));
  } else if (category === 'tech') {
    const strict = items.filter((v) => TECH_RE.test(textOf(v)) && !CARTOON_RE.test(textOf(v)) && !KARAOKE_RE.test(textOf(v)));
    filtered = strict.length >= 5 ? strict : items.filter((v) => !CARTOON_RE.test(textOf(v)) && !KARAOKE_RE.test(textOf(v)));
  } else if (category === 'food') {
    const strict = items.filter((v) => FOOD_RE.test(textOf(v)) && !NEWS_RE.test(textOf(v)) && !KARAOKE_RE.test(textOf(v)));
    filtered = strict.length >= 5 ? strict : items.filter((v) => !NEWS_RE.test(textOf(v)) && !KARAOKE_RE.test(textOf(v)));
  } else if (category === 'travel') {
    const strict = items.filter((v) => TRAVEL_RE.test(textOf(v)) && !NEWS_RE.test(textOf(v)) && !KARAOKE_RE.test(textOf(v)));
    filtered = strict.length >= 5 ? strict : items.filter((v) => !NEWS_RE.test(textOf(v)) && !KARAOKE_RE.test(textOf(v)));
  } else if (category === 'education') {
    const strict = items.filter((v) => EDUCATION_RE.test(textOf(v)) && !CARTOON_RE.test(textOf(v)) && !KARAOKE_RE.test(textOf(v)));
    filtered = strict.length >= 5 ? strict : items.filter((v) => !CARTOON_RE.test(textOf(v)) && !KARAOKE_RE.test(textOf(v)));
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

function setEdgeCacheHeaders(
  res: express.Response,
  sMaxAgeSec = 300,
  swrSec = 600,
  browserMaxAgeSec = 60
): void {
  const safeBrowser = Math.max(0, Math.min(browserMaxAgeSec, sMaxAgeSec));
  res.setHeader(
    'Cache-Control',
    `public, max-age=${safeBrowser}, s-maxage=${sMaxAgeSec}, stale-while-revalidate=${swrSec}`
  );
  res.setHeader(
    'CDN-Cache-Control',
    `public, s-maxage=${sMaxAgeSec}, stale-while-revalidate=${swrSec}`
  );
  res.setHeader(
    'Vercel-CDN-Cache-Control',
    `public, s-maxage=${sMaxAgeSec}, stale-while-revalidate=${swrSec}`
  );
}

interface SsrInitialFeedPayload {
  items: YouTubeVideo[];
  shorts: YouTubeVideo[];
  generatedAt: number;
}

let ssrHomeCache: { payload: SsrInitialFeedPayload; expiresAt: number } | null = null;
let ssrHomeRefreshPromise: Promise<SsrInitialFeedPayload | null> | null = null;

function serializeSafeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

async function warmSsrHomeFeedCache(): Promise<SsrInitialFeedPayload | null> {
  if (ssrHomeRefreshPromise) return ssrHomeRefreshPromise;
  ssrHomeRefreshPromise = (async () => {
    try {
      const rss = await getAutoFetchedYouTubeVideos('all');
      const rawItems = rss.items ?? [];
      const regularItems = prioritizeHomeLongFormFeed(
        rawItems.filter((v) => isRegularLongFormVideo(v))
      ).slice(0, 24);
      const shortsItems = rawItems.filter((v) => !isRegularLongFormVideo(v)).slice(0, 12);
      if (regularItems.length > 0) {
        const payload: SsrInitialFeedPayload = {
          items: regularItems,
          shorts: shortsItems,
          generatedAt: Date.now(),
        };
        ssrHomeCache = { payload, expiresAt: Date.now() + 3 * 60 * 1000 };
        return payload;
      }
      return ssrHomeCache?.payload ?? null;
    } catch {
      return ssrHomeCache?.payload ?? null;
    } finally {
      ssrHomeRefreshPromise = null;
    }
  })();
  return ssrHomeRefreshPromise;
}

async function getSsrInitialHomePayload(): Promise<SsrInitialFeedPayload | null> {
  if (ssrHomeCache && ssrHomeCache.expiresAt > Date.now()) {
    return ssrHomeCache.payload;
  }
  if (ssrHomeCache) {
    // Stale-while-revalidate: serve cached SSR snapshot immediately and refresh in background
    void warmSsrHomeFeedCache();
    return ssrHomeCache.payload;
  }
  // Cold start: wait briefly (max 450ms) so initial page load never stalls
  try {
    return await Promise.race([
      warmSsrHomeFeedCache(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 450)),
    ]);
  } catch {
    return null;
  }
}

function injectSsrPayloadIntoHtml(html: string, payload: SsrInitialFeedPayload | null): string {
  if (!payload || payload.items.length === 0) return html;
  const scriptTag = `<script id="camtube-ssr-data">window.__CAMTUBE_SSR__=${serializeSafeInlineJson(
    payload
  )};</script>`;
  if (html.includes('</head>')) {
    return html.replace('</head>', `${scriptTag}\n</head>`);
  }
  return `${scriptTag}\n${html}`;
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
    setNoCacheHeaders(res);
    res.json({
      ok: true,
      service: 'camtube-api-gateway',
      storage: 'sqlite',
      youtubeSource: pool.active > 0 ? 'youtube-data-api-v3-pool' : 'live-youtube-rss-search',
      telegramBotConfigured: telegramBot.isConfigured(),
    });
  });

  // Live source-code version endpoint (single source of truth: package.json, no leading "v")
  app.get('/api/app-version', (_req, res) => {
    setNoCacheHeaders(res);
    let pkgVersion = '1.0.1';
    try {
      const pkgRaw = fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8');
      const parsed = JSON.parse(pkgRaw) as { version?: unknown };
      if (typeof parsed.version === 'string' && parsed.version.trim()) {
        const cleaned = parsed.version.trim().replace(/^v+/i, '');
        if (cleaned) {
          pkgVersion = cleaned;
        }
      }
    } catch {
      // Keep fallback if package.json cannot be read
    }

    res.json({
      ok: true,
      version: pkgVersion,
      platforms: {
        pwa: pkgVersion,
        android: pkgVersion,
        ios: pkgVersion,
        windows: pkgVersion,
        mac: pkgVersion,
      },
    });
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
    setEdgeCacheHeaders(res, 300, 600, 60);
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
      const localKeywords = [...TRENDING_SEARCH_KEYWORDS, ...getFeedKeywords()];
      const rankedLocal = rankBilingualSuggestions(cleanQ, localKeywords, 10);

      const [remoteSuggestions, rssPool] = await Promise.all([
        fetchLiveAutocompleteSuggestions(cleanQ).catch(() => [] as string[]),
        getAutoFetchedYouTubeVideos('all').catch(() => ({
          items: [] as YouTubeVideo[],
          fromLiveFeeds: false,
        })),
      ]);

      const suggestions = rankBilingualSuggestions(
        cleanQ,
        [...remoteSuggestions, ...rankedLocal],
        10
      );
      if (suggestions.length < 10) {
        const seen = new Set(suggestions.map((s) => stripZeroWidth(s).toLowerCase()));
        for (const s of [...remoteSuggestions, ...rankedLocal]) {
          const norm = s.normalize('NFC').trim();
          const key = stripZeroWidth(norm).toLowerCase();
          if (norm && !seen.has(key)) {
            seen.add(key);
            suggestions.push(norm);
          }
          if (suggestions.length >= 10) break;
        }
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
    setEdgeCacheHeaders(res, 600, 1200, 300);
    const videoId = req.params.videoId?.trim() || '';
    if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
      return res.status(400).json({ error: 'Invalid videoId.' });
    }
    const cacheKey = `yt:meta:dims:v1:${videoId}`;
    const cached = ytCache.get<Record<string, unknown>>(cacheKey);
    if (cached) {
      return res.json(cached.value);
    }
    try {
      const dims = await fetchVideoDimensions(videoId);
      const payload = { videoId, ...dims };
      ytCache.set(cacheKey, payload, 3600, 0);
      return res.json(payload);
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

  // Progressive MP4 / Audio Offline Stream Proxy (for Offline Local Device Storage / IndexedDB)
  const offlineStreamPaths = [
    '/api/offline-stream',
    '/api/offline-stream/:videoId',
    '/api/download',
    '/api/download/:videoId',
    '/api/stream',
    '/api/stream/:videoId',
    '/api/youtube/download/:videoId',
  ];
  for (const routePath of offlineStreamPaths) {
    app.options(routePath, (req, res) => {
      void handleOfflineMediaStream(req, res);
    });
    app.head(routePath, (req, res) => {
      void handleOfflineMediaStream(req, res);
    });
    app.get(routePath, (req, res) => {
      void handleOfflineMediaStream(req, res);
    });
  }

  // Subscribed Channels Notifications Feed (checks latest uploads from subscribed channels, cached 3 min)
  app.get('/api/youtube/notifications', async (req, res) => {
    const rawChannels = typeof req.query.channels === 'string' ? req.query.channels : '';
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const channelIds = Array.from(
      new Set(
        rawChannels
          .split(',')
          .map((s) => s.trim())
          .filter((id) => /^[a-zA-Z0-9_-]{4,128}$/.test(id))
      )
    ).slice(0, 25);

    if (channelIds.length === 0) {
      setEdgeCacheHeaders(res, 30, 120);
      return res.json({ items: [], fetchedAt: new Date().toISOString() });
    }

    const cacheKey = `yt:notifications:v1:${[...channelIds].sort().join(',')}`;
    if (!forceRefresh) {
      const cached = ytCache.get<{ items: YouTubeVideo[]; fetchedAt: string }>(cacheKey);
      if (cached) {
        setEdgeCacheHeaders(res, 60, 180);
        return res.json({ ...cached.value, cacheHit: true });
      }
    }

    try {
      const results = await Promise.allSettled(
        channelIds.map((chId) => fetchChannelFeed(chId, undefined, { forceRefresh }))
      );
      const merged = new Map<string, YouTubeVideo>();
      for (const r of results) {
        if (r.status === 'fulfilled') {
          for (const vid of r.value.slice(0, 6)) {
            if (!merged.has(vid.id)) {
              merged.set(vid.id, vid);
            }
          }
        }
      }
      const sorted = Array.from(merged.values())
        .sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0))
        .slice(0, 30);
      const enriched = sorted.length > 0 ? await enrichVideosWithRealChannelStats(sorted) : [];
      const payload = { items: enriched, fetchedAt: new Date().toISOString() };
      ytCache.set(cacheKey, payload, 3 * 60, 1);
      if (forceRefresh) {
        setNoCacheHeaders(res);
      } else {
        setEdgeCacheHeaders(res, 60, 180);
      }
      return res.json({ ...payload, cacheHit: false });
    } catch {
      return res.status(500).json({ error: 'Failed loading channel notifications.' });
    }
  });

  // Live YouTube Shorts Feed (Mixed All-Category ចម្រុះ, strictly < 60 seconds, Continuous Infinite Stream)
  app.get('/api/youtube/shorts', async (req, res) => {
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    if (forceRefresh) {
      setNoCacheHeaders(res);
    } else {
      setEdgeCacheHeaders(res, 300, 600, 60);
    }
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
  // Strictly prioritizes the active video's language (Khmer vs English) and semantic category
  app.get('/api/youtube/related', async (req, res) => {
    setEdgeCacheHeaders(res, 300, 600, 60);
    const videoId = typeof req.query.videoId === 'string' ? req.query.videoId.trim().slice(0, 32) : '';
    const rawTitle = typeof req.query.title === 'string' ? req.query.title.normalize('NFC').trim().slice(0, 140) : '';
    const rawChannelTitle =
      typeof req.query.channelTitle === 'string'
        ? req.query.channelTitle.normalize('NFC').trim().slice(0, 80)
        : '';
    const rawCategory = typeof req.query.category === 'string' ? req.query.category : 'all';
    const requestedCategory: VideoCategory = ALLOWED_CATEGORIES.includes(rawCategory as VideoCategory)
      ? (rawCategory as VideoCategory)
      : 'all';
    const rawVideoLang = typeof req.query.videoLang === 'string' ? req.query.videoLang.trim().toLowerCase() : '';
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

    const anchorVideo = {
      id: videoId,
      title: rawTitle,
      titleKm: rawTitle,
      channelId: '',
      channelTitle: rawChannelTitle,
      description: '',
      category: (requestedCategory === 'all' ? 'trending' : requestedCategory) as Exclude<VideoCategory, 'all'>,
      tags: [] as string[],
    };
    const videoLang: 'km' | 'en' =
      rawVideoLang === 'km' || rawVideoLang === 'en'
        ? rawVideoLang
        : detectVideoLanguage(anchorVideo);
    const inferredCategory = inferVideoSemanticCategory(anchorVideo);
    const effectiveCategory: VideoCategory =
      requestedCategory !== 'all' && requestedCategory !== 'trending'
        ? requestedCategory
        : inferredCategory;

    const cleanedWords = rawTitle
      .replace(/[\[\](){}|•\-_#@!?.,/\\]+/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 2)
      .slice(0, 4)
      .join(' ');

    const ENGLISH_CATEGORY_FALLBACKS: Partial<Record<VideoCategory, string>> = {
      music: 'Top global music hits lofi chill',
      khmer_songs: 'Khmer music MV official',
      kun_khmer: 'Kun Khmer boxing full fight highlights',
      khmer_drama: 'Khmer drama series full episode',
      dubbed_drama: 'Chinese Thai dubbed drama full episode',
      drama: 'Full drama series episode',
      movies: 'Action movie official trailer full',
      cartoons: 'Cartoon full episodes animation',
      news: 'World breaking news today',
      football: 'Cambodia Premier League football match highlights',
      sports: 'Football match highlights',
      gaming: 'Gaming gameplay trailer mobile legends pubg',
      tech: 'Tech smartphone review',
      food: 'Phnom Penh street food review',
      travel: 'Cambodia travel Angkor Wat vlog',
      comedy: 'Comedy show highlights',
      education: 'Educational podcast science tutorial',
      trending: 'Popular trending videos today',
    };

    const langAlignedCategoryQuery =
      videoLang === 'km'
        ? CATEGORY_STRICT_QUERIES[effectiveCategory as Exclude<VideoCategory, 'all'>]?.[
            (page - 1) %
              Math.max(1, CATEGORY_STRICT_QUERIES[effectiveCategory as Exclude<VideoCategory, 'all'>]?.length ?? 1)
          ] || CATEGORY_DISCOVERY_QUERIES[effectiveCategory]
        : ENGLISH_CATEGORY_FALLBACKS[effectiveCategory] || 'Top global trending videos';

    const queryTerm =
      page === 1 && cleanedWords
        ? videoLang === 'km' && !/[\u1780-\u17FF]/.test(cleanedWords)
          ? `${cleanedWords} Khmer`
          : cleanedWords
        : page === 2 && rawChannelTitle
          ? `${rawChannelTitle} ${effectiveCategory.replace('_', ' ')}`.trim()
          : langAlignedCategoryQuery || cleanedWords || pickRandomFeedKeywords(1)[0];

    try {
      let candidates: YouTubeVideo[] = [];

      if (apiKeyManager.hasActiveKeys() && page <= 3 && !quotaManager.isCircuitBreakerTripped('search_list')) {
        const apiRes = await searchVideosViaDataApi({
          query: queryTerm,
          category: effectiveCategory,
          maxResults: 30,
          order: page % 2 === 0 ? 'date' : 'relevance',
          forceSearch: true,
        });
        if (apiRes && apiRes.items.length > 0) {
          candidates = apiRes.items;
        }
      }

      if (candidates.length === 0) {
        candidates = await searchLivePublicYouTube(queryTerm, effectiveCategory, 'videos', {
          sort: page % 2 === 0 ? 'date' : 'relevance',
          page,
          targetCount: 32,
        });
      }

      if (candidates.length < 8) {
        const secondary = await searchLivePublicYouTube(
          langAlignedCategoryQuery,
          effectiveCategory,
          'videos',
          {
            sort: 'relevance',
            page: Math.max(1, page),
            targetCount: 24,
          }
        ).catch(() => [] as YouTubeVideo[]);
        candidates = [...candidates, ...secondary];
      }

      if (candidates.length === 0) {
        const rss = await getAutoFetchedYouTubeVideos(effectiveCategory);
        candidates = rss.items;
      }

      // Rank candidates by language & category match with the active video first
      const rankedCandidates = [...prioritizeLatestAndTrending(candidates)].sort(
        (a, b) => scoreRelatedVideoMatch(anchorVideo, b) - scoreRelatedVideoMatch(anchorVideo, a)
      );

      const filtered: YouTubeVideo[] = [];
      const seen = new Set<string>(excludeSet);
      for (const item of rankedCandidates) {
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
    const rateCheck = quotaManager.checkRateLimit(getClientRateKey(req));
    if (!rateCheck.allowed) {
      setNoCacheHeaders(res);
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

    if (forceRefresh || useRandomKeywords) {
      setNoCacheHeaders(res);
    } else {
      setEdgeCacheHeaders(res, 300, 600, 60);
    }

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

    // 2. Direct YouTube Channel URL, Channel ID (`UC...`), or `@handle`
    const directChannelHandleMatch = rawQuery
      .trim()
      .match(/^(?:https?:\/\/(?:www\.|m\.)?youtube\.com\/)?(@[a-zA-Z0-9._-]{2,80})\/?(?:videos|shorts|streams|live|playlists)?$/i);
    const directChannelInput =
      extractYouTubeChannelId(rawQuery) ?? (directChannelHandleMatch ? directChannelHandleMatch[1] : null);
    if (directChannelInput) {
      const resolvedChannelId = await resolveYouTubeChannelId(directChannelInput);
      const searchPageToken =
        typeof req.query.pageToken === 'string' &&
        /^[a-zA-Z0-9_:%+=./|-]{1,1024}$/.test(req.query.pageToken.trim())
          ? req.query.pageToken.trim()
          : undefined;
      const isItToken = Boolean(searchPageToken && searchPageToken.startsWith('it_'));
      const apiUploads = !isItToken
        ? await fetchChannelUploadsViaDataApi(resolvedChannelId, {
            pageToken: searchPageToken,
            maxPages: 1,
          })
        : null;
      const liveFull =
        apiUploads && apiUploads.items.length > 0
          ? null
          : await fetchChannelFullLive(resolvedChannelId, {
              pageToken: searchPageToken,
              tab: 'all',
              sort: 'latest',
              forceRefresh,
            });
      const rawChannelVideos =
        apiUploads && apiUploads.items.length > 0
          ? apiUploads.items
          : (liveFull?.items ?? []);
      const channelVideos = await enrichVideosWithRealChannelStats(rawChannelVideos);
      const directSource =
        apiUploads && apiUploads.items.length > 0 ? 'youtube_data_api' : 'youtube_auto_feed';
      const nextTok =
        apiUploads && apiUploads.items.length > 0
          ? apiUploads.nextPageToken
          : (liveFull?.nextPageToken ?? null);
      const more =
        apiUploads && apiUploads.items.length > 0
          ? apiUploads.hasMore
          : Boolean(liveFull?.hasMore && liveFull?.nextPageToken);
      const log = quotaManager.recordUsage({
        bucketName: 'general_units',
        endpoint: `channel.full (${resolvedChannelId.slice(0, 12)})`,
        unitsUsed: directSource === 'youtube_data_api' ? 2 : 1,
        cacheHit: false,
        source: directSource,
      });
      return res.json({
        items: channelVideos,
        shorts: channelVideos.filter((v) => v.isShort),
        nextPageToken: nextTok,
        hasMore: more,
        cacheHit: false,
        cacheKey: `yt:channel:${resolvedChannelId}:uploads:${searchPageToken || 'p1'}`,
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
    setEdgeCacheHeaders(res, 600, 1200, 120);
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

  // Channel Uploads via Data API v3 Pool or Complete Live Innertube + Uploads Playlist Feed
  app.get('/api/youtube/channel/:channelId/uploads', async (req, res) => {
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    if (forceRefresh) {
      setNoCacheHeaders(res);
    } else {
      setEdgeCacheHeaders(res, 300, 600, 60);
    }

    const rawChannelParam = req.params.channelId.trim();
    if (!/^(?:@[a-zA-Z0-9._-]{2,80}|[a-zA-Z0-9_-]{4,128})$/.test(rawChannelParam)) {
      return res.status(400).json({ error: 'Invalid channel ID or @handle format.' });
    }

    const rawTab = typeof req.query.tab === 'string' ? req.query.tab.trim().toLowerCase() : 'all';
    const tab: 'all' | 'long_videos' | 'shorts' | 'vlogs' =
      rawTab === 'long_videos' || rawTab === 'shorts' || rawTab === 'vlogs' ? rawTab : 'all';

    const rawSort =
      typeof req.query.sort === 'string' ? req.query.sort.trim().toLowerCase() : 'latest';
    const sort: 'latest' | 'popular' | 'oldest' =
      rawSort === 'popular' || rawSort === 'oldest' ? rawSort : 'latest';

    let pageToken: string | undefined;
    if (typeof req.query.pageToken === 'string' && req.query.pageToken.trim()) {
      const candidateToken = req.query.pageToken.trim();
      if (!/^[a-zA-Z0-9_:%+=./|-]{1,1024}$/.test(candidateToken)) {
        return res.status(400).json({ error: 'Invalid pageToken format.' });
      }
      pageToken = candidateToken;
    }

    const channelTitleHint =
      typeof req.query.channelTitle === 'string'
        ? req.query.channelTitle.normalize('NFC').trim().slice(0, 140)
        : undefined;

    // Resolve any @handle or placeholder channelId to its canonical UC... ID globally
    const channelId = await resolveYouTubeChannelId(rawChannelParam, channelTitleHint);

    type ChannelUploadsPayload = {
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

    const cacheKey = `yt:channel:v5:${channelId}:${tab}:${sort}:${pageToken || 'p1'}`;
    if (!forceRefresh) {
      const cached = ytCache.get<ChannelUploadsPayload>(cacheKey);
      if (cached) {
        const log = quotaManager.recordUsage({
          bucketName: 'general_units',
          endpoint: `channel.uploads (${tab}/${sort})`,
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

    const isShortDuration = (v: YouTubeVideo): boolean => {
      if (v.isShort) return true;
      const d = (v.duration || '').trim().toUpperCase();
      if (!d || d === 'LIVE') return false;
      const parts = d.split(':').map((p) => Number.parseInt(p, 10));
      if (parts.some((n) => !Number.isFinite(n) || n < 0)) return false;
      const sec =
        parts.length === 2
          ? parts[0] * 60 + parts[1]
          : parts.length === 3
            ? parts[0] * 3600 + parts[1] * 60 + parts[2]
            : 0;
      return sec > 0 && sec < 60;
    };

    // 1. Primary for newest-first All/Long Videos: YouTube Data API v3 paginated uploads playlist (50 videos/page = 1 unit)
    const isInnertubeToken = Boolean(pageToken && pageToken.startsWith('it_'));
    const canUseDataApi =
      !isInnertubeToken && sort === 'latest' && (tab === 'all' || tab === 'long_videos');
    const apiUploads = canUseDataApi
      ? await fetchChannelUploadsViaDataApi(channelId, { pageToken, maxPages: 1 })
      : null;

    let payload: ChannelUploadsPayload;
    let source: 'youtube_data_api' | 'youtube_auto_feed' = 'youtube_auto_feed';

    if (apiUploads && (apiUploads.items.length > 0 || apiUploads.channel || apiUploads.hasMore)) {
      source = 'youtube_data_api';
      const enrichedAll = await enrichVideosWithRealChannelStats(apiUploads.items);
      const filteredItems =
        tab === 'long_videos' ? enrichedAll.filter((v) => !isShortDuration(v)) : enrichedAll;
      const fallbackChannel = {
        channelId,
        channelTitle: enrichedAll[0]?.channelTitle || channelTitleHint || 'Channel',
        avatarUrl: enrichedAll[0]?.channelAvatarUrl || '',
        bannerUrl: '',
        subscriberCount: enrichedAll[0]?.subscriberCount || '',
        totalVideoCount: enrichedAll.length,
        description: '',
        uploadsPlaylistId: channelId.startsWith('UC') ? `UU${channelId.slice(2)}` : channelId,
      };
      const chMeta = apiUploads.channel
        ? {
            ...apiUploads.channel,
            totalVideoCount: Math.max(apiUploads.channel.totalVideoCount, enrichedAll.length),
          }
        : fallbackChannel;

      payload = {
        channel: chMeta,
        items: filteredItems,
        playlists: apiUploads.playlists,
        nextPageToken: apiUploads.nextPageToken,
        hasMore: apiUploads.hasMore,
      };
    } else {
      // 2. Live paginated InnerTube channel fetcher (supports native Latest/Popular/Oldest sort chips + Videos/Shorts/Vlogs/All tabs)
      const liveFull = await fetchChannelFullLive(channelId, {
        channelTitle: channelTitleHint,
        pageToken,
        tab,
        sort,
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

    if (payload.items.length > 0 || payload.hasMore) {
      ytCache.set(cacheKey, payload, 10 * 60, 1);
    }

    const log = quotaManager.recordUsage({
      bucketName: 'general_units',
      endpoint: `channel.uploads (${tab}/${sort})`,
      unitsUsed: source === 'youtube_data_api' ? (pageToken ? 1 : 3) : 1,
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
    setEdgeCacheHeaders(res, 300, 600, 60);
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

    // SSR-cached index.html fallback in dev mode (injects cached initial Home feed snapshot)
    app.get('*', async (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.includes('.')) {
        return next();
      }
      try {
        const templatePath = path.resolve(__dirname, 'index.html');
        let html = fs.readFileSync(templatePath, 'utf-8');
        html = await vite.transformIndexHtml(req.originalUrl, html);
        const ssrPayload = await getSsrInitialHomePayload();
        html = injectSsrPayloadIntoHtml(html, ssrPayload);
        res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8').send(html);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const distIndexPath = path.join(distDir, 'index.html');
    const baseDistHtml = fs.existsSync(distIndexPath)
      ? fs.readFileSync(distIndexPath, 'utf-8')
      : null;
    app.get('/.well-known/assetlinks.json', (_req, res) => {
      const assetLinksPath = path.join(distDir, '.well-known', 'assetlinks.json');
      if (fs.existsSync(assetLinksPath)) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.sendFile(assetLinksPath);
        return;
      }
      res.status(404).json({ error: 'assetlinks.json not found' });
    });
    app.use(express.static(distDir, { index: false, maxAge: '1h', dotfiles: 'allow' }));
    app.get('*', async (_req, res) => {
      if (baseDistHtml) {
        const ssrPayload = await getSsrInitialHomePayload();
        const rendered = injectSsrPayloadIntoHtml(baseDistHtml, ssrPayload);
        setEdgeCacheHeaders(res, 300, 600, 30);
        res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8').send(rendered);
        return;
      }
      res.sendFile(distIndexPath);
    });
  }

  // Warm SSR Home feed cache asynchronously on server startup
  void warmSsrHomeFeedCache();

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
