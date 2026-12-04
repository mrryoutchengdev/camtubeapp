import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR =
  process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME
    ? path.join(os.tmpdir(), 'camtube-data')
    : path.resolve(__dirname, '..', '..', 'data');
const KEYWORDS_FILE = path.join(DATA_DIR, 'feed_keywords.json');
let inMemoryKeywordsConfig: FeedKeywordsConfig | null = null;

export interface FeedKeywordsConfig {
  updatedAt: string;
  keywords: string[];
}

const DEFAULT_KEYWORDS: string[] = [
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
];

const MAX_KEYWORDS = 500;
const MAX_KEYWORD_LEN = 100;

const KHMER_UNICODE_REGEX = /[\u1780-\u17FF]/;

export function containsKhmerUnicode(text: string): boolean {
  return KHMER_UNICODE_REGEX.test(text);
}

/**
 * Sanitizes a keyword while strictly preserving Khmer Unicode (\u1780-\u17FF),
 * zero-width Khmer word separators (\u200B), and all non-ASCII scripts.
 */
function sanitizeKeyword(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_KEYWORD_LEN);
}

/**
 * Checks whether a user search input is a genuine discovery keyword
 * (supports Khmer Unicode \u1780-\u17FF and English; excludes URLs, raw 11-char
 * YouTube video IDs, UC channel IDs, and 1-char noise).
 */
export function isCapturableSearchKeyword(raw: string): boolean {
  const clean = sanitizeKeyword(raw);
  if (clean.length < 2) return false;
  if (/^https?:\/\//i.test(clean)) return false;
  if (/(?:youtube\.com|youtu\.be)\//i.test(clean)) return false;
  if (/^UC[a-zA-Z0-9_-]{18,32}$/.test(clean)) return false;
  // Skip single-token raw 11-character YouTube video IDs (mixed case/digits/underscore/hyphen)
  if (
    !containsKhmerUnicode(clean) &&
    /^[a-zA-Z0-9_-]{11}$/.test(clean) &&
    /[0-9_-]/.test(clean) &&
    /[A-Z]/.test(clean) &&
    /[a-z]/.test(clean)
  ) {
    return false;
  }
  return true;
}

function dedupeKeywords(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const clean = sanitizeKeyword(item);
    if (!clean) continue;
    const norm = clean.normalize('NFC').toLowerCase();
    if (!seen.has(norm)) {
      seen.add(norm);
      out.push(clean);
    }
    if (out.length >= MAX_KEYWORDS) break;
  }
  return out;
}

function writeConfigAtomic(config: FeedKeywordsConfig): void {
  inMemoryKeywordsConfig = config;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tempPath = `${KEYWORDS_FILE}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tempPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
    fs.renameSync(tempPath, KEYWORDS_FILE);
  } catch {
    // Keep in-memory fallback on read-only filesystems
  }
}

function ensureKeywordsFile(): FeedKeywordsConfig {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (!fs.existsSync(KEYWORDS_FILE)) {
      const initial: FeedKeywordsConfig = inMemoryKeywordsConfig ?? {
        updatedAt: new Date().toISOString(),
        keywords: [...DEFAULT_KEYWORDS],
      };
      writeConfigAtomic(initial);
      return initial;
    }

    const raw = fs.readFileSync(KEYWORDS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<FeedKeywordsConfig> | string[];
    const rawList = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.keywords)
        ? parsed.keywords
        : [];
    const cleaned = dedupeKeywords(rawList.map((k) => String(k)));
    if (cleaned.length === 0) {
      const reset: FeedKeywordsConfig = {
        updatedAt: new Date().toISOString(),
        keywords: [...DEFAULT_KEYWORDS],
      };
      writeConfigAtomic(reset);
      return reset;
    }
    const loaded: FeedKeywordsConfig = {
      updatedAt:
        !Array.isArray(parsed) && typeof parsed?.updatedAt === 'string'
          ? parsed.updatedAt
          : new Date().toISOString(),
      keywords: cleaned,
    };
    inMemoryKeywordsConfig = loaded;
    return loaded;
  } catch {
    if (inMemoryKeywordsConfig) {
      return inMemoryKeywordsConfig;
    }
    const fallback: FeedKeywordsConfig = {
      updatedAt: new Date().toISOString(),
      keywords: [...DEFAULT_KEYWORDS],
    };
    inMemoryKeywordsConfig = fallback;
    return fallback;
  }
}

export function getFeedKeywordsConfig(): FeedKeywordsConfig {
  return ensureKeywordsFile();
}

export function getFeedKeywords(): string[] {
  return ensureKeywordsFile().keywords;
}

/**
 * Automatically captures a user search query and appends it to data/feed_keywords.json
 * if it is a valid search term and does not already exist in the JSON keyword list.
 */
export function captureSearchKeyword(rawQuery: string): {
  added: boolean;
  keyword: string | null;
  keywords: string[];
} {
  if (!isCapturableSearchKeyword(rawQuery)) {
    return { added: false, keyword: null, keywords: getFeedKeywords() };
  }
  const clean = sanitizeKeyword(rawQuery);
  const result = addFeedKeywords([clean]);
  return {
    added: result.added.length > 0,
    keyword: result.added[0] ?? clean,
    keywords: result.keywords,
  };
}

export function addFeedKeywords(inputs: string[]): {
  added: string[];
  keywords: string[];
} {
  const current = ensureKeywordsFile();
  const existingSet = new Set(current.keywords.map((k) => k.toLowerCase()));
  const added: string[] = [];

  for (const raw of inputs) {
    const clean = sanitizeKeyword(raw);
    if (!clean) continue;
    const norm = clean.toLowerCase();
    if (!existingSet.has(norm) && current.keywords.length + added.length < MAX_KEYWORDS) {
      existingSet.add(norm);
      added.push(clean);
    }
  }

  const nextList = [...current.keywords, ...added];
  if (added.length > 0) {
    writeConfigAtomic({
      updatedAt: new Date().toISOString(),
      keywords: nextList,
    });
  }

  return { added, keywords: nextList };
}

export function replaceFeedKeywords(inputs: string[]): {
  ok: boolean;
  keywords: string[];
  error?: string;
} {
  const cleaned = dedupeKeywords(inputs);
  if (cleaned.length === 0) {
    return {
      ok: false,
      keywords: getFeedKeywords(),
      error: 'Please provide at least one valid keyword.',
    };
  }
  writeConfigAtomic({
    updatedAt: new Date().toISOString(),
    keywords: cleaned,
  });
  return { ok: true, keywords: cleaned };
}

export function removeFeedKeyword(indexOrText: string): {
  removed: string | null;
  keywords: string[];
} {
  const current = ensureKeywordsFile();
  const cleanTarget = indexOrText.trim();
  let removeIdx = -1;

  if (/^\d+$/.test(cleanTarget)) {
    const oneBased = Number.parseInt(cleanTarget, 10) - 1;
    if (oneBased >= 0 && oneBased < current.keywords.length) {
      removeIdx = oneBased;
    }
  } else {
    const lower = cleanTarget.toLowerCase();
    removeIdx = current.keywords.findIndex((k) => k.toLowerCase() === lower);
  }

  if (removeIdx < 0) {
    return { removed: null, keywords: current.keywords };
  }

  const [removed] = current.keywords.splice(removeIdx, 1);
  const finalKeywords = current.keywords.length > 0 ? current.keywords : [...DEFAULT_KEYWORDS];
  writeConfigAtomic({
    updatedAt: new Date().toISOString(),
    keywords: finalKeywords,
  });

  return { removed, keywords: finalKeywords };
}

export function pickRandomFeedKeywords(count = 2): string[] {
  const pool = [...getFeedKeywords()];
  // Fisher-Yates shuffle
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, Math.max(1, Math.min(count, pool.length)));
}

export function getFeedKeywordsJsonString(): string {
  return JSON.stringify(getFeedKeywordsConfig().keywords, null, 2);
}

// Initialize feed_keywords.json on module import so file exists immediately
ensureKeywordsFile();
