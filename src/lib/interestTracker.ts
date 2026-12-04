import type { YouTubeVideo } from '../types.ts';

const INTERESTS_STORAGE_KEY = 'camtube_user_interests_v1';
const MAX_TRACKED_TOPICS = 60;
const HALF_LIFE_MS = 14 * 24 * 60 * 60 * 1000; // 14-day gentle decay

interface InterestEntry {
  term: string;
  weight: number;
  updatedAt: number;
}

const STOP_WORDS = new Set([
  'official',
  'video',
  'music',
  'mv',
  'hd',
  '4k',
  'full',
  'new',
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'live',
  'audio',
  'lyrics',
  'lyric',
  'song',
  'songs',
  'youtube',
  'episode',
  'part',
  'ep',
  'ft',
  'feat',
  'prod',
  '2024',
  '2025',
  '2026',
]);

function cleanInterestTerm(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[|•·[\]()「」【】"“”'’!?.,:;~`@#$%^&*+=<>\\/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

function isTrackableTerm(term: string): boolean {
  if (term.length < 2 || term.length > 80) return false;
  if (/^https?:\/\//i.test(term)) return false;
  if (/^[0-9\s-]+$/.test(term)) return false;
  if (STOP_WORDS.has(term.toLowerCase())) return false;
  return true;
}

function loadEntries(): InterestEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(INTERESTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is InterestEntry =>
          Boolean(item) &&
          typeof (item as InterestEntry).term === 'string' &&
          typeof (item as InterestEntry).weight === 'number' &&
          typeof (item as InterestEntry).updatedAt === 'number'
      )
      .slice(0, MAX_TRACKED_TOPICS);
  } catch {
    return [];
  }
}

function saveEntries(entries: InterestEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      INTERESTS_STORAGE_KEY,
      JSON.stringify(entries.slice(0, MAX_TRACKED_TOPICS))
    );
  } catch {
    // Ignore storage quota errors
  }
}

function decayedWeight(entry: InterestEntry, now: number): number {
  const ageMs = Math.max(0, now - entry.updatedAt);
  const decayFactor = Math.pow(0.5, ageMs / HALF_LIFE_MS);
  return entry.weight * decayFactor;
}

function upsertInterests(terms: Array<{ raw: string; delta: number }>): void {
  const now = Date.now();
  const entries = loadEntries();
  const map = new Map<string, InterestEntry>();

  for (const item of entries) {
    const key = item.term.normalize('NFC').toLowerCase();
    const w = decayedWeight(item, now);
    if (w >= 0.25) {
      map.set(key, { term: item.term, weight: w, updatedAt: item.updatedAt });
    }
  }

  for (const { raw, delta } of terms) {
    const clean = cleanInterestTerm(raw);
    if (!isTrackableTerm(clean)) continue;
    const key = clean.toLowerCase();
    const existing = map.get(key);
    if (existing) {
      existing.weight = Math.min(100, existing.weight + delta);
      existing.updatedAt = now;
      existing.term = clean;
    } else {
      map.set(key, { term: clean, weight: delta, updatedAt: now });
    }
  }

  const sorted = Array.from(map.values())
    .sort((a, b) => b.weight - a.weight || b.updatedAt - a.updatedAt)
    .slice(0, MAX_TRACKED_TOPICS);

  saveEntries(sorted);
}

function extractVideoTopicPhrases(video: YouTubeVideo): string[] {
  const phrases: string[] = [];
  if (video.channelTitle && video.channelTitle.toLowerCase() !== 'youtube') {
    phrases.push(video.channelTitle);
  }

  // Keep a concise Khmer/English phrase from the video title without breaking Khmer Unicode
  const cleanedTitle = cleanInterestTerm(video.title);
  if (cleanedTitle) {
    const words = cleanedTitle
      .split(/[\s\u200B]+/)
      .filter((w) => w.length >= 2 && !STOP_WORDS.has(w.toLowerCase()));
    if (words.length >= 2) {
      phrases.push(words.slice(0, 3).join(' '));
    } else if (words.length === 1) {
      phrases.push(words[0]);
    }
  }

  if (Array.isArray(video.tags)) {
    for (const tag of video.tags.slice(0, 3)) {
      const cleanedTag = cleanInterestTerm(tag);
      if (isTrackableTerm(cleanedTag)) {
        phrases.push(cleanedTag);
      }
    }
  }

  return phrases;
}

export function recordSearchInterest(query: string): void {
  upsertInterests([{ raw: query, delta: 4.5 }]);
}

export function recordWatchInterest(video: YouTubeVideo): void {
  const phrases = extractVideoTopicPhrases(video);
  upsertInterests(
    phrases.map((phrase, idx) => ({
      raw: phrase,
      delta: idx === 0 ? 3.0 : 2.0,
    }))
  );
}

export function recordLikeInterest(video: YouTubeVideo): void {
  const phrases = extractVideoTopicPhrases(video);
  upsertInterests(
    phrases.map((phrase, idx) => ({
      raw: phrase,
      delta: idx === 0 ? 5.5 : 3.5,
    }))
  );
}

export function recordSubscribeInterest(channelTitle: string): void {
  upsertInterests([{ raw: channelTitle, delta: 5.0 }]);
}

/**
 * Returns up to `count` personalized interest keywords weighted toward recent & high-affinity
 * topics, adding mild randomized rotation among top candidates on refresh so the feed stays
 * both fresh and strongly aligned with what the user watches, likes, and searches.
 */
export function getPersonalizedInterestKeywords(count = 2, rotate = false): string[] {
  const now = Date.now();
  const ranked = loadEntries()
    .map((entry) => ({
      term: entry.term,
      score: decayedWeight(entry, now),
    }))
    .filter((item) => item.score >= 0.5)
    .sort((a, b) => b.score - a.score);

  if (ranked.length === 0) return [];

  if (!rotate || ranked.length <= count) {
    return ranked.slice(0, count).map((item) => item.term);
  }

  // Weighted random pick from top 10 user interests so Pull-to-Refresh feels fresh yet relevant
  const pool = ranked.slice(0, 10);
  const picked: string[] = [];
  const remaining = [...pool];

  while (picked.length < count && remaining.length > 0) {
    const totalWeight = remaining.reduce((sum, item) => sum + item.score, 0);
    let r = Math.random() * totalWeight;
    let chosenIdx = 0;
    for (let i = 0; i < remaining.length; i++) {
      r -= remaining[i].score;
      if (r <= 0) {
        chosenIdx = i;
        break;
      }
    }
    picked.push(remaining[chosenIdx].term);
    remaining.splice(chosenIdx, 1);
  }

  return picked;
}
