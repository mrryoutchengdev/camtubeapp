import type { VideoCategory, YouTubeVideo } from '../types.ts';

/**
 * Curated Trending Searches in Cambodia (Khmer + English).
 * Displayed as clickable chips when focusing the Search bar before typing
 * and indexed for instant bilingual autocomplete.
 */
export const TRENDING_SEARCH_KEYWORDS: readonly string[] = [
  'វីដេអូតុក្កតា និយាយខ្មែរ full episode',
  'តុក្កតា និយាយខ្មែរ ពេញរឿង',
  'Cartoon full episodes animation',
  'Khmer music MV 2026',
  'VannDa official',
  'រឿងភាគខ្មែរ ពេញរឿង full',
  'Cambodia news today',
  'Khmer acoustic song',
  'Phnom Penh street food',
  'Top global music hits',
  'Lofi chill study music',
  'Football match highlights',
  'Tech smartphone review',
  'Gaming trailer gameplay',
  'Cambodia travel Angkor Wat',
  'Khmer comedy show full',
  'ចម្រៀងខ្មែរល្បីៗ ក្នុង TikTok 2026',
  'រឿងភាគថៃ និយាយខ្មែរ ពេញរឿង',
  'រឿងភាគចិន និយាយខ្មែរ ពេញរឿង',
  'ចម្រៀង មរតកដើម Remix',
  'ចម្រៀងបុរាណ និងសម័យ អកកេះ',
  'Town Production official',
  'Galaxy Navatra official',
  'Hang Meas HDTV official',
  'ព័ត៌មានជាតិ និងអន្តរជាតិក្តៅៗ',
  'Cambodia Premier League highlights',
  'វីដេអូកំប្លែងខ្លីៗ ផ្ទុះសំណើច',
  'រៀនធ្វើម្ហូបខ្មែរ ងាយៗ',
  'ដំណើរទេសចរណ៍ បោះតង់ ធម្មជាតិខ្មែរ',
  'Podcast និយាយចែករំលែកចំណេះដឹង',
  'វីដេអូកម្សាន្ត និង Reaction',
  'ចម្រៀងមនោសញ្ចេតនា ជ្រើសរើស',
  'ការប្រកួតគុនខ្មែរ បន្តផ្ទាល់ full match',
  'តុក្កតា anime និយាយខ្មែរ full',
] as const;

const KHMER_SCRIPT_RE = /[\u1780-\u17FF]/;
const KHMER_ROMANIZED_RE =
  /\b(khmer|cambodia|cambodian|phnom\s*penh|angkor|vannda|g-?devith|tena|baramey|hang\s*meas|rhm|galaxy\s*navatra|town\s*production|sunday\s*production|kun\s*khmer|pleng\s*sot|preap\s*sovath|meas\s*soksophea|sinn\s*sisamouth|ros\s*sereysothea|pnn|cnc|btv|fresh\s*news|bayon|cpl)\b/i;

export function normalizeBilingualText(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Matches candidates against a Khmer or English query using prefix, word-boundary,
 * substring, and multi-token matching so both Khmer script and English autocomplete smoothly.
 */
export function rankBilingualSuggestions(
  query: string,
  candidates: readonly string[],
  limit = 10
): string[] {
  const needle = normalizeBilingualText(query);
  if (!needle) return [];
  const tokens = needle.split(/\s+/).filter(Boolean);

  const scored: Array<{ text: string; score: number; index: number }> = [];
  const seen = new Set<string>();

  candidates.forEach((raw, index) => {
    const clean = raw.normalize('NFC').trim();
    if (!clean) return;
    const norm = normalizeBilingualText(clean);
    if (!norm || seen.has(norm)) return;

    let score = 0;
    if (norm === needle) {
      score = 120;
    } else if (norm.startsWith(needle)) {
      score = 100;
    } else if (norm.includes(` ${needle}`)) {
      score = 80;
    } else if (norm.includes(needle)) {
      score = 65;
    } else if (tokens.length > 1 && tokens.every((tok) => norm.includes(tok))) {
      score = 50;
    }

    if (score > 0) {
      seen.add(norm);
      scored.push({ text: clean, score, index });
    }
  });

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.slice(0, limit).map((item) => item.text);
}

/**
 * Detects whether a video is primarily Khmer/Cambodian ('km') or English/International ('en').
 */
export function detectVideoLanguage(
  video: Pick<YouTubeVideo, 'title' | 'titleKm' | 'channelTitle' | 'description' | 'tags'>
): 'km' | 'en' {
  const primaryText = `${video.title || ''} ${video.titleKm || ''} ${video.channelTitle || ''}`;
  if (KHMER_SCRIPT_RE.test(primaryText)) return 'km';
  const combined = `${primaryText} ${video.description || ''} ${(video.tags || []).join(' ')}`;
  if (KHMER_SCRIPT_RE.test(combined) || KHMER_ROMANIZED_RE.test(combined)) {
    return 'km';
  }
  return 'en';
}

/**
 * Infers the most specific semantic category for a video so related videos
 * and continuous auto-play stay tightly aligned with what the user is watching.
 */
export function inferVideoSemanticCategory(
  video: Pick<YouTubeVideo, 'title' | 'titleKm' | 'channelTitle' | 'description' | 'category' | 'tags'>
): Exclude<VideoCategory, 'all'> {
  const txt = normalizeBilingualText(
    `${video.title || ''} ${video.titleKm || ''} ${video.channelTitle || ''} ${video.description || ''} ${(video.tags || []).join(' ')}`
  );

  if (/(គុនខ្មែរ|kun\s*khmer|ប្រដាល់|boxing\s*khmer|town\s*boxing|mas\s*fight|kickboxing\s*khmer)/i.test(txt)) {
    return 'kun_khmer';
  }
  if (/(karaoke|ខារ៉ាអូខេ|ភ្លេងសុទ្ធ|pleng\s*sot|sing\s*along|ការ៉ាអូខេ)/i.test(txt)) {
    return 'karaoke';
  }
  if (/(cartoon|តុក្កតា|animation|animated|anime|tom\s*(and|&)\s*jerry|doraemon|oggy|disney|pixar|peppa|cocomelon|និទានរឿង)/i.test(txt)) {
    return 'cartoons';
  }
  if (/(fresh\s*news|voa\s*khmer|rfa\s*khmer|bbc\s*news|breaking\s*news|ព័ត៌មាន|cambodia\s*news|cnc\s*news|btv\s*news|hang\s*meas\s*news|pnn\s*news)/i.test(txt)) {
    return 'news';
  }
  if (/(រឿងភាគចិន|រឿងភាគថៃ|រឿងចិន|រឿងថៃ|រឿងកូរ៉េ|thai\s*drama|chinese\s*drama|lakorn|cdrama|kdrama)/i.test(txt)) {
    return 'dubbed_drama';
  }
  if (/(រឿងភាគខ្មែរ|khmer\s*drama|រឿងភាគ|drama|series|ភាពយន្ត|រឿងកុន|សម្រាយរឿង|ពេញរឿង|និយាយខ្មែរ|dubbed|full\s*movie|episode\s*\d+|ep\s*\d+)/i.test(txt)) {
    return 'khmer_drama';
  }
  if (/(កំប្លែង|comedy|funny|prank|ផ្ទុះសំណើច|reaction)/i.test(txt)) {
    return 'comedy';
  }
  if (/(ម្ហូប|street\s*food|cooking|recipe|ធ្វើម្ហូប|អាហារ|mukbang|eating\s*show)/i.test(txt)) {
    return 'food';
  }
  if (/(ទេសចរណ៍|angkor\s*wat|travel|បោះតង់|camping|vlog\s*cambodia|koh\s*rong|siem\s*reap|kampot|mondulkiri)/i.test(txt)) {
    return 'travel';
  }
  if (/(podcast|ចែករំលែកចំណេះដឹង|ចំណេះដឹង|tutorial|learning|education|programming|coding|course)/i.test(txt)) {
    return 'education';
  }
  if (/(ចម្រៀង|បទថ្មី|មរតកដើម|អកកេះ|vannda|g-?devith|tena|hang\s*meas|galaxy\s*navatra|town\s*production|sunday\s*production|baramey|khmer\s*song|khmer\s*music|khmer\s*acoustic|khmer\s*remix)/i.test(txt)) {
    return 'khmer_songs';
  }
  if (/(football|soccer|premier\s*league|highlights|match|goal|fifa|champions\s*league|បាល់ទាត់)/i.test(txt)) {
    return 'football';
  }
  if (/(official\s*mv|music\s*video|lofi|chill\s*study|acoustic|remix|audio|song|lyrics|playlist\s*music)/i.test(txt)) {
    return detectVideoLanguage(video) === 'km' ? 'khmer_songs' : 'music';
  }
  if (/(gaming|gameplay|trailer|esports|mobile\s*legends|pubg|minecraft|gta|free\s*fire)/i.test(txt)) {
    return 'gaming';
  }
  if (/(smartphone|iphone|samsung|android|tech|review|laptop|ai\s+|បច្ចេកវិទ្យា)/i.test(txt)) {
    return 'tech';
  }

  return video.category && video.category !== 'trending' ? video.category : 'trending';
}

/**
 * Scores how closely a candidate video matches the active video's language and category
 * for the Up Next list and continuous Auto-Play queue.
 */
export function scoreRelatedVideoMatch(
  activeVideo: Pick<YouTubeVideo, 'id' | 'title' | 'titleKm' | 'channelId' | 'channelTitle' | 'description' | 'category' | 'tags'>,
  candidate: Pick<YouTubeVideo, 'id' | 'title' | 'titleKm' | 'channelId' | 'channelTitle' | 'description' | 'category' | 'tags' | 'viewCount' | 'publishedAt'>
): number {
  const activeLang = detectVideoLanguage(activeVideo);
  const candidateLang = detectVideoLanguage(candidate);
  const activeCat = inferVideoSemanticCategory(activeVideo);
  const candidateCat = inferVideoSemanticCategory(candidate);

  let score = 0;

  // Strong language affinity (Khmer <-> Khmer, English <-> English)
  if (activeLang === candidateLang) {
    score += 55;
  } else {
    score -= 20;
  }

  // Strong category affinity
  if (activeCat === candidateCat) {
    score += 45;
  } else if (
    (activeCat === 'khmer_songs' && (candidateCat === 'music' || candidateCat === 'karaoke')) ||
    (activeCat === 'music' && candidateCat === 'khmer_songs') ||
    ((activeCat === 'khmer_drama' || activeCat === 'dubbed_drama' || activeCat === 'drama' || activeCat === 'movies') &&
      (candidateCat === 'khmer_drama' || candidateCat === 'dubbed_drama' || candidateCat === 'drama' || candidateCat === 'movies')) ||
    ((activeCat === 'kun_khmer' || activeCat === 'football') && candidateCat === 'sports')
  ) {
    score += 22;
  }

  // Same channel bonus (keeps artist / show continuity high without monopolizing)
  if (activeVideo.channelId && candidate.channelId === activeVideo.channelId) {
    score += 14;
  }

  // Shared meaningful keyword overlap
  const activeTokens = new Set(
    normalizeBilingualText(`${activeVideo.title} ${activeVideo.titleKm}`)
      .split(/[\s\-_|•[\](){}!?.,/\\]+/)
      .filter((w) => w.length >= 2)
  );
  const candidateText = normalizeBilingualText(`${candidate.title} ${candidate.titleKm} ${candidate.channelTitle}`);
  let shared = 0;
  for (const tok of activeTokens) {
    if (candidateText.includes(tok)) {
      shared += 1;
      if (shared >= 4) break;
    }
  }
  score += shared * 6;

  // Mild popularity tiebreaker
  if (candidate.viewCount > 0) {
    score += Math.min(8, Math.log10(candidate.viewCount + 1));
  }

  return score;
}
