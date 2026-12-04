import crypto from 'node:crypto';
import type {
  QuotaBucketName,
  QuotaBucketStatus,
  QuotaSummaryResponse,
  ServerQuotaLog,
} from '../types.ts';
import { ytCache } from './cache.ts';
import { sqliteDb } from './db.ts';

interface BucketConfig {
  bucket: QuotaBucketName;
  labelEn: string;
  labelKm: string;
  limit: number;
  unitLabel: 'calls' | 'units';
}

const BUCKET_CONFIGS: BucketConfig[] = [
  {
    bucket: 'search_list',
    labelEn: 'Feed & Search Bucket',
    labelKm: 'កូតាស្វែងរក និង Feed',
    limit: 500,
    unitLabel: 'calls',
  },
  {
    bucket: 'videos_insert',
    labelEn: 'Upload Bucket',
    labelKm: 'កូតាបង្ហោះវីដេអូ',
    limit: 100,
    unitLabel: 'calls',
  },
  {
    bucket: 'batch_stats',
    labelEn: 'Batch Stats Bucket',
    labelKm: 'កូតាស្ថិតិជាក្រុម',
    limit: 10000,
    unitLabel: 'units',
  },
  {
    bucket: 'general_units',
    labelEn: 'General Read / Write Bucket',
    labelKm: 'កូតាទូទៅ (Read / Write)',
    limit: 10000,
    unitLabel: 'units',
  },
];

const CIRCUIT_BREAKER_THRESHOLD = 0.9;
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 360;

export function getPacificDateInfo(now = new Date()) {
  const ptFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const quotaDatePt = ptFormatter.format(now);

  const tzPart = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    timeZoneName: 'short',
  })
    .formatToParts(now)
    .find((p) => p.type === 'timeZoneName')?.value;

  const isDst = tzPart === 'PDT';
  const resetTimeCambodia = isDst ? '14:00 (UTC+7 · PDT)' : '15:00 (UTC+7 · PST)';

  const ptParts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(now);

  const hour = Number(ptParts.find((p) => p.type === 'hour')?.value ?? 0) % 24;
  const minute = Number(ptParts.find((p) => p.type === 'minute')?.value ?? 0);
  const second = Number(ptParts.find((p) => p.type === 'second')?.value ?? 0);

  const elapsedToday = hour * 3600 + minute * 60 + second;
  const nextResetInSeconds = Math.max(1, 86400 - elapsedToday);

  return { quotaDatePt, isDst, resetTimeCambodia, nextResetInSeconds };
}

class QuotaManager {
  private rateLimitLog = new Map<string, number[]>();
  private manualCircuitBreaker = false;

  private getTodayBuckets(quotaDatePt: string): Record<QuotaBucketName, number> {
    const usage: Record<QuotaBucketName, number> = {
      search_list: 0,
      videos_insert: 0,
      batch_stats: 0,
      general_units: 0,
    };

    // Only count actual YouTube Data API v3 calls toward the Data API quota circuit breaker
    const rows = sqliteDb
      .prepare(
        `SELECT bucket_name, COALESCE(SUM(units_used), 0) AS total_units
         FROM quota_logs
         WHERE quota_date_pt = ? AND cache_hit = 0 AND source = 'youtube_data_api'
         GROUP BY bucket_name`
      )
      .all(quotaDatePt) as Array<{ bucket_name: QuotaBucketName; total_units: number }>;

    for (const row of rows) {
      if (row.bucket_name in usage) {
        usage[row.bucket_name] = Number(row.total_units || 0);
      }
    }
    return usage;
  }

  checkRateLimit(clientKey: string): {
    allowed: boolean;
    remaining: number;
    resetInSeconds: number;
  } {
    const now = Date.now();
    const cutoff = now - RATE_LIMIT_WINDOW_MS;
    const timestamps = (this.rateLimitLog.get(clientKey) ?? []).filter((ts) => ts > cutoff);
    if (timestamps.length >= RATE_LIMIT_MAX_REQUESTS) {
      const oldest = timestamps[0] ?? now;
      return {
        allowed: false,
        remaining: 0,
        resetInSeconds: Math.max(1, Math.ceil((oldest + RATE_LIMIT_WINDOW_MS - now) / 1000)),
      };
    }
    timestamps.push(now);
    this.rateLimitLog.set(clientKey, timestamps);
    return {
      allowed: true,
      remaining: Math.max(0, RATE_LIMIT_MAX_REQUESTS - timestamps.length),
      resetInSeconds: Math.ceil(RATE_LIMIT_WINDOW_MS / 1000),
    };
  }

  isCircuitBreakerTripped(bucket?: QuotaBucketName): boolean {
    if (this.manualCircuitBreaker) return true;
    const { quotaDatePt } = getPacificDateInfo();
    const usage = this.getTodayBuckets(quotaDatePt);
    if (bucket) {
      const cfg = BUCKET_CONFIGS.find((c) => c.bucket === bucket);
      if (!cfg) return false;
      return usage[bucket] / cfg.limit >= CIRCUIT_BREAKER_THRESHOLD;
    }
    return BUCKET_CONFIGS.some(
      (cfg) => usage[cfg.bucket] / cfg.limit >= CIRCUIT_BREAKER_THRESHOLD
    );
  }

  setManualCircuitBreaker(enabled: boolean): void {
    this.manualCircuitBreaker = enabled;
  }

  recordUsage(params: {
    bucketName: QuotaBucketName;
    endpoint: string;
    unitsUsed: number;
    cacheHit: boolean;
    source: 'youtube_data_api' | 'youtube_auto_feed' | 'cache' | 'fallback_catalog';
  }): ServerQuotaLog {
    const { quotaDatePt } = getPacificDateInfo();
    const logEntry: ServerQuotaLog = {
      id: crypto.randomUUID(),
      quotaDatePt,
      bucketName: params.bucketName,
      endpoint: params.endpoint.slice(0, 120),
      unitsUsed: params.cacheHit ? 0 : params.unitsUsed,
      cacheHit: params.cacheHit,
      timestamp: new Date().toISOString(),
      source: params.source,
    };

    sqliteDb
      .prepare(
        `INSERT INTO quota_logs (id, quota_date_pt, bucket_name, endpoint, units_used, cache_hit, source, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        logEntry.id,
        logEntry.quotaDatePt,
        logEntry.bucketName,
        logEntry.endpoint,
        logEntry.unitsUsed,
        logEntry.cacheHit ? 1 : 0,
        logEntry.source,
        logEntry.timestamp
      );

    return logEntry;
  }

  getSummary(): QuotaSummaryResponse {
    const { quotaDatePt, isDst, resetTimeCambodia, nextResetInSeconds } = getPacificDateInfo();
    const usage = this.getTodayBuckets(quotaDatePt);

    const buckets: QuotaBucketStatus[] = BUCKET_CONFIGS.map((cfg) => {
      const used = usage[cfg.bucket];
      const percent = Math.min(100, Math.round((used / cfg.limit) * 1000) / 10);
      return {
        bucket: cfg.bucket,
        labelEn: cfg.labelEn,
        labelKm: cfg.labelKm,
        used,
        limit: cfg.limit,
        unitLabel: cfg.unitLabel,
        percent,
        circuitBreakerTripped:
          this.manualCircuitBreaker || used / cfg.limit >= CIRCUIT_BREAKER_THRESHOLD,
      };
    });

    const recentRows = sqliteDb
      .prepare(
        `SELECT id, quota_date_pt, bucket_name, endpoint, units_used, cache_hit, source, created_at
         FROM quota_logs
         ORDER BY created_at DESC
         LIMIT 30`
      )
      .all() as Array<{
      id: string;
      quota_date_pt: string;
      bucket_name: QuotaBucketName;
      endpoint: string;
      units_used: number;
      cache_hit: number;
      source: 'youtube_data_api' | 'youtube_auto_feed' | 'cache' | 'fallback_catalog';
      created_at: string;
    }>;

    const recentLogs: ServerQuotaLog[] = recentRows.map((row) => ({
      id: row.id,
      quotaDatePt: row.quota_date_pt,
      bucketName: row.bucket_name,
      endpoint: row.endpoint,
      unitsUsed: row.units_used,
      cacheHit: Boolean(row.cache_hit),
      source: row.source,
      timestamp: row.created_at,
    }));

    return {
      quotaDatePt,
      resetTimeCambodia,
      nextResetInSeconds,
      isDst,
      autoFeedActive: true,
      circuitBreakerActive: this.isCircuitBreakerTripped(),
      manualCircuitBreaker: this.manualCircuitBreaker,
      buckets,
      cacheStats: ytCache.getStats(),
      recentLogs,
    };
  }
}

export const quotaManager = new QuotaManager();
