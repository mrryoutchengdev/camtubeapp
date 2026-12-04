import crypto from 'node:crypto';
import type { GeminiApiKeySource, GeminiApiKeyStatus, GeminiApiKeySummary } from '../types.ts';
import { decryptToken, encryptToken } from './crypto.ts';
import { sqliteDb } from './db.ts';

interface StoredGeminiKeyRow {
  id: string;
  label: string;
  masked_key: string;
  key_hash: string;
  encrypted_key: string;
  iv: string;
  auth_tag: string;
  status: GeminiApiKeyStatus;
  last_error_code: number | null;
  last_error_message: string;
  error_count: number;
  request_count: number;
  daily_request_count: number;
  daily_usage_date: string;
  last_used_at: string | null;
  cooldown_until: string | null;
  created_at: string;
  updated_at: string;
}

interface EnvRuntimeState {
  status: GeminiApiKeyStatus;
  lastErrorCode: number | null;
  lastErrorMessage: string;
  errorCount: number;
  requestCount: number;
  dailyRequestCount: number;
  dailyUsageDate: string;
  lastUsedAt: string | null;
  cooldownUntilMs: number | null;
  createdAt: string;
}

export interface GeminiKeyCandidateMeta {
  id: string;
  source: GeminiApiKeySource;
  priority: number;
  label: string;
  maskedKey: string;
}

interface ResolvedGeminiCandidate extends GeminiKeyCandidateMeta {
  rawKey: string;
  keyHash: string;
}

export interface GeminiExecutionSuccess<T> {
  ok: true;
  data: T;
  source: GeminiApiKeySource;
  priority: number;
  keyId: string;
  maskedKey: string;
  attempts: number;
}

export interface GeminiExecutionFailure {
  ok: false;
  reason: 'no_keys' | 'all_exhausted' | 'upstream_error' | 'network_error';
  lastStatus?: number;
  lastMessage?: string;
  attempts: number;
}

export type GeminiExecutionResult<T> = GeminiExecutionSuccess<T> | GeminiExecutionFailure;

export interface GeminiPoolStats {
  primaryEnvConfigured: boolean;
  primaryEnvStatus: GeminiApiKeyStatus | 'unconfigured';
  activeSource: GeminiApiKeySource | 'none';
  envFallbackCount: number;
  dbFallbackCount: number;
  total: number;
  active: number;
  quotaExceeded: number;
  error: number;
  totalDailyRequests: number;
  usageDate: string;
}

export interface GeminiAllKeysExhaustedContext {
  totalKeys: number;
  quotaExceededCount: number;
  errorCount: number;
  lastErrorCode?: number;
  lastErrorMessage?: string;
}

export interface GeminiChatMessage {
  role: 'user' | 'model';
  text: string;
}

export interface GeminiGenerateTextOptions {
  model?: string;
  systemInstruction?: string;
  history?: GeminiChatMessage[];
  thinkingLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
  responseMimeType?: 'text/plain' | 'application/json';
  timeoutMs?: number;
}

export interface GeminiFunctionDeclaration {
  name: string;
  description: string;
  parameters: {
    type: 'OBJECT';
    properties: Record<
      string,
      {
        type: 'STRING' | 'NUMBER' | 'INTEGER' | 'BOOLEAN' | 'ARRAY' | 'OBJECT';
        description: string;
        enum?: string[];
      }
    >;
    required?: string[];
  };
}

export interface GeminiFunctionCall {
  id?: string;
  name: string;
  args: Record<string, unknown>;
}

export interface GeminiGenerateWithToolsOptions {
  model?: string;
  systemInstruction?: string;
  history?: GeminiChatMessage[];
  functionDeclarations: GeminiFunctionDeclaration[];
  thinkingLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
  timeoutMs?: number;
  buildToolResponse?: (call: GeminiFunctionCall) => Record<string, unknown>;
}

export interface GeminiToolTurnResult {
  text: string;
  functionCalls: GeminiFunctionCall[];
}

const GEMINI_KEY_REGEX = /^AIza[0-9A-Za-z_-]{25,60}$/;
const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';
const DEFAULT_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
const RATE_LIMIT_COOLDOWN_MS = 60 * 1000; // 60s cooldown on temporary 429 RPM limits
const DAILY_QUOTA_COOLDOWN_MS = 15 * 60 * 1000; // 15m cooldown before retrying daily quota
const AUTH_ERROR_COOLDOWN_MS = 10 * 60 * 1000; // 10m cooldown for env key auth errors
const EXHAUSTED_ALERT_COOLDOWN_MS = 15 * 60 * 1000;

function getTodayUsageDate(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Phnom_Penh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function wrapPcm16MonoToWav(pcmBuffer: Buffer, sampleRate = 24000): Buffer {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcmBuffer.length, 40);
  return Buffer.concat([header, pcmBuffer]);
}

function maskGeminiKey(rawKey: string): string {
  const clean = rawKey.trim();
  if (clean.length <= 12) return `${clean.slice(0, 4)}...`;
  return `${clean.slice(0, 8)}...${clean.slice(-4)}`;
}

function hashGeminiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey.trim(), 'utf8').digest('hex');
}

function isNonEmptyKey(rawKey: string | undefined): rawKey is string {
  return typeof rawKey === 'string' && rawKey.trim().length >= 16;
}

function parseGeminiErrorPayload(rawText: string): { statusText: string; message: string } {
  try {
    const parsed = JSON.parse(rawText) as {
      error?: {
        status?: string;
        message?: string;
      };
    };
    return {
      statusText: String(parsed.error?.status || ''),
      message: String(parsed.error?.message || rawText).slice(0, 240),
    };
  } catch {
    return { statusText: '', message: rawText.slice(0, 240) };
  }
}

function classifyGeminiFailover(
  httpStatus: number,
  statusText: string,
  message: string
): {
  shouldFailover: boolean;
  nextStatus: GeminiApiKeyStatus;
  cooldownMs: number;
} {
  const lowerStatus = statusText.toLowerCase();
  const lowerMsg = message.toLowerCase();

  if (
    httpStatus === 429 ||
    lowerStatus.includes('resource_exhausted') ||
    lowerMsg.includes('quota') ||
    lowerMsg.includes('rate limit') ||
    lowerMsg.includes('too many requests')
  ) {
    const isDaily = lowerMsg.includes('daily') || lowerMsg.includes('per day');
    return {
      shouldFailover: true,
      nextStatus: 'quota_exceeded',
      cooldownMs: isDaily ? DAILY_QUOTA_COOLDOWN_MS : RATE_LIMIT_COOLDOWN_MS,
    };
  }

  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    lowerStatus.includes('permission_denied') ||
    lowerStatus.includes('unauthenticated') ||
    (httpStatus === 400 &&
      (lowerMsg.includes('api key') ||
        lowerMsg.includes('api_key_invalid') ||
        lowerStatus.includes('invalid_argument') && lowerMsg.includes('key')))
  ) {
    return {
      shouldFailover: true,
      nextStatus: 'error',
      cooldownMs: AUTH_ERROR_COOLDOWN_MS,
    };
  }

  return {
    shouldFailover: false,
    nextStatus: 'active',
    cooldownMs: 0,
  };
}

export class GeminiHttpError extends Error {
  readonly status: number;
  readonly statusText: string;

  constructor(status: number, statusText: string, message: string) {
    super(message);
    this.name = 'GeminiHttpError';
    this.status = status;
    this.statusText = statusText;
  }
}

/**
 * Server-side Gemini API Key Manager with strict environment-variable priority.
 *
 * Resolution Priority Order:
 *  1. Priority 1 (env_primary): `process.env.GEMINI_API_KEY` (ALWAYS tried first)
 *  2. Priority 2 (env_fallback): Secondary keys in `process.env.GEMINI_API_KEYS`
 *  3. Priority 3 (db_fallback): Encrypted fallback keys stored in SQLite `gemini_api_keys`
 */
class GeminiApiKeyManager {
  private envStates = new Map<string, EnvRuntimeState>();
  private dbRoundRobinCursor = 0;
  private exhaustedListeners = new Set<(ctx: GeminiAllKeysExhaustedContext) => void | Promise<void>>();
  private lastExhaustedAlertAt = 0;

  validateKeyFormat(rawKey: string): boolean {
    return GEMINI_KEY_REGEX.test(rawKey.trim());
  }

  onAllKeysExhausted(listener: (ctx: GeminiAllKeysExhaustedContext) => void | Promise<void>): () => void {
    this.exhaustedListeners.add(listener);
    return () => {
      this.exhaustedListeners.delete(listener);
    };
  }

  private emitAllKeysExhausted(lastErrorCode?: number, lastErrorMessage?: string): void {
    const now = Date.now();
    if (now - this.lastExhaustedAlertAt < EXHAUSTED_ALERT_COOLDOWN_MS) return;
    this.lastExhaustedAlertAt = now;

    const stats = this.getPoolStats();
    const ctx: GeminiAllKeysExhaustedContext = {
      totalKeys: stats.total,
      quotaExceededCount: stats.quotaExceeded,
      errorCount: stats.error,
      lastErrorCode,
      lastErrorMessage,
    };

    for (const listener of this.exhaustedListeners) {
      Promise.resolve(listener(ctx)).catch((err) => {
        console.error('[GeminiKeyManager] Alert listener failed:', err);
      });
    }
  }

  private getOrCreateEnvState(keyHash: string): EnvRuntimeState {
    const today = getTodayUsageDate();
    let state = this.envStates.get(keyHash);
    if (!state) {
      state = {
        status: 'active',
        lastErrorCode: null,
        lastErrorMessage: '',
        errorCount: 0,
        requestCount: 0,
        dailyRequestCount: 0,
        dailyUsageDate: today,
        lastUsedAt: null,
        cooldownUntilMs: null,
        createdAt: new Date().toISOString(),
      };
      this.envStates.set(keyHash, state);
    }

    // Roll over daily usage counter when the calendar day changes
    if (state.dailyUsageDate !== today) {
      state.dailyUsageDate = today;
      state.dailyRequestCount = 0;
    }

    // Automatically recover env keys once their temporary cooldown window passes
    if (
      state.status !== 'active' &&
      state.cooldownUntilMs !== null &&
      Date.now() >= state.cooldownUntilMs
    ) {
      state.status = 'active';
      state.lastErrorCode = null;
      state.lastErrorMessage = '';
      state.cooldownUntilMs = null;
    }

    return state;
  }

  private getPrimaryEnvKeyRaw(): string | null {
    const raw = (process.env.GEMINI_API_KEY || '').trim();
    return isNonEmptyKey(raw) ? raw : null;
  }

  private getFallbackEnvKeysRaw(primaryHash: string | null): string[] {
    const rawList = (process.env.GEMINI_API_KEYS || '')
      .split(',')
      .map((item) => item.trim())
      .filter((item) => isNonEmptyKey(item));

    const seen = new Set<string>();
    if (primaryHash) seen.add(primaryHash);

    const unique: string[] = [];
    for (const key of rawList) {
      const hash = hashGeminiKey(key);
      if (seen.has(hash)) continue;
      seen.add(hash);
      unique.push(key);
    }
    return unique;
  }

  private recoverExpiredDbCooldowns(): void {
    const nowIso = new Date().toISOString();
    sqliteDb
      .prepare(
        `UPDATE gemini_api_keys
         SET status = 'active', last_error_code = NULL, last_error_message = '', cooldown_until = NULL, updated_at = ?
         WHERE status IN ('quota_exceeded', 'error') AND cooldown_until IS NOT NULL AND cooldown_until <= ?`
      )
      .run(nowIso, nowIso);
  }

  private getActiveDbRows(): StoredGeminiKeyRow[] {
    this.recoverExpiredDbCooldowns();
    return sqliteDb
      .prepare("SELECT * FROM gemini_api_keys WHERE status = 'active' ORDER BY created_at ASC")
      .all() as unknown as StoredGeminiKeyRow[];
  }

  private getAllDbRows(): StoredGeminiKeyRow[] {
    this.recoverExpiredDbCooldowns();
    return sqliteDb
      .prepare('SELECT * FROM gemini_api_keys ORDER BY created_at ASC')
      .all() as unknown as StoredGeminiKeyRow[];
  }

  /**
   * Builds the strict priority-ordered candidate list for Gemini API execution.
   * Priority 1 is ALWAYS `process.env.GEMINI_API_KEY` when configured and active.
   */
  private getPriorityCandidates(): ResolvedGeminiCandidate[] {
    const candidates: ResolvedGeminiCandidate[] = [];
    const seenHashes = new Set<string>();

    // Priority 1: Primary Gemini API key from secure environment variables (process.env.GEMINI_API_KEY)
    const primaryEnvKey = this.getPrimaryEnvKeyRaw();
    const primaryHash = primaryEnvKey ? hashGeminiKey(primaryEnvKey) : null;
    if (primaryEnvKey && primaryHash) {
      seenHashes.add(primaryHash);
      const state = this.getOrCreateEnvState(primaryHash);
      if (state.status === 'active') {
        candidates.push({
          id: 'env-primary',
          source: 'env_primary',
          priority: 1,
          label: 'Environment Primary (GEMINI_API_KEY)',
          maskedKey: maskGeminiKey(primaryEnvKey),
          rawKey: primaryEnvKey,
          keyHash: primaryHash,
        });
      }
    }

    // Priority 2: Secondary fallback keys from process.env.GEMINI_API_KEYS
    const fallbackEnvKeys = this.getFallbackEnvKeysRaw(primaryHash);
    fallbackEnvKeys.forEach((rawKey, idx) => {
      const keyHash = hashGeminiKey(rawKey);
      if (seenHashes.has(keyHash)) return;
      seenHashes.add(keyHash);
      const state = this.getOrCreateEnvState(keyHash);
      if (state.status === 'active') {
        candidates.push({
          id: `env-fallback-${idx + 1}`,
          source: 'env_fallback',
          priority: 2,
          label: `Environment Fallback #${idx + 1}`,
          maskedKey: maskGeminiKey(rawKey),
          rawKey,
          keyHash,
        });
      }
    });

    // Priority 3: Encrypted SQLite fallback pool (round-robin among fallback DB keys only)
    const activeDbRows = this.getActiveDbRows().filter((row) => !seenHashes.has(row.key_hash));
    if (activeDbRows.length > 0) {
      const startIdx = this.dbRoundRobinCursor % activeDbRows.length;
      this.dbRoundRobinCursor = (startIdx + 1) % activeDbRows.length;
      const orderedDbRows = [
        ...activeDbRows.slice(startIdx),
        ...activeDbRows.slice(0, startIdx),
      ];

      for (const row of orderedDbRows) {
        try {
          const rawKey = decryptToken({
            ciphertext: row.encrypted_key,
            iv: row.iv,
            authTag: row.auth_tag,
          });
          seenHashes.add(row.key_hash);
          candidates.push({
            id: row.id,
            source: 'db_fallback',
            priority: 3,
            label: row.label || 'Fallback Pool Key',
            maskedKey: row.masked_key,
            rawKey,
            keyHash: row.key_hash,
          });
        } catch {
          this.markDbKeyFailure(row.id, 'error', 500, 'Decryption error', AUTH_ERROR_COOLDOWN_MS);
        }
      }
    }

    return candidates;
  }

  private markCandidateSuccess(candidate: ResolvedGeminiCandidate): void {
    const nowIso = new Date().toISOString();
    const today = getTodayUsageDate();
    if (candidate.source === 'env_primary' || candidate.source === 'env_fallback') {
      const state = this.getOrCreateEnvState(candidate.keyHash);
      state.status = 'active';
      state.requestCount += 1;
      if (state.dailyUsageDate !== today) {
        state.dailyUsageDate = today;
        state.dailyRequestCount = 1;
      } else {
        state.dailyRequestCount += 1;
      }
      state.lastUsedAt = nowIso;
      state.lastErrorCode = null;
      state.lastErrorMessage = '';
      state.cooldownUntilMs = null;
      return;
    }

    sqliteDb
      .prepare(
        `UPDATE gemini_api_keys
         SET request_count = request_count + 1,
             daily_request_count = CASE WHEN daily_usage_date = ? THEN daily_request_count + 1 ELSE 1 END,
             daily_usage_date = ?,
             last_used_at = ?,
             last_error_code = NULL,
             last_error_message = '',
             cooldown_until = NULL,
             updated_at = ?
         WHERE id = ?`
      )
      .run(today, today, nowIso, nowIso, candidate.id);
  }

  private markDbKeyFailure(
    id: string,
    nextStatus: GeminiApiKeyStatus,
    httpStatus: number,
    message: string,
    cooldownMs: number
  ): void {
    const nowIso = new Date().toISOString();
    const cooldownUntil = cooldownMs > 0 ? new Date(Date.now() + cooldownMs).toISOString() : null;
    sqliteDb
      .prepare(
        `UPDATE gemini_api_keys
         SET status = ?,
             error_count = error_count + 1,
             last_error_code = ?,
             last_error_message = ?,
             last_used_at = ?,
             cooldown_until = ?,
             updated_at = ?
         WHERE id = ?`
      )
      .run(nextStatus, httpStatus, message.slice(0, 240), nowIso, cooldownUntil, nowIso, id);
  }

  private markCandidateFailure(
    candidate: ResolvedGeminiCandidate,
    nextStatus: GeminiApiKeyStatus,
    httpStatus: number,
    message: string,
    cooldownMs: number
  ): void {
    const nowIso = new Date().toISOString();
    if (candidate.source === 'env_primary' || candidate.source === 'env_fallback') {
      const state = this.getOrCreateEnvState(candidate.keyHash);
      state.status = nextStatus;
      state.errorCount += 1;
      state.lastErrorCode = httpStatus;
      state.lastErrorMessage = message.slice(0, 240);
      state.lastUsedAt = nowIso;
      state.cooldownUntilMs = cooldownMs > 0 ? Date.now() + cooldownMs : null;
      return;
    }

    this.markDbKeyFailure(candidate.id, nextStatus, httpStatus, message, cooldownMs);
  }

  hasPrimaryEnvKey(): boolean {
    return this.getPrimaryEnvKeyRaw() !== null;
  }

  hasActiveKeys(): boolean {
    return this.getPriorityCandidates().length > 0;
  }

  /**
   * Adds a secondary fallback Gemini API key to the encrypted SQLite store.
   * Never overrides `process.env.GEMINI_API_KEY`, which always retains Priority #1.
   */
  addFallbackApiKey(
    rawKey: string,
    label = ''
  ): { added: boolean; duplicate?: boolean; key?: GeminiApiKeySummary; error?: string } {
    const trimmed = rawKey.trim();
    if (!GEMINI_KEY_REGEX.test(trimmed)) {
      return {
        added: false,
        error: 'Invalid Gemini API key format. Keys must start with "AIza".',
      };
    }

    const keyHash = hashGeminiKey(trimmed);
    const primaryEnv = this.getPrimaryEnvKeyRaw();
    if (primaryEnv && hashGeminiKey(primaryEnv) === keyHash) {
      return {
        added: false,
        duplicate: true,
        error: 'This key is already configured as the Priority #1 environment variable (GEMINI_API_KEY).',
      };
    }

    const existing = sqliteDb
      .prepare('SELECT * FROM gemini_api_keys WHERE key_hash = ?')
      .get(keyHash) as unknown as StoredGeminiKeyRow | undefined;

    if (existing) {
      return {
        added: false,
        duplicate: true,
        key: this.mapDbRowToSummary(existing),
        error: 'This fallback Gemini API key already exists in the pool.',
      };
    }

    const encrypted = encryptToken(trimmed);
    const nowIso = new Date().toISOString();
    const today = getTodayUsageDate();
    const id = crypto.randomUUID().slice(0, 8);
    const cleanLabel = label.trim().slice(0, 60) || `Gemini Fallback ${id.slice(0, 4)}`;
    const maskedKey = maskGeminiKey(trimmed);

    sqliteDb
      .prepare(
        `INSERT INTO gemini_api_keys
          (id, label, masked_key, key_hash, encrypted_key, iv, auth_tag, status, last_error_code, last_error_message, error_count, request_count, daily_request_count, daily_usage_date, last_used_at, cooldown_until, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active', NULL, '', 0, 0, 0, ?, NULL, NULL, ?, ?)`
      )
      .run(
        id,
        cleanLabel,
        maskedKey,
        keyHash,
        encrypted.ciphertext,
        encrypted.iv,
        encrypted.authTag,
        today,
        nowIso,
        nowIso
      );

    const inserted = sqliteDb
      .prepare('SELECT * FROM gemini_api_keys WHERE id = ?')
      .get(id) as unknown as StoredGeminiKeyRow;

    return {
      added: true,
      key: this.mapDbRowToSummary(inserted),
    };
  }

  deleteFallbackApiKey(id: string): { deleted: boolean; maskedKey?: string; error?: string } {
    const cleanId = id.trim();
    const row = sqliteDb
      .prepare('SELECT * FROM gemini_api_keys WHERE id = ?')
      .get(cleanId) as unknown as StoredGeminiKeyRow | undefined;

    if (!row) {
      return { deleted: false, error: 'Fallback Gemini API key not found.' };
    }

    sqliteDb.prepare('DELETE FROM gemini_api_keys WHERE id = ?').run(row.id);
    return { deleted: true, maskedKey: row.masked_key };
  }

  resetAllKeys(options: { resetDailyUsage?: boolean } = { resetDailyUsage: true }): number {
    const shouldResetDaily = options.resetDailyUsage !== false;
    const today = getTodayUsageDate();
    let resetCount = 0;

    for (const state of this.envStates.values()) {
      const changed =
        state.status !== 'active' || (shouldResetDaily && state.dailyRequestCount > 0);
      state.status = 'active';
      state.lastErrorCode = null;
      state.lastErrorMessage = '';
      state.cooldownUntilMs = null;
      if (shouldResetDaily) {
        state.dailyRequestCount = 0;
        state.dailyUsageDate = today;
      }
      if (changed) resetCount += 1;
    }

    const nowIso = new Date().toISOString();
    const info = shouldResetDaily
      ? sqliteDb
          .prepare(
            `UPDATE gemini_api_keys
             SET status = 'active',
                 last_error_code = NULL,
                 last_error_message = '',
                 cooldown_until = NULL,
                 daily_request_count = 0,
                 daily_usage_date = ?,
                 updated_at = ?
             WHERE status != 'disabled'`
          )
          .run(today, nowIso)
      : sqliteDb
          .prepare(
            `UPDATE gemini_api_keys
             SET status = 'active',
                 last_error_code = NULL,
                 last_error_message = '',
                 cooldown_until = NULL,
                 updated_at = ?
             WHERE status != 'disabled'`
          )
          .run(nowIso);

    this.lastExhaustedAlertAt = 0;
    return resetCount + Number(info.changes || 0);
  }

  private mapDbRowToSummary(row: StoredGeminiKeyRow): GeminiApiKeySummary {
    const today = getTodayUsageDate();
    const rowDate = String(row.daily_usage_date || '');
    const dailyRequestCount = rowDate === today ? Number(row.daily_request_count || 0) : 0;
    return {
      id: String(row.id),
      source: 'db_fallback',
      priority: 3,
      label: String(row.label || ''),
      maskedKey: String(row.masked_key),
      status: row.status,
      lastErrorCode: row.last_error_code === null ? null : Number(row.last_error_code),
      lastErrorMessage: String(row.last_error_message || ''),
      errorCount: Number(row.error_count || 0),
      requestCount: Number(row.request_count || 0),
      dailyRequestCount,
      dailyUsageDate: today,
      lastUsedAt: row.last_used_at ? String(row.last_used_at) : null,
      cooldownUntil: row.cooldown_until ? String(row.cooldown_until) : null,
      createdAt: String(row.created_at),
    };
  }

  /**
   * Lists all configured Gemini keys in strict priority order using masked values only.
   */
  listApiKeys(): GeminiApiKeySummary[] {
    const summaries: GeminiApiKeySummary[] = [];
    const seenHashes = new Set<string>();

    const primaryEnv = this.getPrimaryEnvKeyRaw();
    const primaryHash = primaryEnv ? hashGeminiKey(primaryEnv) : null;
    if (primaryEnv && primaryHash) {
      seenHashes.add(primaryHash);
      const state = this.getOrCreateEnvState(primaryHash);
      summaries.push({
        id: 'env-primary',
        source: 'env_primary',
        priority: 1,
        label: 'Environment Primary (GEMINI_API_KEY)',
        maskedKey: maskGeminiKey(primaryEnv),
        status: state.status,
        lastErrorCode: state.lastErrorCode,
        lastErrorMessage: state.lastErrorMessage,
        errorCount: state.errorCount,
        requestCount: state.requestCount,
        dailyRequestCount: state.dailyRequestCount,
        dailyUsageDate: state.dailyUsageDate,
        lastUsedAt: state.lastUsedAt,
        cooldownUntil: state.cooldownUntilMs ? new Date(state.cooldownUntilMs).toISOString() : null,
        createdAt: state.createdAt,
      });
    }

    const fallbackEnvKeys = this.getFallbackEnvKeysRaw(primaryHash);
    fallbackEnvKeys.forEach((rawKey, idx) => {
      const keyHash = hashGeminiKey(rawKey);
      if (seenHashes.has(keyHash)) return;
      seenHashes.add(keyHash);
      const state = this.getOrCreateEnvState(keyHash);
      summaries.push({
        id: `env-fallback-${idx + 1}`,
        source: 'env_fallback',
        priority: 2,
        label: `Environment Fallback #${idx + 1}`,
        maskedKey: maskGeminiKey(rawKey),
        status: state.status,
        lastErrorCode: state.lastErrorCode,
        lastErrorMessage: state.lastErrorMessage,
        errorCount: state.errorCount,
        requestCount: state.requestCount,
        dailyRequestCount: state.dailyRequestCount,
        dailyUsageDate: state.dailyUsageDate,
        lastUsedAt: state.lastUsedAt,
        cooldownUntil: state.cooldownUntilMs ? new Date(state.cooldownUntilMs).toISOString() : null,
        createdAt: state.createdAt,
      });
    });

    const dbRows = this.getAllDbRows();
    for (const row of dbRows) {
      if (seenHashes.has(row.key_hash)) continue;
      seenHashes.add(row.key_hash);
      summaries.push(this.mapDbRowToSummary(row));
    }

    return summaries;
  }

  getPoolStats(): GeminiPoolStats {
    const keys = this.listApiKeys();
    const today = getTodayUsageDate();
    const primary = keys.find((k) => k.source === 'env_primary');
    const firstActive = keys.find((k) => k.status === 'active');

    let active = 0;
    let quotaExceeded = 0;
    let error = 0;
    let envFallbackCount = 0;
    let dbFallbackCount = 0;
    let totalDailyRequests = 0;

    for (const key of keys) {
      if (key.status === 'active') active += 1;
      else if (key.status === 'quota_exceeded') quotaExceeded += 1;
      else if (key.status === 'error') error += 1;

      if (key.source === 'env_fallback') envFallbackCount += 1;
      if (key.source === 'db_fallback') dbFallbackCount += 1;
      totalDailyRequests += key.dailyRequestCount;
    }

    return {
      primaryEnvConfigured: Boolean(primary),
      primaryEnvStatus: primary ? primary.status : 'unconfigured',
      activeSource: firstActive ? firstActive.source : 'none',
      envFallbackCount,
      dbFallbackCount,
      total: keys.length,
      active,
      quotaExceeded,
      error,
      totalDailyRequests,
      usageDate: today,
    };
  }

  /**
   * Executes an operation using Gemini API keys in strict priority order:
   *  1) `process.env.GEMINI_API_KEY` (Priority #1 — always attempted first)
   *  2) `process.env.GEMINI_API_KEYS` (Priority #2 fallback)
   *  3) Encrypted SQLite `gemini_api_keys` (Priority #3 fallback)
   *
   * Automatically fails over on HTTP 429 / 401 / 403 / invalid-key 400 errors.
   */
  async executeWithGeminiApiKey<T>(
    executor: (apiKey: string, meta: GeminiKeyCandidateMeta) => Promise<T>
  ): Promise<GeminiExecutionResult<T>> {
    const candidates = this.getPriorityCandidates();
    if (candidates.length === 0) {
      const stats = this.getPoolStats();
      return {
        ok: false,
        reason: stats.total > 0 ? 'all_exhausted' : 'no_keys',
        attempts: 0,
      };
    }

    let attempts = 0;
    let lastStatus: number | undefined;
    let lastMessage: string | undefined;

    for (const candidate of candidates) {
      attempts += 1;
      try {
        const data = await executor(candidate.rawKey, {
          id: candidate.id,
          source: candidate.source,
          priority: candidate.priority,
          label: candidate.label,
          maskedKey: candidate.maskedKey,
        });
        this.markCandidateSuccess(candidate);
        return {
          ok: true,
          data,
          source: candidate.source,
          priority: candidate.priority,
          keyId: candidate.id,
          maskedKey: candidate.maskedKey,
          attempts,
        };
      } catch (err) {
        if (err instanceof GeminiHttpError) {
          lastStatus = err.status;
          lastMessage = err.message;
          const decision = classifyGeminiFailover(err.status, err.statusText, err.message);
          if (decision.shouldFailover) {
            this.markCandidateFailure(
              candidate,
              decision.nextStatus,
              err.status,
              err.message,
              decision.cooldownMs
            );
            continue;
          }
          return {
            ok: false,
            reason: 'upstream_error',
            lastStatus: err.status,
            lastMessage: err.message,
            attempts,
          };
        }

        // Handle generic SDK or network errors
        const errObj = err as { status?: number; code?: number; message?: string } | undefined;
        const statusCode =
          typeof errObj?.status === 'number'
            ? errObj.status
            : typeof errObj?.code === 'number'
              ? errObj.code
              : 0;
        const message = err instanceof Error ? err.message : 'Gemini request failed';
        lastMessage = message;

        if (statusCode > 0) {
          lastStatus = statusCode;
          const decision = classifyGeminiFailover(statusCode, '', message);
          if (decision.shouldFailover) {
            this.markCandidateFailure(
              candidate,
              decision.nextStatus,
              statusCode,
              message,
              decision.cooldownMs
            );
            continue;
          }
          return {
            ok: false,
            reason: 'upstream_error',
            lastStatus: statusCode,
            lastMessage: message,
            attempts,
          };
        }

        return {
          ok: false,
          reason: 'network_error',
          lastMessage: message,
          attempts,
        };
      }
    }

    this.emitAllKeysExhausted(lastStatus, lastMessage);

    return {
      ok: false,
      reason: 'all_exhausted',
      lastStatus,
      lastMessage,
      attempts,
    };
  }

  /**
   * Server-side helper to invoke Gemini generateContent using the strict priority key chain.
   * Sends the API key via `x-goog-api-key` header and uses `gemini-4-hydrogen` by default.
   */
  async generateText(
    prompt: string,
    options: GeminiGenerateTextOptions = {}
  ): Promise<GeminiExecutionResult<string>> {
    const model = (options.model || DEFAULT_GEMINI_MODEL).trim();
    const timeoutMs = options.timeoutMs ?? 15000;

    return this.executeWithGeminiApiKey<string>(async (apiKey) => {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];

      if (Array.isArray(options.history) && options.history.length > 0) {
        for (const msg of options.history.slice(-8)) {
          const cleanText = String(msg.text || '').trim();
          if (!cleanText) continue;
          contents.push({
            role: msg.role === 'model' ? 'model' : 'user',
            parts: [{ text: cleanText.slice(0, 600) }],
          });
        }
      }

      contents.push({
        role: 'user',
        parts: [{ text: prompt }],
      });

      const body: Record<string, unknown> = { contents };

      if (options.systemInstruction) {
        body.systemInstruction = {
          parts: [{ text: options.systemInstruction }],
        };
      }

      const generationConfig: Record<string, unknown> = {};
      if (options.responseMimeType) {
        generationConfig.responseMimeType = options.responseMimeType;
      }
      if (options.thinkingLevel) {
        generationConfig.thinkingConfig = {
          thinkingLevel: options.thinkingLevel,
        };
      }
      if (Object.keys(generationConfig).length > 0) {
        body.generationConfig = generationConfig;
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
          'User-Agent': 'aistudio-build',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!res.ok) {
        const rawText = await res.text().catch(() => '');
        const { statusText, message } = parseGeminiErrorPayload(rawText);
        throw new GeminiHttpError(res.status, statusText, message || `HTTP ${res.status}`);
      }

      const payload = (await res.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{ text?: string }>;
          };
        }>;
      };

      const text =
        payload.candidates?.[0]?.content?.parts
          ?.map((part) => part.text || '')
          .join('')
          .trim() || '';

      return text;
    });
  }

  /**
   * Server-side Gemini Function Calling helper with automatic multi-key failover
   * and two-turn `functionResponse` confirmation so the model produces polite
   * natural conversational Khmer replies for every autonomous tool action.
   */
  async generateWithTools(
    prompt: string,
    options: GeminiGenerateWithToolsOptions
  ): Promise<GeminiExecutionResult<GeminiToolTurnResult>> {
    const model = (options.model || DEFAULT_GEMINI_MODEL).trim();
    const timeoutMs = options.timeoutMs ?? 15000;

    type GeminiContentPart = {
      text?: string;
      thought?: boolean;
      thoughtSignature?: string;
      functionCall?: {
        id?: string;
        name?: string;
        args?: Record<string, unknown>;
      };
      functionResponse?: {
        id?: string;
        name: string;
        response: Record<string, unknown>;
      };
    };

    type GeminiContentObject = {
      role?: string;
      parts?: GeminiContentPart[];
    };

    const baseContents: GeminiContentObject[] = [];
    if (Array.isArray(options.history) && options.history.length > 0) {
      for (const msg of options.history.slice(-10)) {
        const cleanText = String(msg.text || '').trim();
        if (!cleanText) continue;
        baseContents.push({
          role: msg.role === 'model' ? 'model' : 'user',
          parts: [{ text: cleanText.slice(0, 600) }],
        });
      }
    }
    baseContents.push({
      role: 'user',
      parts: [{ text: prompt }],
    });

    const invokeTurn = async (
      contents: GeminiContentObject[],
      includeTools: boolean
    ): Promise<
      GeminiExecutionResult<{
        text: string;
        functionCalls: GeminiFunctionCall[];
        rawContent: GeminiContentObject | null;
      }>
    > => {
      return this.executeWithGeminiApiKey(async (apiKey) => {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
        const body: Record<string, unknown> = { contents };

        if (options.systemInstruction) {
          body.systemInstruction = {
            parts: [{ text: options.systemInstruction }],
          };
        }

        if (includeTools && options.functionDeclarations.length > 0) {
          body.tools = [{ functionDeclarations: options.functionDeclarations }];
        }

        if (options.thinkingLevel) {
          body.generationConfig = {
            thinkingConfig: {
              thinkingLevel: options.thinkingLevel,
            },
          };
        }

        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
            'User-Agent': 'aistudio-build',
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });

        if (!res.ok) {
          const rawText = await res.text().catch(() => '');
          const { statusText, message } = parseGeminiErrorPayload(rawText);
          throw new GeminiHttpError(res.status, statusText, message || `HTTP ${res.status}`);
        }

        const payload = (await res.json()) as {
          candidates?: Array<{
            content?: GeminiContentObject;
          }>;
        };

        const content = payload.candidates?.[0]?.content ?? null;
        const parts = Array.isArray(content?.parts) ? content.parts : [];

        const text = parts
          .filter((part) => !part.thought && typeof part.text === 'string')
          .map((part) => part.text || '')
          .join('')
          .trim();

        const functionCalls: GeminiFunctionCall[] = [];
        for (const part of parts) {
          if (part.functionCall && typeof part.functionCall.name === 'string') {
            functionCalls.push({
              id: typeof part.functionCall.id === 'string' ? part.functionCall.id : undefined,
              name: part.functionCall.name,
              args:
                part.functionCall.args && typeof part.functionCall.args === 'object'
                  ? part.functionCall.args
                  : {},
            });
          }
        }

        return {
          text,
          functionCalls,
          rawContent: content,
        };
      });
    };

    // Turn 1: Ask model with CamTube function declarations
    const turn1 = await invokeTurn(baseContents, true);
    if (!turn1.ok) {
      return turn1;
    }

    const { text: turn1Text, functionCalls, rawContent } = turn1.data;

    // If model triggered one or more tool calls and did not emit a spoken reply yet,
    // send the functionResponse turn back so Gemini crafts a polite Khmer confirmation.
    if (functionCalls.length > 0 && !turn1Text && rawContent) {
      const responseParts: GeminiContentPart[] = functionCalls.map((fc) => {
        const resultPayload = options.buildToolResponse
          ? options.buildToolResponse(fc)
          : { status: 'executed', action: fc.name, args: fc.args };
        return {
          functionResponse: {
            ...(fc.id ? { id: fc.id } : {}),
            name: fc.name,
            response: resultPayload,
          },
        };
      });

      const turn2Contents: GeminiContentObject[] = [
        ...baseContents,
        rawContent,
        {
          role: 'user',
          parts: responseParts,
        },
      ];

      const turn2 = await invokeTurn(turn2Contents, true);
      if (turn2.ok && turn2.data.text) {
        return {
          ok: true,
          data: {
            text: turn2.data.text,
            functionCalls,
          },
          source: turn2.source,
          priority: turn2.priority,
          keyId: turn2.keyId,
          maskedKey: turn2.maskedKey,
          attempts: turn1.attempts + turn2.attempts,
        };
      }
    }

    return {
      ok: true,
      data: {
        text: turn1Text,
        functionCalls,
      },
      source: turn1.source,
      priority: turn1.priority,
      keyId: turn1.keyId,
      maskedKey: turn1.maskedKey,
      attempts: turn1.attempts,
    };
  }

  /**
   * Server-side TTS synthesis via `gemini-3.8-flash-lite-tts` using the same multi-key
   * failover chain. Returns a ready-to-play WAV buffer for browsers without local Khmer voices.
   */
  async generateSpeechWav(
    text: string,
    voiceName = 'Kore',
    timeoutMs = 15000
  ): Promise<GeminiExecutionResult<{ wavBuffer: Buffer; mimeType: string }>> {
    const cleanText = text.normalize('NFC').trim().slice(0, 480);
    return this.executeWithGeminiApiKey<{ wavBuffer: Buffer; mimeType: string }>(async (apiKey) => {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(DEFAULT_TTS_MODEL)}:generateContent`;
      const body = {
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `Read the following Khmer/English reply aloud naturally, warmly, and clearly:\n${cleanText}`,
              },
            ],
          },
        ],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName,
              },
            },
          },
        },
      };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
          'User-Agent': 'aistudio-build',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!res.ok) {
        const rawText = await res.text().catch(() => '');
        const { statusText, message } = parseGeminiErrorPayload(rawText);
        throw new GeminiHttpError(res.status, statusText, message || `HTTP ${res.status}`);
      }

      const payload = (await res.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{
              inlineData?: {
                mimeType?: string;
                data?: string;
              };
            }>;
          };
        }>;
      };

      const audioPart = payload.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
      const base64Audio = audioPart?.inlineData?.data;
      const mimeType = audioPart?.inlineData?.mimeType || 'audio/L16;rate=24000';
      if (!base64Audio) {
        throw new Error('TTS model returned no audio data');
      }

      const rawBytes = Buffer.from(base64Audio, 'base64');
      if (mimeType.toLowerCase().includes('wav')) {
        return { wavBuffer: rawBytes, mimeType: 'audio/wav' };
      }
      if (mimeType.toLowerCase().includes('mp3') || mimeType.toLowerCase().includes('mpeg')) {
        return { wavBuffer: rawBytes, mimeType: 'audio/mpeg' };
      }

      const rateMatch = mimeType.match(/rate=(\d+)/i);
      const sampleRate = rateMatch ? Number.parseInt(rateMatch[1], 10) || 24000 : 24000;
      const wavBuffer = wrapPcm16MonoToWav(rawBytes, sampleRate);
      return { wavBuffer, mimeType: 'audio/wav' };
    });
  }
}

export const geminiKeyManager = new GeminiApiKeyManager();
