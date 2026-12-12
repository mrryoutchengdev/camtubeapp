import { sqliteDb } from './db.ts';

const MAX_CACHE_ENTRIES = 500;

export function normalizeSearchQuery(rawQuery: string): string {
  return rawQuery
    .normalize('NFC')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .slice(0, 120);
}

export class PersistentYouTubeCache {
  get<T>(key: string): { value: T; etag?: string } | null {
    const now = Date.now();
    const row = sqliteDb
      .prepare('SELECT payload_json, etag, expires_at, units_saved_per_hit FROM cache_entries WHERE cache_key = ?')
      .get(key) as
      | {
          payload_json: string;
          etag: string | null;
          expires_at: number;
          units_saved_per_hit: number;
        }
      | undefined;

    if (!row) {
      sqliteDb.prepare('UPDATE cache_metrics SET misses = misses + 1 WHERE id = 1').run();
      return null;
    }

    if (now > row.expires_at) {
      sqliteDb.prepare('DELETE FROM cache_entries WHERE cache_key = ?').run(key);
      sqliteDb.prepare('UPDATE cache_metrics SET misses = misses + 1 WHERE id = 1').run();
      return null;
    }

    try {
      const value = JSON.parse(row.payload_json) as T;
      sqliteDb
        .prepare(
          'UPDATE cache_metrics SET hits = hits + 1, estimated_units_saved = estimated_units_saved + ? WHERE id = 1'
        )
        .run(row.units_saved_per_hit);
      return {
        value,
        etag: row.etag ?? undefined,
      };
    } catch {
      sqliteDb.prepare('DELETE FROM cache_entries WHERE cache_key = ?').run(key);
      sqliteDb.prepare('UPDATE cache_metrics SET misses = misses + 1 WHERE id = 1').run();
      return null;
    }
  }

  set<T>(key: string, value: T, ttlSeconds: number, estimatedUnitsSavedPerHit = 1, etag?: string): void {
    const now = Date.now();
    const expiresAt = now + ttlSeconds * 1000;
    const payloadJson = JSON.stringify(value);

    sqliteDb
      .prepare(
        `INSERT INTO cache_entries (cache_key, payload_json, etag, expires_at, units_saved_per_hit, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET
           payload_json = excluded.payload_json,
           etag = excluded.etag,
           expires_at = excluded.expires_at,
           units_saved_per_hit = excluded.units_saved_per_hit,
           updated_at = excluded.updated_at`
      )
      .run(key, payloadJson, etag ?? null, expiresAt, estimatedUnitsSavedPerHit, now);

    // Prune expired or oldest entries if cache grows beyond limit
    const countRow = sqliteDb.prepare('SELECT COUNT(*) as cnt FROM cache_entries').get() as { cnt: number };
    if (countRow.cnt > MAX_CACHE_ENTRIES) {
      sqliteDb.prepare('DELETE FROM cache_entries WHERE expires_at < ?').run(now);
      sqliteDb
        .prepare(
          `DELETE FROM cache_entries WHERE cache_key IN (
             SELECT cache_key FROM cache_entries ORDER BY updated_at ASC LIMIT ?
           )`
        )
        .run(Math.max(0, countRow.cnt - MAX_CACHE_ENTRIES + 20));
    }
  }

  clear(): void {
    sqliteDb.prepare('DELETE FROM cache_entries').run();
  }

  getStats() {
    const now = Date.now();
    sqliteDb.prepare('DELETE FROM cache_entries WHERE expires_at < ?').run(now);

    const metrics = sqliteDb
      .prepare('SELECT hits, misses, estimated_units_saved FROM cache_metrics WHERE id = 1')
      .get() as { hits: number; misses: number; estimated_units_saved: number } | undefined;

    const countRow = sqliteDb.prepare('SELECT COUNT(*) as cnt FROM cache_entries').get() as { cnt: number };

    const hits = metrics?.hits ?? 0;
    const misses = metrics?.misses ?? 0;
    const total = hits + misses;

    return {
      hits,
      misses,
      hitRatePercent: total === 0 ? 0 : Math.round((hits / total) * 100),
      activeKeys: countRow?.cnt ?? 0,
      estimatedUnitsSaved: metrics?.estimated_units_saved ?? 0,
    };
  }
}

export const ytCache = new PersistentYouTubeCache();
