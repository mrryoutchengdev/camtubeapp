import crypto from 'node:crypto';
import type { GeminiApiKeySummary, YouTubeApiKeySummary } from '../types.ts';
import { apiKeyManager } from './apiKeyManager.ts';
import { ytCache } from './cache.ts';
import {
  addFeedKeywords,
  getFeedKeywords,
  getFeedKeywordsJsonString,
  removeFeedKeyword,
  replaceFeedKeywords,
} from './feedKeywords.ts';
import { geminiKeyManager, type GeminiAllKeysExhaustedContext } from './geminiKeyManager.ts';

interface TelegramUser {
  id: number;
  username?: string;
  first_name?: string;
}

interface TelegramChat {
  id: number;
  type: string;
}

interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: TelegramChat;
  text?: string;
}

interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  data?: string;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

type InlineKeyboardButton = {
  text: string;
  callback_data: string;
};

type AdminDialogState = {
  mode:
    | 'awaiting_add_key'
    | 'awaiting_add_gemini_key'
    | 'awaiting_add_keyword'
    | 'awaiting_replace_keywords';
  expiresAt: number;
};

const DIALOG_TTL_MS = 10 * 60 * 1000;

function parseAdminIds(raw: string | undefined): Set<string> {
  const ids = new Set<string>();
  if (!raw) return ids;
  for (const part of raw.split(',')) {
    const clean = part.trim();
    if (/^\d{4,20}$/.test(clean)) {
      ids.add(clean);
    }
  }
  return ids;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatKeyStatusBadge(status: YouTubeApiKeySummary['status']): string {
  switch (status) {
    case 'active':
      return '🟢 Active';
    case 'quota_exceeded':
      return '🟠 Quota Exceeded';
    case 'error':
      return '🔴 Error';
    case 'disabled':
      return '⚪ Disabled';
  }
}

function parseKeywordsInput(rawInput: string): string[] {
  const trimmed = rawInput.trim();
  if (!trimmed) return [];
  // Support JSON array input e.g. ["Khmer music", "VannDa"]
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map((v) => String(v));
      }
    } catch {
      // Fall through to delimiter split
    }
  }
  // Support comma-separated or newline-separated keywords
  return trimmed
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function buildMainMenuKeyboard(): { inline_keyboard: InlineKeyboardButton[][] } {
  return {
    inline_keyboard: [
      [{ text: '➕ បន្ថែម YouTube Key', callback_data: 'menu:add_key' }],
      [
        { text: '📋 YouTube Keys', callback_data: 'menu:list_keys' },
        { text: '🗑 លុប YouTube Key', callback_data: 'menu:delete_menu' },
      ],
      [
        { text: '🤖 Gemini AI Keys', callback_data: 'menu:list_gemini_keys' },
        { text: '➕ បន្ថែម Gemini Key', callback_data: 'menu:add_gemini_key' },
      ],
      [
        { text: '🔄 Reset Gemini Quota', callback_data: 'menu:reset_gemini_keys' },
        { text: '🗑 លុប Gemini Key', callback_data: 'menu:delete_gemini_menu' },
      ],
      [
        { text: '🏷 Feed Keywords (JSON)', callback_data: 'menu:list_keywords' },
        { text: '➕ បន្ថែម Keyword', callback_data: 'menu:add_keyword' },
      ],
      [
        { text: '✏️ កែ JSON Keywords', callback_data: 'menu:edit_keywords' },
        { text: '🗑 លុប Keyword', callback_data: 'menu:delete_keyword_menu' },
      ],
      [
        { text: '🔄 Reset YouTube Keys', callback_data: 'menu:reset_keys' },
        { text: '📊 ស្ថានភាព (Status)', callback_data: 'menu:status' },
      ],
    ],
  };
}

class CamTubeTelegramBot {
  private token: string;
  private adminIds: Set<string>;
  private pollingActive = false;
  private pollingOffset = 0;
  private pollingTimer: ReturnType<typeof setTimeout> | null = null;
  private adminStates = new Map<string, AdminDialogState>();
  private unsubAlert: (() => void) | null = null;
  private unsubGeminiAlert: (() => void) | null = null;

  constructor() {
    this.token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
    this.adminIds = parseAdminIds(process.env.ADMIN_TELEGRAM_ID);
  }

  isConfigured(): boolean {
    return this.token.length > 20 && this.adminIds.size > 0;
  }

  getWebhookSecret(): string {
    const explicit = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
    if (explicit) return explicit;
    if (!this.token) return '';
    return crypto.createHash('sha256').update(`camtube_tg_webhook:${this.token}`).digest('hex').slice(0, 48);
  }

  verifyWebhookSecret(headerValue: string | undefined): boolean {
    const expected = this.getWebhookSecret();
    if (!expected || !headerValue) return false;
    const a = Buffer.from(headerValue, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  private isAuthorizedAdmin(userId?: number): boolean {
    if (typeof userId !== 'number') return false;
    return this.adminIds.has(String(userId));
  }

  private async callTelegramApi<T = unknown>(
    method: string,
    payload: Record<string, unknown>,
    timeoutMs = 10000
  ): Promise<{ ok: boolean; result?: T; description?: string }> {
    if (!this.token) return { ok: false, description: 'Missing TELEGRAM_BOT_TOKEN' };
    try {
      const res = await fetch(`https://api.telegram.org/bot${this.token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const json = (await res.json()) as { ok?: boolean; result?: T; description?: string };
      return {
        ok: Boolean(json.ok),
        result: json.result,
        description: json.description,
      };
    } catch (err) {
      return {
        ok: false,
        description: err instanceof Error ? err.message : 'Telegram request failed',
      };
    }
  }

  private async sendMessage(
    chatId: number | string,
    text: string,
    replyMarkup?: { inline_keyboard: InlineKeyboardButton[][] }
  ): Promise<void> {
    const payload: Record<string, unknown> = {
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    };
    if (replyMarkup) {
      payload.reply_markup = replyMarkup;
    }
    await this.callTelegramApi('sendMessage', payload);
  }

  private async answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void> {
    await this.callTelegramApi('answerCallbackQuery', {
      callback_query_id: callbackQueryId,
      text: text || '',
      show_alert: false,
    });
  }

  private async tryDeleteMessage(chatId: number, messageId: number): Promise<void> {
    await this.callTelegramApi('deleteMessage', {
      chat_id: chatId,
      message_id: messageId,
    });
  }

  private buildStartText(): string {
    const stats = apiKeyManager.getPoolStats();
    const geminiStats = geminiKeyManager.getPoolStats();
    const keywords = getFeedKeywords();
    return [
      '<b>🎬 CamTube Admin Bot (@CamTubeAppBot)</b>',
      'ប្រព័ន្ធគ្រប់គ្រង YouTube Keys, Gemini AI Voice Keys & Feed Keywords',
      '',
      `• 📺 YouTube Keys: <b>${stats.total}</b> (🟢 ${stats.active} | 🟠 ${stats.quotaExceeded} | 🔴 ${stats.error})`,
      `• 🤖 Gemini AI Keys: <b>${geminiStats.total}</b> (🟢 ${geminiStats.active} | 🟠 ${geminiStats.quotaExceeded} | 🔴 ${geminiStats.error}) • ថ្ងៃនេះ: <b>${geminiStats.totalDailyRequests}</b> reqs`,
      `• 🏷 Feed Keywords (JSON): <b>${keywords.length}</b>`,
      '',
      '<b>Commands រហ័ស:</b>',
      '<code>/keys</code> | <code>/addkey</code> | <code>/resetkeys</code> — គ្រប់គ្រង YouTube Keys',
      '<code>/geminikeys</code> | <code>/addgeminikey</code> | <code>/resetgemini</code> — គ្រប់គ្រង Gemini AI Keys',
      '<code>/keywords</code> | <code>/addkeyword</code> | <code>/setkeywords</code> — Feed Keywords',
      '<code>/status</code> — ស្ថានភាពប្រព័ន្ធទាំងមូល',
    ].join('\n');
  }

  private buildKeysListText(): string {
    const keys = apiKeyManager.listApiKeys();
    if (keys.length === 0) {
      return [
        '<b>📋 បញ្ជី YouTube API Keys</b>',
        '',
        'មិនទាន់មាន API Key ក្នុង Database នៅឡើយទេ។',
        '<i>(កម្មវិធីកំពុងប្រើប្រាស់ Zero-Key RSS Fallback ជាបណ្ដោះអាសន្ន)</i>',
        '',
        'ចុចប៊ូតុង <b>➕ បន្ថែម API Key</b> ខាងក្រោម ដើម្បីបញ្ចូល Key ដំបូង។',
      ].join('\n');
    }

    const lines: string[] = [`<b>📋 បញ្ជី YouTube API Keys (${keys.length})</b>`, ''];

    keys.forEach((k, idx) => {
      const labelPart = k.label ? ` — <b>${escapeHtml(k.label)}</b>` : '';
      lines.push(
        `${idx + 1}. <code>${escapeHtml(k.maskedKey)}</code>${labelPart}\n` +
          `   ${formatKeyStatusBadge(k.status)} | Calls: <b>${k.requestCount}</b> | Errors: <b>${k.errorCount}</b>\n` +
          `   ID: <code>${escapeHtml(k.id)}</code>` +
          (k.lastErrorMessage
            ? `\n   ⚠️ <i>${escapeHtml(k.lastErrorMessage.slice(0, 90))}</i>`
            : '')
      );
    });

    return lines.join('\n');
  }

  private buildKeywordsListText(): string {
    const keywords = getFeedKeywords();
    const numbered = keywords.map((kw, i) => `${i + 1}. ${escapeHtml(kw)}`).join('\n');
    const jsonPreview = escapeHtml(getFeedKeywordsJsonString().slice(0, 1400));
    return [
      `<b>🏷 Dynamic Feed Keywords (${keywords.length})</b>`,
      'ប្រើសម្រាប់ Pull-to-Refresh ទាញវីដេអូថ្មីៗដោយចៃដន្យ (Randomized Feed):',
      '',
      numbered,
      '',
      '<b>JSON (feed_keywords.json):</b>',
      `<pre>${jsonPreview}</pre>`,
    ].join('\n');
  }

  private buildDeleteKeyMenuKeyboard(): { inline_keyboard: InlineKeyboardButton[][] } {
    const keys = apiKeyManager.listApiKeys();
    const rows: InlineKeyboardButton[][] = keys.map((k, idx) => [
      {
        text: `🗑 #${idx + 1} ${k.maskedKey}${k.label ? ` (${k.label})` : ''} [${k.status}]`,
        callback_data: `del:${k.id}`,
      },
    ]);
    rows.push([{ text: '⬅️ ត្រឡប់ទៅម៉ឺនុយដើម (Back)', callback_data: 'menu:home' }]);
    return { inline_keyboard: rows };
  }

  private buildDeleteKeywordMenuKeyboard(): { inline_keyboard: InlineKeyboardButton[][] } {
    const keywords = getFeedKeywords();
    const rows: InlineKeyboardButton[][] = keywords.slice(0, 25).map((kw, idx) => [
      {
        text: `🗑 #${idx + 1} ${kw.slice(0, 42)}`,
        callback_data: `delkw:${idx + 1}`,
      },
    ]);
    rows.push([{ text: '⬅️ ត្រឡប់ទៅម៉ឺនុយដើម (Back)', callback_data: 'menu:home' }]);
    return { inline_keyboard: rows };
  }

  private buildGeminiKeysListText(): string {
    const keys: GeminiApiKeySummary[] = geminiKeyManager.listApiKeys();
    const stats = geminiKeyManager.getPoolStats();
    if (keys.length === 0) {
      return [
        '<b>🤖 បញ្ជី Gemini AI API Keys</b>',
        '',
        'មិនទាន់មាន Gemini API Key ទេ (Env ឬ SQLite Fallback)។',
        'ចុច <b>➕ បន្ថែម Gemini Key</b> ឬកំណត់ <code>GEMINI_API_KEY</code> ក្នុង Environment Variables។',
      ].join('\n');
    }

    const lines: string[] = [
      `<b>🤖 បញ្ជី Gemini AI API Keys (${keys.length})</b>`,
      `កាលបរិច្ឆេទប្រើប្រាស់: <b>${escapeHtml(stats.usageDate)}</b> | សរុបថ្ងៃនេះ: <b>${stats.totalDailyRequests}</b> reqs`,
      '',
    ];

    keys.forEach((k, idx) => {
      const sourceTag =
        k.source === 'env_primary'
          ? 'Priority #1 Env'
          : k.source === 'env_fallback'
            ? 'Priority #2 Env'
            : 'Priority #3 DB';
      lines.push(
        `${idx + 1}. <code>${escapeHtml(k.maskedKey)}</code> — <b>${escapeHtml(k.label || sourceTag)}</b>\n` +
          `   ${formatKeyStatusBadge(k.status)} | Daily: <b>${k.dailyRequestCount}</b> | Total: <b>${k.requestCount}</b> | Err: <b>${k.errorCount}</b>\n` +
          `   Source: <i>${sourceTag}</i> | ID: <code>${escapeHtml(k.id)}</code>` +
          (k.lastErrorMessage
            ? `\n   ⚠️ <i>${escapeHtml(k.lastErrorMessage.slice(0, 90))}</i>`
            : '')
      );
    });

    return lines.join('\n');
  }

  private buildDeleteGeminiKeyMenuKeyboard(): { inline_keyboard: InlineKeyboardButton[][] } {
    const dbKeys = geminiKeyManager.listApiKeys().filter((k) => k.source === 'db_fallback');
    const rows: InlineKeyboardButton[][] = dbKeys.map((k, idx) => [
      {
        text: `🗑 #${idx + 1} ${k.maskedKey}${k.label ? ` (${k.label})` : ''} [${k.status}]`,
        callback_data: `delg:${k.id}`,
      },
    ]);
    rows.push([{ text: '⬅️ ត្រឡប់ទៅម៉ឺនុយដើម (Back)', callback_data: 'menu:home' }]);
    return { inline_keyboard: rows };
  }

  private buildStatusText(): string {
    const stats = apiKeyManager.getPoolStats();
    const geminiStats = geminiKeyManager.getPoolStats();
    const cache = ytCache.getStats();
    const kwCount = getFeedKeywords().length;
    return [
      '<b>📊 ស្ថានភាពប្រព័ន្ធ CamTube API Pool</b>',
      '',
      '<b>📺 YouTube Data API Pool:</b>',
      `• Keys សរុប: <b>${stats.total}</b> (🟢 ${stats.active} | 🟠 ${stats.quotaExceeded} | 🔴 ${stats.error})`,
      `• Round-Robin Cursor: <b>#${stats.roundRobinCursor}</b>`,
      '',
      '<b>🤖 Gemini AI Voice Pool:</b>',
      `• Keys សរុប: <b>${geminiStats.total}</b> (🟢 ${geminiStats.active} | 🟠 ${geminiStats.quotaExceeded} | 🔴 ${geminiStats.error})`,
      `• ការប្រើប្រាស់ថ្ងៃនេះ (${escapeHtml(geminiStats.usageDate)}): <b>${geminiStats.totalDailyRequests}</b> requests`,
      `• Active Source: <code>${escapeHtml(geminiStats.activeSource)}</code>`,
      '',
      `• 🏷 Feed Keywords: <b>${kwCount}</b>`,
      `• SQLite Cache Hit Rate: <b>${cache.hitRatePercent}%</b> (${cache.hits} hits / ${cache.misses} misses)`,
      `• Active Cached Queries: <b>${cache.activeKeys}</b>`,
    ].join('\n');
  }

  private async handleAddGeminiKeySubmission(
    chatId: number,
    messageId: number,
    rawInput: string
  ): Promise<void> {
    const cleaned = rawInput.trim();
    let rawKey = '';
    let label = '';

    if (cleaned.includes('|')) {
      const [kPart, ...rest] = cleaned.split('|');
      rawKey = kPart.trim();
      label = rest.join('|').trim();
    } else {
      const parts = cleaned.split(/\s+/);
      rawKey = parts[0] || '';
      label = parts.slice(1).join(' ').trim();
    }

    await this.tryDeleteMessage(chatId, messageId);

    const result = geminiKeyManager.addFallbackApiKey(rawKey, label);
    if (!result.added || !result.key) {
      await this.sendMessage(
        chatId,
        `❌ <b>មិនអាចបន្ថែម Gemini API Key បានទេ</b>\n${escapeHtml(result.error || 'Invalid key format.')}`,
        buildMainMenuKeyboard()
      );
      return;
    }

    const stats = geminiKeyManager.getPoolStats();
    await this.sendMessage(
      chatId,
      [
        '✅ <b>បានបន្ថែម Gemini AI Fallback Key ដោយជោគជ័យ!</b>',
        `• Key: <code>${escapeHtml(result.key.maskedKey)}</code>`,
        result.key.label ? `• ឈ្មោះ (Label): <b>${escapeHtml(result.key.label)}</b>` : '',
        `• ស្ថានភាព: ${formatKeyStatusBadge(result.key.status)}`,
        `• Gemini Keys Active: <b>${stats.active}/${stats.total}</b>`,
        '',
        '<i>🔒 Key ត្រូវបាន Encrypt (AES-256-GCM) រក្សាទុកក្នុង SQLite ហើយសារដើមត្រូវបានលុប។</i>',
      ]
        .filter(Boolean)
        .join('\n'),
      buildMainMenuKeyboard()
    );
  }

  private async handleAddKeySubmission(
    chatId: number,
    messageId: number,
    rawInput: string
  ): Promise<void> {
    const cleaned = rawInput.trim();
    let rawKey = '';
    let label = '';

    if (cleaned.includes('|')) {
      const [kPart, ...rest] = cleaned.split('|');
      rawKey = kPart.trim();
      label = rest.join('|').trim();
    } else {
      const parts = cleaned.split(/\s+/);
      rawKey = parts[0] || '';
      label = parts.slice(1).join(' ').trim();
    }

    await this.tryDeleteMessage(chatId, messageId);

    const result = apiKeyManager.addApiKey(rawKey, label);
    if (!result.added || !result.key) {
      await this.sendMessage(
        chatId,
        `❌ <b>មិនអាចបន្ថែម API Key បានទេ</b>\n${escapeHtml(result.error || 'Invalid key format.')}\n\nសូមផ្ញើ Key ត្រឹមត្រូវ (ចាប់ផ្តើមដោយ <code>AIza...</code>) ឬចុច /start ដើម្បីត្រឡប់ក្រោយ។`,
        buildMainMenuKeyboard()
      );
      return;
    }

    const stats = apiKeyManager.getPoolStats();
    await this.sendMessage(
      chatId,
      [
        '✅ <b>បានបន្ថែម YouTube API Key ដោយជោគជ័យ!</b>',
        `• Key: <code>${escapeHtml(result.key.maskedKey)}</code>`,
        result.key.label ? `• ឈ្មោះ (Label): <b>${escapeHtml(result.key.label)}</b>` : '',
        `• ស្ថានភាព: ${formatKeyStatusBadge(result.key.status)}`,
        `• Keys Active បច្ចុប្បន្ន: <b>${stats.active}/${stats.total}</b>`,
        '',
        '<i>🔒 Key ត្រូវបាន Encrypt (AES-256-GCM) រក្សាទុកក្នុង SQLite ហើយសារដើមត្រូវបានលុបដើម្បីសុវត្ថិភាព។</i>',
      ]
        .filter(Boolean)
        .join('\n'),
      buildMainMenuKeyboard()
    );
  }

  private async handleAddKeywordsSubmission(chatId: number, rawInput: string): Promise<void> {
    const parsed = parseKeywordsInput(rawInput);
    const result = addFeedKeywords(parsed);
    if (result.added.length === 0) {
      await this.sendMessage(
        chatId,
        '⚠️ មិនមាន Keyword ថ្មីត្រូវបានបន្ថែមទេ (អាចមានរួចហើយ ឬទទេ)។',
        buildMainMenuKeyboard()
      );
      return;
    }
    await this.sendMessage(
      chatId,
      [
        `✅ <b>បានបន្ថែម Feed Keywords ចំនួន ${result.added.length} ដោយជោគជ័យ!</b>`,
        result.added.map((k) => `• <code>${escapeHtml(k)}</code>`).join('\n'),
        '',
        `សរុបបច្ចុប្បន្នក្នុង feed_keywords.json: <b>${result.keywords.length}</b>`,
      ].join('\n'),
      buildMainMenuKeyboard()
    );
  }

  private async handleReplaceKeywordsSubmission(chatId: number, rawInput: string): Promise<void> {
    const parsed = parseKeywordsInput(rawInput);
    const result = replaceFeedKeywords(parsed);
    if (!result.ok) {
      await this.sendMessage(
        chatId,
        `❌ ${escapeHtml(result.error || 'Invalid keywords input.')}`,
        buildMainMenuKeyboard()
      );
      return;
    }
    await this.sendMessage(
      chatId,
      `✅ <b>បានធ្វើបច្ចុប្បន្នភាព feed_keywords.json រួចរាល់!</b>\nសរុប Keywords ថ្មី: <b>${result.keywords.length}</b>`,
      buildMainMenuKeyboard()
    );
  }

  async processUpdate(update: TelegramUpdate): Promise<void> {
    if (update.callback_query) {
      const cq = update.callback_query;
      const fromId = cq.from?.id;
      const chatId = cq.message?.chat.id;

      if (!this.isAuthorizedAdmin(fromId)) {
        await this.answerCallbackQuery(cq.id, '⛔ Unauthorized: Admin only.');
        return;
      }

      await this.answerCallbackQuery(cq.id);
      if (!chatId) return;

      const data = cq.data || '';
      const adminKey = String(fromId);

      if (data === 'menu:home') {
        this.adminStates.delete(adminKey);
        await this.sendMessage(chatId, this.buildStartText(), buildMainMenuKeyboard());
        return;
      }

      if (data === 'menu:add_key') {
        this.adminStates.set(adminKey, {
          mode: 'awaiting_add_key',
          expiresAt: Date.now() + DIALOG_TTL_MS,
        });
        await this.sendMessage(
          chatId,
          [
            '<b>➕ បន្ថែម YouTube Data API v3 Key ថ្មី</b>',
            '',
            'សូមបញ្ចូល (Paste) API Key របស់អ្នកឥឡូវនេះ៖',
            '• ឧទាហរណ៍: <code>AIzaSyExampleKey1234567890...</code>',
            '• ឬដាក់ឈ្មោះសម្គាល់: <code>AIzaSyExampleKey... | Project 1</code>',
            '',
            '<i>ផ្ញើ <code>/cancel</code> ដើម្បីបោះបង់។</i>',
          ].join('\n')
        );
        return;
      }

      if (data === 'menu:list_keys') {
        this.adminStates.delete(adminKey);
        await this.sendMessage(chatId, this.buildKeysListText(), buildMainMenuKeyboard());
        return;
      }

      if (data === 'menu:delete_menu') {
        this.adminStates.delete(adminKey);
        const keys = apiKeyManager.listApiKeys();
        if (keys.length === 0) {
          await this.sendMessage(chatId, 'មិនមាន API Key សម្រាប់លុបទេ។', buildMainMenuKeyboard());
          return;
        }
        await this.sendMessage(
          chatId,
          '<b>🗑 ជ្រើសរើស API Key ដែលអ្នកចង់លុប៖</b>',
          this.buildDeleteKeyMenuKeyboard()
        );
        return;
      }

      if (data.startsWith('del:')) {
        const targetId = data.slice(4);
        const res = apiKeyManager.deleteApiKey(targetId);
        if (res.deleted && res.deletedKey) {
          await this.sendMessage(
            chatId,
            `🗑 បានលុប API Key <code>${escapeHtml(res.deletedKey.maskedKey)}</code> ដោយជោគជ័យ។`,
            buildMainMenuKeyboard()
          );
        } else {
          await this.sendMessage(
            chatId,
            '⚠️ រកមិនឃើញ API Key នោះទេ (ប្រហែលត្រូវបានលុបរួចហើយ)។',
            buildMainMenuKeyboard()
          );
        }
        return;
      }

      if (data === 'menu:list_keywords') {
        this.adminStates.delete(adminKey);
        await this.sendMessage(chatId, this.buildKeywordsListText(), buildMainMenuKeyboard());
        return;
      }

      if (data === 'menu:add_keyword') {
        this.adminStates.set(adminKey, {
          mode: 'awaiting_add_keyword',
          expiresAt: Date.now() + DIALOG_TTL_MS,
        });
        await this.sendMessage(
          chatId,
          [
            '<b>➕ បន្ថែម Feed Keyword ថ្មី (feed_keywords.json)</b>',
            '',
            'សូមផ្ញើពាក្យគន្លឹះមួយ ឬច្រើន (បំបែកដោយក្បៀស <code>,</code> ឬបន្ទាត់ថ្មី ឬ JSON Array)៖',
            'ឧទាហរណ៍: <code>Khmer Hip Hop, Phnom Penh Vlog, Acoustic Cover</code>',
            '',
            '<i>ផ្ញើ <code>/cancel</code> ដើម្បីបោះបង់។</i>',
          ].join('\n')
        );
        return;
      }

      if (data === 'menu:edit_keywords') {
        this.adminStates.set(adminKey, {
          mode: 'awaiting_replace_keywords',
          expiresAt: Date.now() + DIALOG_TTL_MS,
        });
        await this.sendMessage(
          chatId,
          [
            '<b>✏️ កែសម្រួលបញ្ជី JSON Keywords ទាំងមូល</b>',
            '',
            'សូមផ្ញើ JSON Array ថ្មី (ឬបញ្ជីបំបែកដោយក្បៀស) ដើម្បីជំនួស <code>feed_keywords.json</code>៖',
            '<code>["Khmer music 2026", "VannDa", "Cambodia news", "Lofi beats"]</code>',
            '',
            '<i>ផ្ញើ <code>/cancel</code> ដើម្បីបោះបង់។</i>',
          ].join('\n')
        );
        return;
      }

      if (data === 'menu:delete_keyword_menu') {
        this.adminStates.delete(adminKey);
        await this.sendMessage(
          chatId,
          '<b>🗑 ជ្រើសរើស Keyword ដែលអ្នកចង់លុបចេញពី feed_keywords.json៖</b>',
          this.buildDeleteKeywordMenuKeyboard()
        );
        return;
      }

      if (data.startsWith('delkw:')) {
        const idxStr = data.slice(6);
        const res = removeFeedKeyword(idxStr);
        if (res.removed) {
          await this.sendMessage(
            chatId,
            `🗑 បានលុប Keyword <code>${escapeHtml(res.removed)}</code> រួចរាល់ (នៅសល់ ${res.keywords.length})។`,
            buildMainMenuKeyboard()
          );
        } else {
          await this.sendMessage(
            chatId,
            '⚠️ រកមិនឃើញ Keyword នោះទេ។',
            buildMainMenuKeyboard()
          );
        }
        return;
      }

      if (data === 'menu:list_gemini_keys') {
        this.adminStates.delete(adminKey);
        await this.sendMessage(chatId, this.buildGeminiKeysListText(), buildMainMenuKeyboard());
        return;
      }

      if (data === 'menu:add_gemini_key') {
        this.adminStates.set(adminKey, {
          mode: 'awaiting_add_gemini_key',
          expiresAt: Date.now() + DIALOG_TTL_MS,
        });
        await this.sendMessage(
          chatId,
          [
            '<b>➕ បន្ថែម Gemini AI Fallback Key ថ្មី</b>',
            '',
            'សូមផ្ញើ Gemini API Key របស់អ្នកឥឡូវនេះ៖',
            '• ឧទាហរណ៍: <code>AIzaSyExampleKey... | Voice Backup 1</code>',
            '',
            '<i>ផ្ញើ <code>/cancel</code> ដើម្បីបោះបង់។</i>',
          ].join('\n')
        );
        return;
      }

      if (data === 'menu:delete_gemini_menu') {
        this.adminStates.delete(adminKey);
        const dbKeys = geminiKeyManager.listApiKeys().filter((k) => k.source === 'db_fallback');
        if (dbKeys.length === 0) {
          await this.sendMessage(
            chatId,
            'មិនមាន Gemini Fallback Key ក្នុង Database សម្រាប់លុបទេ (Keys ពី Environment Variables ត្រូវកែក្នុង Server Env)។',
            buildMainMenuKeyboard()
          );
          return;
        }
        await this.sendMessage(
          chatId,
          '<b>🗑 ជ្រើសរើស Gemini Fallback Key ដែលអ្នកចង់លុប៖</b>',
          this.buildDeleteGeminiKeyMenuKeyboard()
        );
        return;
      }

      if (data.startsWith('delg:')) {
        const targetId = data.slice(5);
        const res = geminiKeyManager.deleteFallbackApiKey(targetId);
        if (res.deleted && res.maskedKey) {
          await this.sendMessage(
            chatId,
            `🗑 បានលុប Gemini Key <code>${escapeHtml(res.maskedKey)}</code> ដោយជោគជ័យ។`,
            buildMainMenuKeyboard()
          );
        } else {
          await this.sendMessage(
            chatId,
            '⚠️ រកមិនឃើញ Gemini Fallback Key នោះទេ។',
            buildMainMenuKeyboard()
          );
        }
        return;
      }

      if (data === 'menu:reset_gemini_keys') {
        const count = geminiKeyManager.resetAllKeys({ resetDailyUsage: true });
        await this.sendMessage(
          chatId,
          `🔄 បាន Reset ស្ថានភាព និងចំនួនប្រើប្រាស់ប្រចាំថ្ងៃរបស់ Gemini AI Keys ចំនួន <b>${count}</b> ត្រឡប់ទៅ 🟢 <b>Active (0 reqs)</b> វិញដោយជោគជ័យ។`,
          buildMainMenuKeyboard()
        );
        return;
      }

      if (data === 'menu:reset_keys') {
        const count = apiKeyManager.resetAllKeys();
        await this.sendMessage(
          chatId,
          `🔄 បានកំណត់ស្ថានភាព YouTube API Keys ចំនួន <b>${count}</b> ត្រឡប់ទៅ 🟢 <b>Active</b> វិញដោយជោគជ័យ។`,
          buildMainMenuKeyboard()
        );
        return;
      }

      if (data === 'menu:status') {
        await this.sendMessage(chatId, this.buildStatusText(), buildMainMenuKeyboard());
        return;
      }

      return;
    }

    if (update.message) {
      const msg = update.message;
      const fromId = msg.from?.id;
      const chatId = msg.chat.id;
      const text = (msg.text || '').trim();

      if (!this.isAuthorizedAdmin(fromId)) {
        await this.sendMessage(
          chatId,
          '⛔ <b>Access Denied</b>\nBot @CamTubeAppBot អនុញ្ញាតឱ្យតែអ្នកគ្រប់គ្រង (Admin) ប៉ុណ្ណោះប្រើប្រាស់។'
        );
        return;
      }

      const adminKey = String(fromId);

      if (text === '/cancel') {
        this.adminStates.delete(adminKey);
        await this.sendMessage(chatId, 'បានបោះបង់សកម្មភាព។', buildMainMenuKeyboard());
        return;
      }

      if (text === '/start' || text === '/menu' || text === '/help') {
        this.adminStates.delete(adminKey);
        await this.sendMessage(chatId, this.buildStartText(), buildMainMenuKeyboard());
        return;
      }

      if (text === '/keys' || text === '/list') {
        this.adminStates.delete(adminKey);
        await this.sendMessage(chatId, this.buildKeysListText(), buildMainMenuKeyboard());
        return;
      }

      if (text === '/keywords') {
        this.adminStates.delete(adminKey);
        await this.sendMessage(chatId, this.buildKeywordsListText(), buildMainMenuKeyboard());
        return;
      }

      if (text.startsWith('/addkeyword')) {
        this.adminStates.delete(adminKey);
        const arg = text.replace(/^\/addkeyword(@\w+)?\s*/i, '').trim();
        if (!arg) {
          this.adminStates.set(adminKey, {
            mode: 'awaiting_add_keyword',
            expiresAt: Date.now() + DIALOG_TTL_MS,
          });
          await this.sendMessage(
            chatId,
            'សូមផ្ញើ Keyword ថ្មី (ឧ. <code>Khmer music, Phnom Penh food</code>)៖'
          );
          return;
        }
        await this.handleAddKeywordsSubmission(chatId, arg);
        return;
      }

      if (text.startsWith('/setkeywords')) {
        this.adminStates.delete(adminKey);
        const arg = text.replace(/^\/setkeywords(@\w+)?\s*/i, '').trim();
        if (!arg) {
          this.adminStates.set(adminKey, {
            mode: 'awaiting_replace_keywords',
            expiresAt: Date.now() + DIALOG_TTL_MS,
          });
          await this.sendMessage(
            chatId,
            'សូមផ្ញើ JSON Array ឬបញ្ជី Keywords ថ្មី (ឧ. <code>["Khmer song", "VannDa", "Lofi"]</code>)៖'
          );
          return;
        }
        await this.handleReplaceKeywordsSubmission(chatId, arg);
        return;
      }

      if (text.startsWith('/delkeyword')) {
        this.adminStates.delete(adminKey);
        const arg = text.replace(/^\/delkeyword(@\w+)?\s*/i, '').trim();
        if (!arg) {
          await this.sendMessage(
            chatId,
            '<b>🗑 ជ្រើសរើស Keyword ដែលអ្នកចង់លុប៖</b>',
            this.buildDeleteKeywordMenuKeyboard()
          );
          return;
        }
        const res = removeFeedKeyword(arg);
        if (res.removed) {
          await this.sendMessage(
            chatId,
            `🗑 បានលុប Keyword <code>${escapeHtml(res.removed)}</code> ដោយជោគជ័យ។`,
            buildMainMenuKeyboard()
          );
        } else {
          await this.sendMessage(
            chatId,
            '⚠️ រកមិនឃើញ Keyword នោះទេ។ ប្រើ /keywords ដើម្បីមើលលេខរៀង។',
            buildMainMenuKeyboard()
          );
        }
        return;
      }

      if (text === '/status') {
        this.adminStates.delete(adminKey);
        await this.sendMessage(chatId, this.buildStatusText(), buildMainMenuKeyboard());
        return;
      }

      if (text === '/resetkeys') {
        this.adminStates.delete(adminKey);
        const count = apiKeyManager.resetAllKeys();
        await this.sendMessage(
          chatId,
          `🔄 បានកំណត់ API Keys ចំនួន <b>${count}</b> ត្រឡប់ទៅ 🟢 <b>Active</b> វិញ។`,
          buildMainMenuKeyboard()
        );
        return;
      }

      if (text.startsWith('/addkey')) {
        this.adminStates.delete(adminKey);
        const arg = text.replace(/^\/addkey(@\w+)?\s*/i, '').trim();
        if (!arg) {
          this.adminStates.set(adminKey, {
            mode: 'awaiting_add_key',
            expiresAt: Date.now() + DIALOG_TTL_MS,
          });
          await this.sendMessage(
            chatId,
            'សូមផ្ញើ YouTube Data API v3 Key របស់អ្នកឥឡូវនេះ (ឧ. <code>AIzaSy... | Key 1</code>)៖'
          );
          return;
        }
        await this.handleAddKeySubmission(chatId, msg.message_id, arg);
        return;
      }

      if (text.startsWith('/deletekey')) {
        this.adminStates.delete(adminKey);
        const target = text.replace(/^\/deletekey(@\w+)?\s*/i, '').trim();
        if (!target) {
          await this.sendMessage(
            chatId,
            '<b>🗑 ជ្រើសរើស API Key ដែលអ្នកចង់លុប៖</b>',
            this.buildDeleteKeyMenuKeyboard()
          );
          return;
        }
        const res = apiKeyManager.deleteApiKey(target);
        if (res.deleted && res.deletedKey) {
          await this.sendMessage(
            chatId,
            `🗑 បានលុប API Key <code>${escapeHtml(res.deletedKey.maskedKey)}</code> ដោយជោគជ័យ។`,
            buildMainMenuKeyboard()
          );
        } else {
          await this.sendMessage(
            chatId,
            '⚠️ រកមិនឃើញ API Key តាម ID ឬលេខរៀងនោះទេ។ ប្រើ /keys ដើម្បីពិនិត្យ ID។',
            buildMainMenuKeyboard()
          );
        }
        return;
      }

      if (text === '/geminikeys') {
        this.adminStates.delete(adminKey);
        await this.sendMessage(chatId, this.buildGeminiKeysListText(), buildMainMenuKeyboard());
        return;
      }

      if (text === '/resetgemini') {
        this.adminStates.delete(adminKey);
        const count = geminiKeyManager.resetAllKeys({ resetDailyUsage: true });
        await this.sendMessage(
          chatId,
          `🔄 បាន Reset Gemini AI Keys ចំនួន <b>${count}</b> ត្រឡប់ទៅ 🟢 <b>Active</b> និងកំណត់ Daily Usage ទៅ 0 វិញ។`,
          buildMainMenuKeyboard()
        );
        return;
      }

      if (text.startsWith('/addgeminikey')) {
        this.adminStates.delete(adminKey);
        const arg = text.replace(/^\/addgeminikey(@\w+)?\s*/i, '').trim();
        if (!arg) {
          this.adminStates.set(adminKey, {
            mode: 'awaiting_add_gemini_key',
            expiresAt: Date.now() + DIALOG_TTL_MS,
          });
          await this.sendMessage(
            chatId,
            'សូមផ្ញើ Gemini AI API Key របស់អ្នកឥឡូវនេះ (ឧ. <code>AIzaSy... | Voice Key 2</code>)៖'
          );
          return;
        }
        await this.handleAddGeminiKeySubmission(chatId, msg.message_id, arg);
        return;
      }

      if (text.startsWith('/delgeminikey')) {
        this.adminStates.delete(adminKey);
        const target = text.replace(/^\/delgeminikey(@\w+)?\s*/i, '').trim();
        if (!target) {
          await this.sendMessage(
            chatId,
            '<b>🗑 ជ្រើសរើស Gemini Fallback Key ដែលអ្នកចង់លុប៖</b>',
            this.buildDeleteGeminiKeyMenuKeyboard()
          );
          return;
        }
        const res = geminiKeyManager.deleteFallbackApiKey(target);
        if (res.deleted && res.maskedKey) {
          await this.sendMessage(
            chatId,
            `🗑 បានលុប Gemini Key <code>${escapeHtml(res.maskedKey)}</code> ដោយជោគជ័យ។`,
            buildMainMenuKeyboard()
          );
        } else {
          await this.sendMessage(
            chatId,
            '⚠️ រកមិនឃើញ Gemini Fallback Key នោះទេ។ ប្រើ /geminikeys ដើម្បីពិនិត្យ ID។',
            buildMainMenuKeyboard()
          );
        }
        return;
      }

      // Check guided dialog state
      const activeState = this.adminStates.get(adminKey);
      if (activeState && activeState.expiresAt > Date.now()) {
        this.adminStates.delete(adminKey);
        if (activeState.mode === 'awaiting_add_key') {
          await this.handleAddKeySubmission(chatId, msg.message_id, text);
          return;
        }
        if (activeState.mode === 'awaiting_add_gemini_key') {
          await this.handleAddGeminiKeySubmission(chatId, msg.message_id, text);
          return;
        }
        if (activeState.mode === 'awaiting_add_keyword') {
          await this.handleAddKeywordsSubmission(chatId, text);
          return;
        }
        if (activeState.mode === 'awaiting_replace_keywords') {
          await this.handleReplaceKeywordsSubmission(chatId, text);
          return;
        }
      }

      // Convenience: if admin directly pastes a valid AIza... key without clicking Add Key first
      const firstToken = text.split(/[\s|]+/)[0] || '';
      if (apiKeyManager.validateKeyFormat(firstToken)) {
        await this.handleAddKeySubmission(chatId, msg.message_id, text);
        return;
      }

      await this.sendMessage(chatId, this.buildStartText(), buildMainMenuKeyboard());
    }
  }

  async sendAllKeysExhaustedAlert(context: {
    totalKeys: number;
    quotaExceededCount: number;
    errorCount: number;
    lastErrorCode?: number;
    lastErrorMessage?: string;
    endpoint: string;
  }): Promise<void> {
    if (!this.isConfigured()) return;

    const alertText = [
      '🚨 <b>[ALERT] CamTube YouTube API Keys អស់ទាំងអស់ហើយ!</b>',
      '',
      `• Keys សរុបក្នុង Database: <b>${context.totalKeys}</b>`,
      `• 🟠 Quota Exceeded: <b>${context.quotaExceededCount}</b>`,
      `• 🔴 Error: <b>${context.errorCount}</b>`,
      `• Endpoint ចុងក្រោយ: <code>${escapeHtml(context.endpoint)}</code>`,
      context.lastErrorCode
        ? `• Error ចុងក្រោយ: <b>HTTP ${context.lastErrorCode}</b> — <i>${escapeHtml(
            (context.lastErrorMessage || '').slice(0, 140)
          )}</i>`
        : '',
      '',
      '⚠️ កម្មវិធីបានប្តូរទៅ Zero-Key RSS Fallback ជាបណ្ដោះអាសន្នដើម្បីកុំឱ្យដាច់វីដេអូ។',
      'សូមបន្ថែម YouTube Data API v3 Key ថ្មីខាងក្រោម៖',
    ]
      .filter(Boolean)
      .join('\n');

    for (const adminId of this.adminIds) {
      await this.sendMessage(adminId, alertText, {
        inline_keyboard: [
          [{ text: '➕ បន្ថែម API Key ថ្មី (Add Key)', callback_data: 'menu:add_key' }],
          [
            { text: '📋 មើលបញ្ជី Keys', callback_data: 'menu:list_keys' },
            { text: '🔄 Reset Keys', callback_data: 'menu:reset_keys' },
          ],
        ],
      });
    }
  }

  private async pollLoop(): Promise<void> {
    if (!this.pollingActive) return;

    let nextDelayMs = 600;
    try {
      const res = await this.callTelegramApi<TelegramUpdate[]>(
        'getUpdates',
        {
          offset: this.pollingOffset,
          timeout: 25,
          allowed_updates: ['message', 'callback_query'],
        },
        32000
      );

      if (res.ok && Array.isArray(res.result)) {
        for (const update of res.result) {
          this.pollingOffset = Math.max(this.pollingOffset, update.update_id + 1);
          try {
            await this.processUpdate(update);
          } catch (err) {
            console.error('[TelegramBot] Error handling update:', err);
          }
        }
      } else if (!res.ok) {
        nextDelayMs = 5000;
      }
    } catch {
      nextDelayMs = 5000;
    }

    if (this.pollingActive) {
      this.pollingTimer = setTimeout(() => {
        void this.pollLoop();
      }, nextDelayMs);
    }
  }

  async sendGeminiKeysExhaustedAlert(context: GeminiAllKeysExhaustedContext): Promise<void> {
    if (!this.isConfigured()) return;

    const alertText = [
      '🚨 <b>[ALERT] Gemini AI Voice Keys អស់ Quota ទាំងអស់ហើយ!</b>',
      '',
      `• Keys សរុប: <b>${context.totalKeys}</b>`,
      `• 🟠 Quota Exceeded: <b>${context.quotaExceededCount}</b>`,
      `• 🔴 Error: <b>${context.errorCount}</b>`,
      context.lastErrorCode
        ? `• Error ចុងក្រោយ: <b>HTTP ${context.lastErrorCode}</b> — <i>${escapeHtml(
            (context.lastErrorMessage || '').slice(0, 140)
          )}</i>`
        : '',
      '',
      'សូមបន្ថែម Gemini API Key បន្ថែម ឬចុច Reset Gemini Quota ខាងក្រោម៖',
    ]
      .filter(Boolean)
      .join('\n');

    for (const adminId of this.adminIds) {
      await this.sendMessage(adminId, alertText, {
        inline_keyboard: [
          [{ text: '➕ បន្ថែម Gemini Key ថ្មី', callback_data: 'menu:add_gemini_key' }],
          [
            { text: '🤖 មើល Gemini Keys', callback_data: 'menu:list_gemini_keys' },
            { text: '🔄 Reset Gemini Quota', callback_data: 'menu:reset_gemini_keys' },
          ],
        ],
      });
    }
  }

  start(): void {
    if (!this.unsubAlert) {
      this.unsubAlert = apiKeyManager.onAllKeysExhausted((ctx) =>
        this.sendAllKeysExhaustedAlert(ctx)
      );
    }
    if (!this.unsubGeminiAlert) {
      this.unsubGeminiAlert = geminiKeyManager.onAllKeysExhausted((ctx) =>
        this.sendGeminiKeysExhaustedAlert(ctx)
      );
    }

    if (!this.isConfigured()) {
      console.log(
        '[TelegramBot] Inactive (set TELEGRAM_BOT_TOKEN and ADMIN_TELEGRAM_ID to enable @CamTubeAppBot).'
      );
      return;
    }

    const mode = (process.env.TELEGRAM_MODE || 'polling').trim().toLowerCase();
    if (mode === 'webhook') {
      console.log('[TelegramBot] @CamTubeAppBot ready in webhook mode at POST /api/telegram/webhook.');
      return;
    }

    if (this.pollingActive) return;
    this.pollingActive = true;
    console.log('[TelegramBot] @CamTubeAppBot admin polling started.');
    void this.pollLoop();
  }

  stop(): void {
    this.pollingActive = false;
    if (this.pollingTimer) {
      clearTimeout(this.pollingTimer);
      this.pollingTimer = null;
    }
  }
}

export const telegramBot = new CamTubeTelegramBot();
