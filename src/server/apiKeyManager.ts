import crypto from 'node:crypto';
import type { YouTubeApiKeyStatus, YouTubeApiKeySummary } from '../types.ts';
import { decryptToken, encryptToken } from './crypto.ts';
import { sqliteDb } from './db.ts';
import { getPacificDateInfo } from './quota.ts';

interface StoredKeyRow {
  id: string;
  label: string;
  masked_key: string;
  key_hash: string;
  encrypted_key: string;
  iv: string;
  auth_tag: string;
  status: YouTubeApiKeyStatus;
  last_error_code: number | null;
  last_error_message: string;
  error_count: number;
  request_count: number;
  last_used_at: string | null;
  cooldown_until: string | null;
  created_at: string;
  updated_at: string;
}

export interface ApiKeyExecutionResult<T> {
  ok: true;
  data: T;
  keyId: string;
  maskedKey: string;
  attempts: number;
}

export interface ApiKeyExecutionFailure {
  ok: false;
  reason: 'no_keys' | 'all_exhausted' | 'network_error';
  lastStatus?: number;
  lastMessage?: string;
  attempts: number;
}

export type AllKeysExhaustedListener = (context: {
  totalKeys: number;
  quotaExceededCount: number;
  errorCount: number;
  lastErrorCode?: number;
  lastErrorMessage?: string;
  endpoint: string;
}) => Promise<void> | void;

const YOUTUBE_KEY_REGEX = /^AIza[0-9A-Za-z_-]{25,60}$/;
const ALERT_COOLDOWN_MS = 30 * 60 * 1000; // 30 minutes between duplicate exhausted alerts

function maskApiKey(rawKey: string): string {
  const clean = rawKey.trim();
  if (clean.length <= 12) return `${clean.slice(0, 4)}...`;
  return `${clean.slice(0, 8)}...${clean.slice(-4)}`;
}

function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey.trim(), 'utf8').digest('hex');
}

function mapRowToSummary(row: StoredKeyRow): YouTubeApiKeySummary {
  return {
    id: String(row.id),
    label: String(row.label || ''),
    maskedKey: String(row.masked_key),
    status: row.status,
    lastErrorCode: row.last_error_code === null ? null : Number(row.last_error_code),
    lastErrorMessage: String(row.last_error_message || ''),
    errorCount: Number(row.error_count || 0),
    requestCount: Number(row.request_count || 0),
    lastUsedAt: row.last_used_at ? String(row.last_used_at) : null,
    cooldownUntil: row.cooldown_until ? String(row.cooldown_until) : null,
    createdAt: String(row.created_at),
  };
}

function parseYouTubeErrorPayload(rawText: string): { reason: string; message: string } {
  try {
    const parsed = JSON.parse(rawText) as {
      error?: {
        message?: string;
        errors?: Array<{ reason?: string; message?: string }>;
      };
    };
    const firstErr = parsed.error?.errors?.[0];
    return {
      reason: String(firstErr?.reason || ''),
      message: String(firstErr?.message || parsed.error?.message || rawText).slice(0, 240),
    };
  } catch {
    return { reason: '', message: rawText.slice(0, 240) };
  }
}

function isFailoverStatus(httpStatus: number, reason: string, message: string): {
  shouldFailover: boolean;
  nextStatus: YouTubeApiKeyStatus;
} {
  const lowerReason = reason.toLowerCase();
  const lowerMsg = message.toLowerCase();

  if (
    httpStatus === 429 ||
    lowerReason.includes('quotaexceeded') ||
    lowerReason.includes('dailylimitexceeded') ||
    lowerReason.includes('ratelimitexceeded') ||
    lowerReason.includes('userratelimitexceeded') ||
    lowerMsg.includes('quota')
  ) {
    return { shouldFailover: true, nextStatus: 'quota_exceeded' };
  }

  if (httpStatus === 403 || httpStatus === 400) {
    if (
      lowerReason.includes('keyinvalid') ||
      lowerReason.includes('keyexpired') ||
      lowerReason.includes('accessnotconfigured') ||
      lowerReason.includes('iprefererblocked') ||
      lowerReason.includes('forbidden') ||
      lowerMsg.includes('api key') ||
      httpStatus === 403
    ) {
      return { shouldFailover: true, nextStatus: 'error' };
    }
    // HTTP 400 with bad parameter (not an API key issue) should still failover on key errors, otherwise mark error if requested
    return { shouldFailover: true, nextStatus: 'error' };
  }

  return { shouldFailover: false, nextStatus: 'active' };
}

class YouTubeApiKeyManager {
  private roundRobinCursor = 0;
  private exhaustedListeners = new Set<AllKeysExhaustedListener>();
  private lastExhaustedAlertAt = 0;

  constructor() {
    this.seedFromEnvironment();
  }

  private seedFromEnvironment(): void {
    const rawList = [process.env.YOUTUBE_API_KEYS || '', process.env.YOUTUBE_API_KEY || '']
      .join(',')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);

    rawList.forEach((rawKey, idx) => {
      if (YOUTUBE_KEY_REGEX.test(rawKey)) {
        try {
          this.addApiKey(rawKey, `Env Key #${idx + 1}`);
        } catch {
          // Ignore duplicate seed keys
        }
      }
    });
  }

  onAllKeysExhausted(listener: AllKeysExhaustedListener): () => void {
    this.exhaustedListeners.add(listener);
    return () => {
      this.exhaustedListeners.delete(listener);
    };
  }

  validateKeyFormat(rawKey: string): boolean {
    return YOUTUBE_KEY_REGEX.test(rawKey.trim());
  }

  addApiKey(rawKey: string, label = ''): { added: boolean; duplicate?: boolean; key?: YouTubeApiKeySummary; error?: string } {
    const trimmed = rawKey.trim();
    if (!YOUTUBE_KEY_REGEX.test(trimmed)) {
      return {
        added: false,
        error: 'Invalid YouTube Data API v3 key format. Keys must start with "AIza".',
      };
    }

    const keyHash = hashApiKey(trimmed);
    const existing = sqliteDb
      .prepare('SELECT * FROM youtube_api_keys WHERE key_hash = ?')
      .get(keyHash) as StoredKeyRow | undefined;

    if (existing) {
      return {
        added: false,
        duplicate: true,
        key: mapRowToSummary(existing),
        error: 'This API key is already stored in the database.',
      };
    }

    const encrypted = encryptToken(trimmed);
    const id = `ytk_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const cleanLabel = label.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 60);
    const masked = maskApiKey(trimmed);
    const nowIso = new Date().toISOString();

    sqliteDb
      .prepare(
        `INSERT INTO youtube_api_keys
          (id, label, masked_key, key_hash, encrypted_key, iv, auth_tag, status, last_error_code, last_error_message, error_count, request_count, last_used_at, cooldown_until, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active', NULL, '', 0, 0, NULL, NULL, ?, ?)`
      )
      .run(
        id,
        cleanLabel,
        masked,
        keyHash,
        encrypted.ciphertext,
        encrypted.iv,
        encrypted.authTag,
        nowIso,
        nowIso
      );

    // Reset exhausted alert latch as soon as a fresh active key is added
    this.lastExhaustedAlertAt = 0;

    const inserted = sqliteDb
      .prepare('SELECT * FROM youtube_api_keys WHERE id = ?')
      .get(id) as unknown as StoredKeyRow;

    return { added: true, key: mapRowToSummary(inserted) };
  }

  listApiKeys(): YouTubeApiKeySummary[] {
    this.recoverExpiredCooldowns();
    const rows = sqliteDb
      .prepare('SELECT * FROM youtube_api_keys ORDER BY created_at ASC')
      .all() as unknown as StoredKeyRow[];
    return rows.map(mapRowToSummary);
  }

  deleteApiKey(idOrIndex: string): { deleted: boolean; deletedKey?: YouTubeApiKeySummary } {
    const clean = idOrIndex.trim();
    let row = sqliteDb
      .prepare('SELECT * FROM youtube_api_keys WHERE id = ?')
      .get(clean) as unknown as StoredKeyRow | undefined;

    if (!row && /^\d+$/.test(clean)) {
      const idx = Number(clean) - 1;
      const all = sqliteDb
        .prepare('SELECT * FROM youtube_api_keys ORDER BY created_at ASC')
        .all() as unknown as StoredKeyRow[];
      row = all[idx];
    }

    if (!row) {
      return { deleted: false };
    }

    sqliteDb.prepare('DELETE FROM youtube_api_keys WHERE id = ?').run(row.id);
    return { deleted: true, deletedKey: mapRowToSummary(row) };
  }

  resetAllKeys(): number {
    const nowIso = new Date().toISOString();
    const info = sqliteDb
      .prepare(
        `UPDATE youtube_api_keys
         SET status = 'active', last_error_code = NULL, last_error_message = '', cooldown_until = NULL, updated_at = ?
         WHERE status IN ('quota_exceeded', 'error')`
      )
      .run(nowIso);
    this.lastExhaustedAlertAt = 0;
    return Number(info.changes || 0);
  }

  getPoolStats(): {
    total: number;
    active: number;
    quotaExceeded: number;
    error: number;
    roundRobinCursor: number;
  } {
    this.recoverExpiredCooldowns();
    const rows = sqliteDb
      .prepare('SELECT status, COUNT(*) AS cnt FROM youtube_api_keys GROUP BY status')
      .all() as Array<{ status: YouTubeApiKeyStatus; cnt: number }>;

    let active = 0;
    let quotaExceeded = 0;
    let error = 0;
    let total = 0;

    for (const row of rows) {
      const c = Number(row.cnt || 0);
      total += c;
      if (row.status === 'active') active = c;
      else if (row.status === 'quota_exceeded') quotaExceeded = c;
      else if (row.status === 'error') error = c;
    }

    return {
      total,
      active,
      quotaExceeded,
      error,
      roundRobinCursor: this.roundRobinCursor,
    };
  }

  hasActiveKeys(): boolean {
    return this.getPoolStats().active > 0;
  }

  private recoverExpiredCooldowns(): void {
    const nowIso = new Date().toISOString();
    const info = sqliteDb
      .prepare(
        `UPDATE youtube_api_keys
         SET status = 'active', last_error_code = NULL, last_error_message = '', cooldown_until = NULL, updated_at = ?
         WHERE status = 'quota_exceeded' AND cooldown_until IS NOT NULL AND cooldown_until <= ?`
      )
      .run(nowIso, nowIso);
    if (Number(info.changes || 0) > 0) {
      this.lastExhaustedAlertAt = 0;
    }
  }

  private getActiveKeyRows(): StoredKeyRow[] {
    this.recoverExpiredCooldowns();
    return sqliteDb
      .prepare("SELECT * FROM youtube_api_keys WHERE status = 'active' ORDER BY created_at ASC")
      .all() as unknown as StoredKeyRow[];
  }

  private markKeySuccess(id: string): void {
    const nowIso = new Date().toISOString();
    sqliteDb
      .prepare(
        `UPDATE youtube_api_keys
         SET request_count = request_count + 1,
             last_used_at = ?,
             last_error_code = NULL,
             last_error_message = '',
             updated_at = ?
         WHERE id = ?`
      )
      .run(nowIso, nowIso, id);
  }

  private markKeyFailure(
    id: string,
    nextStatus: YouTubeApiKeyStatus,
    httpStatus: number,
    message: string
  ): void {
    const nowIso = new Date().toISOString();
    let cooldownUntil: string | null = null;
    if (nextStatus === 'quota_exceeded') {
      const { nextResetInSeconds } = getPacificDateInfo();
      // Cooldown until next YouTube midnight PT quota reset (+60s buffer)
      cooldownUntil = new Date(Date.now() + (nextResetInSeconds + 60) * 1000).toISOString();
    }

    sqliteDb
      .prepare(
        `UPDATE youtube_api_keys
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

  private async notifyAllKeysExhausted(
    endpoint: string,
    lastErrorCode?: number,
    lastErrorMessage?: string
  ): Promise<void> {
    const stats = this.getPoolStats();
    if (stats.total === 0 || stats.active > 0) return;

    const now = Date.now();
    if (now - this.lastExhaustedAlertAt < ALERT_COOLDOWN_MS) {
      return;
    }
    this.lastExhaustedAlertAt = now;

    for (const listener of this.exhaustedListeners) {
      try {
        await listener({
          totalKeys: stats.total,
          quotaExceededCount: stats.quotaExceeded,
          errorCount: stats.error,
          lastErrorCode,
          lastErrorMessage,
          endpoint,
        });
      } catch (err) {
        console.error('[YouTubeApiKeyManager] Exhausted alert listener error:', err);
      }
    }
  }

  /**
   * Executes a YouTube Data API v3 GET request using Round-Robin key selection
   * and instant automatic failover on HTTP 400 / 403 / 429 key/quota errors.
   */
  async executeWithYouTubeApiKey<T>(
    endpointPath: string,
    params: Record<string, string>,
    timeoutMs = 7000
  ): Promise<ApiKeyExecutionResult<T> | ApiKeyExecutionFailure> {
    const initialActive = this.getActiveKeyRows();
    if (initialActive.length === 0) {
      const stats = this.getPoolStats();
      if (stats.total > 0) {
        void this.notifyAllKeysExhausted(endpointPath);
        return { ok: false, reason: 'all_exhausted', attempts: 0 };
      }
      return { ok: false, reason: 'no_keys', attempts: 0 };
    }

    // Build Round-Robin ordered list starting from current cursor
    const startIdx = this.roundRobinCursor % initialActive.length;
    this.roundRobinCursor = (startIdx + 1) % Math.max(1, initialActive.length);

    const orderedCandidates: StoredKeyRow[] = [
      ...initialActive.slice(startIdx),
      ...initialActive.slice(0, startIdx),
    ];

    let attempts = 0;
    let lastStatus: number | undefined;
    let lastMessage: string | undefined;

    for (const candidate of orderedCandidates) {
      attempts += 1;
      let rawKey: string;
      try {
        rawKey = decryptToken({
          ciphertext: candidate.encrypted_key,
          iv: candidate.iv,
          authTag: candidate.auth_tag,
        });
      } catch {
        this.markKeyFailure(candidate.id, 'error', 500, 'Decryption error');
        continue;
      }

      const queryParts: string[] = [];
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== '') {
          queryParts.push(`${encodeURIComponent(k)}=${encodeURIComponent(v.normalize('NFC'))}`);
        }
      }
      queryParts.push(`key=${encodeURIComponent(rawKey)}`);
      const requestUrl = `https://www.googleapis.com/youtube/v3/${endpointPath.replace(/^\/+/, '')}?${queryParts.join('&')}`;

      try {
        const res = await fetch(requestUrl, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(timeoutMs),
        });

        if (res.ok) {
          const data = (await res.json()) as T;
          this.markKeySuccess(candidate.id);
          return {
            ok: true,
            data,
            keyId: candidate.id,
            maskedKey: candidate.masked_key,
            attempts,
          };
        }

        const rawError = await res.text();
        const parsedErr = parseYouTubeErrorPayload(rawError);
        lastStatus = res.status;
        lastMessage = parsedErr.message;

        const failover = isFailoverStatus(res.status, parsedErr.reason, parsedErr.message);
        if (failover.shouldFailover) {
          this.markKeyFailure(
            candidate.id,
            failover.nextStatus,
            res.status,
            parsedErr.reason ? `${parsedErr.reason}: ${parsedErr.message}` : parsedErr.message
          );
          console.warn(
            `[YouTubeApiKeyManager] Failover on key ${candidate.masked_key} (HTTP ${res.status} ${parsedErr.reason || ''}) -> rotating to next key`
          );
          continue;
        }

        // Non-key-related HTTP error (e.g., 404 resource not found)
        return {
          ok: false,
          reason: 'network_error',
          lastStatus: res.status,
          lastMessage: parsedErr.message,
          attempts,
        };
      } catch (err) {
        lastMessage = err instanceof Error ? err.message : 'Network timeout';
        continue;
      }
    }

    // All candidate keys failed during this request
    const remainingStats = this.getPoolStats();
    if (remainingStats.total > 0 && remainingStats.active === 0) {
      void this.notifyAllKeysExhausted(endpointPath, lastStatus, lastMessage);
      return {
        ok: false,
        reason: 'all_exhausted',
        lastStatus,
        lastMessage,
        attempts,
      };
    }

    return {
      ok: false,
      reason: 'network_error',
      lastStatus,
      lastMessage,
      attempts,
    };
  }
}

export const apiKeyManager = new YouTubeApiKeyManager();
