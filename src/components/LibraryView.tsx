import React from 'react';
import {
  Clock,
  Globe,
  Headphones,
  History,
  Mic,
  MicOff,
  Moon,
  PlayCircle,
  Settings,
  Smartphone,
  Sparkles,
  Sun,
  ThumbsUp,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { t } from '../lib/i18n.ts';
import type {
  Language,
  VideoInteractionRecord,
  WatchHistoryRecord,
  WatchLaterRecord,
  YouTubeVideo,
} from '../types.ts';
import { AppDownloadSuite } from './DownloadApkButton.tsx';
import { LanguageFlagSwitch } from './FlagIcon.tsx';
import { VideoThumbnail } from './VideoThumbnail.tsx';

interface LibraryViewProps {
  lang: Language;
  darkMode: boolean;
  autoPlay: boolean;
  backgroundPlay: boolean;
  aiAssistantEnabled: boolean;
  voiceInterimTranscript: string;
  voiceResponseEnabled: boolean;
  voiceSpeaking: boolean;
  watchHistory: WatchHistoryRecord[];
  watchLater: WatchLaterRecord[];
  interactions: Record<string, VideoInteractionRecord>;
  knownVideos: YouTubeVideo[];
  onWatchVideo: (video: YouTubeVideo) => void;
  onRemoveHistoryItem: (videoId: string) => void;
  onClearHistory: () => void;
  onRemoveWatchLater: (videoId: string) => void;
  onToggleAutoPlay: () => void;
  onToggleBackgroundPlay: () => void;
  onToggleAiAssistant: () => void;
  onToggleVoiceResponse: () => void;
  onOpenVoiceAssistantModal: () => void;
  onToggleDarkMode: () => void;
  onToggleLanguage: () => void;
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  lang,
  darkMode,
  autoPlay,
  backgroundPlay,
  aiAssistantEnabled,
  voiceInterimTranscript,
  voiceResponseEnabled,
  voiceSpeaking,
  watchHistory,
  watchLater,
  interactions,
  knownVideos,
  onWatchVideo,
  onRemoveHistoryItem,
  onClearHistory,
  onRemoveWatchLater,
  onToggleAutoPlay,
  onToggleBackgroundPlay,
  onToggleAiAssistant,
  onToggleVoiceResponse,
  onOpenVoiceAssistantModal,
  onToggleDarkMode,
  onToggleLanguage,
}) => {
  const copy = t(lang);

  // Build Liked Videos list from persisted interactions, enriched with known metadata
  const likedRecords = Object.values(interactions).filter((item) => item.rating === 'like');
  const likedVideos: YouTubeVideo[] = likedRecords.map((rec) => {
    const matched = knownVideos.find((v) => v.id === rec.videoId);
    if (matched) return matched;
    const matchedHistory = watchHistory.find((h) => h.videoId === rec.videoId);
    const matchedWL = watchLater.find((w) => w.videoId === rec.videoId);
    return {
      id: rec.videoId,
      title: rec.videoTitle || matchedHistory?.title || matchedWL?.title || 'Video',
      titleKm: rec.videoTitle || matchedHistory?.title || matchedWL?.title || 'Video',
      description: '',
      descriptionKm: '',
      channelId: rec.channelId || matchedHistory?.channelId || 'UC_unknown',
      channelTitle: matchedHistory?.channelTitle || matchedWL?.channelTitle || 'CamTube',
      channelAvatarUrl: `https://i.ytimg.com/vi/${rec.videoId}/default.jpg`,
      uploadsPlaylistId: rec.channelId?.startsWith('UC')
        ? `UU${rec.channelId.slice(2)}`
        : rec.channelId || '',
      subscriberCount: '',
      thumbnailUrl:
        matchedHistory?.thumbnailUrl ||
        matchedWL?.thumbnailUrl ||
        `https://i.ytimg.com/vi/${rec.videoId}/hqdefault.jpg`,
      publishedAt: new Date().toISOString(),
      duration: matchedHistory?.duration || matchedWL?.duration || '',
      viewCount: 0,
      likeCount: 1,
      category: 'music',
      madeForKids: false,
      tags: [],
    };
  });

  const toPlayableVideo = (item: {
    videoId: string;
    title: string;
    channelId: string;
    channelTitle: string;
    thumbnailUrl: string;
    duration: string;
    timestamp: string;
  }): YouTubeVideo => {
    const matched = knownVideos.find((v) => v.id === item.videoId);
    if (matched) return matched;
    return {
      id: item.videoId,
      title: item.title,
      titleKm: item.title,
      description: '',
      descriptionKm: '',
      channelId: item.channelId,
      channelTitle: item.channelTitle,
      channelAvatarUrl: item.thumbnailUrl,
      uploadsPlaylistId: item.channelId.startsWith('UC')
        ? `UU${item.channelId.slice(2)}`
        : item.channelId,
      subscriberCount: '',
      thumbnailUrl: item.thumbnailUrl,
      publishedAt: item.timestamp,
      duration: item.duration,
      viewCount: 0,
      likeCount: 0,
      category: 'music',
      madeForKids: false,
      tags: [],
    };
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5 pb-10 space-y-7">
      {/* Watch History Horizontal Carousel */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <History className="w-5 h-5 text-[#0F0F0F] dark:text-[#F1F1F1]" />
            <h2 className="text-base sm:text-lg font-bold text-[#0F0F0F] dark:text-[#F1F1F1]">
              {copy.watchHistoryTitle}
            </h2>
            <span className="text-xs text-[#606060] dark:text-[#AAAAAA] tabular-nums">
              {watchHistory.length}
            </span>
          </div>
          {watchHistory.length > 0 && (
            <button
              type="button"
              onClick={onClearHistory}
              className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-full bg-[#F2F2F2] dark:bg-[#272727] hover:bg-[#E5E5E5] dark:hover:bg-[#3F3F3F] text-xs font-medium text-[#0F0F0F] dark:text-[#F1F1F1] transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{copy.clearHistory}</span>
            </button>
          )}
        </div>

        {watchHistory.length === 0 ? (
          <p className="rounded-xl bg-[#F2F2F2] dark:bg-[#181818] px-4 py-6 text-xs sm:text-sm text-[#606060] dark:text-[#AAAAAA]">
            {copy.emptyHistory}
          </p>
        ) : (
          <div className="flex gap-3.5 overflow-x-auto no-scrollbar pb-2">
            {watchHistory.map((item) => (
              <div key={item.id} className="relative w-44 sm:w-52 shrink-0 group">
                <button
                  type="button"
                  onClick={() =>
                    onWatchVideo(
                      toPlayableVideo({
                        videoId: item.videoId,
                        title: item.title,
                        channelId: item.channelId,
                        channelTitle: item.channelTitle,
                        thumbnailUrl: item.thumbnailUrl,
                        duration: item.duration,
                        timestamp: item.watchedAt,
                      })
                    )
                  }
                  className="w-full text-left cursor-pointer"
                >
                  <VideoThumbnail
                    src={item.thumbnailUrl}
                    alt={item.title}
                    duration={item.duration}
                    className="w-full aspect-video rounded-xl"
                  />
                  <p className="mt-2 text-xs sm:text-sm font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] line-clamp-2 leading-snug">
                    {item.title}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#606060] dark:text-[#AAAAAA] truncate">
                    {item.channelTitle}
                  </p>
                </button>
                <button
                  type="button"
                  aria-label="Remove"
                  onClick={() => onRemoveHistoryItem(item.videoId)}
                  className="absolute top-1.5 right-1.5 w-7 h-7 rounded-full bg-black/75 text-white flex items-center justify-center opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Watch Later Horizontal Carousel */}
      <section className="space-y-3">
        <div className="flex items-center gap-2.5">
          <Clock className="w-5 h-5 text-[#0F0F0F] dark:text-[#F1F1F1]" />
          <h2 className="text-base sm:text-lg font-bold text-[#0F0F0F] dark:text-[#F1F1F1]">
            {copy.watchLaterTitle}
          </h2>
          <span className="text-xs text-[#606060] dark:text-[#AAAAAA] tabular-nums">
            {watchLater.length}
          </span>
        </div>

        {watchLater.length === 0 ? (
          <p className="rounded-xl bg-[#F2F2F2] dark:bg-[#181818] px-4 py-6 text-xs sm:text-sm text-[#606060] dark:text-[#AAAAAA]">
            {copy.emptyWatchLater}
          </p>
        ) : (
          <div className="flex gap-3.5 overflow-x-auto no-scrollbar pb-2">
            {watchLater.map((item) => (
              <div key={item.id} className="relative w-44 sm:w-52 shrink-0 group">
                <button
                  type="button"
                  onClick={() =>
                    onWatchVideo(
                      toPlayableVideo({
                        videoId: item.videoId,
                        title: item.title,
                        channelId: item.channelId,
                        channelTitle: item.channelTitle,
                        thumbnailUrl: item.thumbnailUrl,
                        duration: item.duration,
                        timestamp: item.addedAt,
                      })
                    )
                  }
                  className="w-full text-left cursor-pointer"
                >
                  <VideoThumbnail
                    src={item.thumbnailUrl}
                    alt={item.title}
                    duration={item.duration}
                    className="w-full aspect-video rounded-xl"
                  />
                  <p className="mt-2 text-xs sm:text-sm font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] line-clamp-2 leading-snug">
                    {item.title}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#606060] dark:text-[#AAAAAA] truncate">
                    {item.channelTitle}
                  </p>
                </button>
                <button
                  type="button"
                  aria-label={copy.removeWatchLater}
                  onClick={() => onRemoveWatchLater(item.videoId)}
                  className="absolute top-1.5 right-1.5 w-7 h-7 rounded-full bg-black/75 text-white flex items-center justify-center opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Liked Videos Horizontal Carousel */}
      <section className="space-y-3">
        <div className="flex items-center gap-2.5">
          <ThumbsUp className="w-5 h-5 text-[#0F0F0F] dark:text-[#F1F1F1]" />
          <h2 className="text-base sm:text-lg font-bold text-[#0F0F0F] dark:text-[#F1F1F1]">
            {copy.likedVideosTitle}
          </h2>
          <span className="text-xs text-[#606060] dark:text-[#AAAAAA] tabular-nums">
            {likedVideos.length}
          </span>
        </div>

        {likedVideos.length === 0 ? (
          <p className="rounded-xl bg-[#F2F2F2] dark:bg-[#181818] px-4 py-6 text-xs sm:text-sm text-[#606060] dark:text-[#AAAAAA]">
            {copy.emptyLikedVideos}
          </p>
        ) : (
          <div className="flex gap-3.5 overflow-x-auto no-scrollbar pb-2">
            {likedVideos.map((video) => (
              <button
                key={video.id}
                type="button"
                onClick={() => onWatchVideo(video)}
                className="w-44 sm:w-52 shrink-0 text-left group cursor-pointer"
              >
                <VideoThumbnail
                  src={video.thumbnailUrl}
                  alt={lang === 'km' && video.titleKm ? video.titleKm : video.title}
                  duration={video.duration}
                  className="w-full aspect-video rounded-xl"
                />
                <p className="mt-2 text-xs sm:text-sm font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] line-clamp-2 leading-snug">
                  {lang === 'km' && video.titleKm ? video.titleKm : video.title}
                </p>
                <p className="mt-0.5 text-[11px] text-[#606060] dark:text-[#AAAAAA] truncate">
                  {video.channelTitle}
                </p>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* App Settings & Install PWA / Download Android APK */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2">
        {/* App Settings */}
        <section className="rounded-2xl bg-[#F2F2F2] dark:bg-[#181818] border border-[#E5E5E5] dark:border-[#272727] p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <Settings className="w-5 h-5 text-[#0F0F0F] dark:text-[#F1F1F1]" />
            <h2 className="text-base font-bold text-[#0F0F0F] dark:text-[#F1F1F1]">
              {copy.settingsTitle}
            </h2>
          </div>

          <div className="divide-y divide-[#E5E5E5] dark:divide-[#272727]">
            {/* Auto-Play Toggle */}
            <button
              type="button"
              role="switch"
              aria-checked={autoPlay}
              onClick={onToggleAutoPlay}
              className="w-full min-h-[48px] py-2.5 flex items-center justify-between gap-3 text-left cursor-pointer"
            >
              <span className="inline-flex items-center gap-3 text-sm font-medium text-[#0F0F0F] dark:text-[#F1F1F1]">
                <PlayCircle className="w-4 h-4 text-[#606060] dark:text-[#AAAAAA]" />
                <span>{copy.autoPlay}</span>
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="text-xs text-[#606060] dark:text-[#AAAAAA]">
                  {autoPlay ? copy.autoPlayOn : copy.autoPlayOff}
                </span>
                <span
                  aria-hidden="true"
                  className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                    autoPlay ? 'bg-[#FF0000]' : 'bg-[#CCCCCC] dark:bg-[#3F3F3F]'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${
                      autoPlay ? 'translate-x-4.5' : 'translate-x-1'
                    }`}
                  />
                </span>
              </span>
            </button>

            {/* Background Play Toggle */}
            <button
              type="button"
              role="switch"
              aria-checked={backgroundPlay}
              onClick={onToggleBackgroundPlay}
              className="w-full min-h-[48px] py-2.5 flex items-center justify-between gap-3 text-left cursor-pointer"
            >
              <span className="inline-flex items-center gap-3 text-sm font-medium text-[#0F0F0F] dark:text-[#F1F1F1]">
                <Headphones className="w-4 h-4 text-[#606060] dark:text-[#AAAAAA]" />
                <span>{copy.backgroundPlay}</span>
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="text-xs text-[#606060] dark:text-[#AAAAAA]">
                  {backgroundPlay ? copy.autoPlayOn : copy.autoPlayOff}
                </span>
                <span
                  aria-hidden="true"
                  className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                    backgroundPlay ? 'bg-[#FF0000]' : 'bg-[#CCCCCC] dark:bg-[#3F3F3F]'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${
                      backgroundPlay ? 'translate-x-4.5' : 'translate-x-1'
                    }`}
                  />
                </span>
              </span>
            </button>

            {/* Dark Mode Toggle */}
            <button
              type="button"
              role="switch"
              aria-checked={darkMode}
              onClick={onToggleDarkMode}
              className="w-full min-h-[48px] py-2.5 flex items-center justify-between gap-3 text-left cursor-pointer"
            >
              <span className="inline-flex items-center gap-3 text-sm font-medium text-[#0F0F0F] dark:text-[#F1F1F1]">
                {darkMode ? (
                  <Moon className="w-4 h-4 text-[#AAAAAA]" />
                ) : (
                  <Sun className="w-4 h-4 text-[#606060]" />
                )}
                <span>{copy.darkModeLabel}</span>
              </span>
              <span
                aria-hidden="true"
                className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                  darkMode ? 'bg-[#FF0000]' : 'bg-[#CCCCCC] dark:bg-[#3F3F3F]'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${
                    darkMode ? 'translate-x-4.5' : 'translate-x-1'
                  }`}
                />
              </span>
            </button>

            {/* AI Voice Assistant (Continuous Listening & Search) + AI Voice Response (Speaker) — both default OFF */}
            <div className="w-full py-2.5 space-y-2">
              <div className="min-h-[40px] flex flex-wrap items-center justify-between gap-2.5">
                <span className="inline-flex items-center gap-3 text-sm font-medium text-[#0F0F0F] dark:text-[#F1F1F1]">
                  <Mic className="w-4 h-4 text-[#606060] dark:text-[#AAAAAA]" />
                  <span>{lang === 'km' ? 'ជំនួយការសំឡេង AI' : 'AI Voice Assistant'}</span>
                </span>

                <div className="inline-flex items-center gap-2 shrink-0">
                  {/* Main toggle: AI Voice Assistant (Continuous listening & search) */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={aiAssistantEnabled}
                    aria-label={
                      aiAssistantEnabled
                        ? lang === 'km'
                          ? 'បិទជំនួយការសំឡេង AI'
                          : 'Disable AI Voice Assistant'
                        : lang === 'km'
                          ? 'បើកជំនួយការសំឡេង AI'
                          : 'Enable AI Voice Assistant'
                    }
                    title={
                      lang === 'km'
                        ? 'ស្តាប់ និងស្វែងរកដោយស្វ័យប្រវត្តិ (ខ្មែរ/អង់គ្លេស)'
                        : 'Continuous AI listening & search (Khmer/English)'
                    }
                    onClick={onToggleAiAssistant}
                    className={`relative inline-flex items-center gap-2 h-8 pl-2.5 pr-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                      aiAssistantEnabled
                        ? 'bg-[#FF0000]/12 text-[#FF0000] border border-[#FF0000]/30'
                        : 'bg-white dark:bg-[#272727] text-[#0F0F0F] dark:text-[#F1F1F1] border border-[#E5E5E5] dark:border-[#3A3A3A]'
                    }`}
                  >
                    {aiAssistantEnabled ? (
                      <Mic className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <MicOff className="w-3.5 h-3.5 shrink-0 text-[#606060] dark:text-[#AAAAAA]" />
                    )}
                    <span
                      aria-hidden="true"
                      className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                        aiAssistantEnabled ? 'bg-[#FF0000]' : 'bg-[#CCCCCC] dark:bg-[#3F3F3F]'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${
                          aiAssistantEnabled ? 'translate-x-4.5' : 'translate-x-1'
                        }`}
                      />
                    </span>
                  </button>

                  {/* Companion toggle: AI Voice Response (Speaker icon for spoken replies) */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={voiceResponseEnabled}
                    aria-label={
                      voiceResponseEnabled
                        ? lang === 'km'
                          ? 'បិទសំឡេងឆ្លើយតប AI'
                          : 'Disable AI Voice Response'
                        : lang === 'km'
                          ? 'បើកសំឡេងឆ្លើយតប AI'
                          : 'Enable AI Voice Response'
                    }
                    title={
                      lang === 'km'
                        ? 'សំឡេងឆ្លើយតប AI (ខ្មែរ/អង់គ្លេស)'
                        : 'AI Voice Response (Spoken replies)'
                    }
                    onClick={onToggleVoiceResponse}
                    className={`relative inline-flex items-center justify-center w-9 h-8 rounded-full transition-colors cursor-pointer ${
                      voiceResponseEnabled
                        ? 'bg-[#FF0000] text-white shadow-xs'
                        : 'bg-white dark:bg-[#272727] text-[#606060] dark:text-[#AAAAAA] border border-[#E5E5E5] dark:border-[#3A3A3A] hover:bg-[#EAEAEA] dark:hover:bg-[#333333]'
                    }`}
                  >
                    {voiceSpeaking && (
                      <span className="absolute inset-0 rounded-full bg-[#FF0000]/40 animate-ping" />
                    )}
                    {voiceResponseEnabled ? (
                      <Volume2 className="w-4 h-4 relative z-10" />
                    ) : (
                      <VolumeX className="w-4 h-4 relative z-10" />
                    )}
                  </button>
                </div>
              </div>

              {aiAssistantEnabled && (
                <div
                  role="status"
                  className="rounded-xl bg-white dark:bg-[#242424] border border-[#FF0000]/30 px-3 py-2 flex items-center gap-2.5 text-xs"
                >
                  <span className="relative flex h-2.5 w-2.5 shrink-0">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#FF0000] opacity-75" />
                    <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[#FF0000]" />
                  </span>
                  <span className="text-[#0F0F0F] dark:text-[#F1F1F1] truncate">
                    {voiceInterimTranscript ||
                      (lang === 'km'
                        ? 'AI កំពុងស្តាប់ជាបន្តបន្ទាប់... សូមនិយាយឈ្មោះវីដេអូ'
                        : 'AI listening continuously... speak any video title')}
                  </span>
                </div>
              )}

              <button
                type="button"
                onClick={onOpenVoiceAssistantModal}
                className="w-full min-h-[40px] px-3.5 py-2 rounded-xl bg-white dark:bg-[#242424] hover:bg-[#EAEAEA] dark:hover:bg-[#303030] border border-[#E5E5E5] dark:border-[#343434] flex items-center justify-between gap-2 text-xs font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <Sparkles className="w-4 h-4 text-[#FF0000] shrink-0" />
                  <span className="truncate">{copy.aiVoiceTitle}</span>
                </span>
                <span className="text-[#FF0000] shrink-0">{copy.aiVoiceOpenBtn}</span>
              </button>
            </div>

            {/* Language Toggle (Single Full-Size National Flag Badge) */}
            <div className="w-full min-h-[48px] py-2.5 flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-3 text-sm font-medium text-[#0F0F0F] dark:text-[#F1F1F1]">
                <Globe className="w-4 h-4 text-[#606060] dark:text-[#AAAAAA]" />
                <span>{copy.languageLabel}</span>
              </span>
              <LanguageFlagSwitch
                lang={lang}
                onSelect={(nextLang) => {
                  if (nextLang !== lang) onToggleLanguage();
                }}
              />
            </div>
          </div>
        </section>

        {/* Unified Multi-Platform App Downloads (Android APK, PWA, Windows, Mac) */}
        <section className="rounded-2xl bg-[#F2F2F2] dark:bg-[#181818] border border-[#E5E5E5] dark:border-[#272727] p-5 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5">
              <Smartphone className="w-5 h-5 text-[#FF0000]" />
              <h2 className="text-base font-bold text-[#0F0F0F] dark:text-[#F1F1F1]">
                {lang === 'km' ? 'ទាញយកកម្មវិធី CamTube' : 'Download CamTube'}
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-[#606060] dark:text-[#AAAAAA] leading-relaxed">
              {lang === 'km'
                ? 'ទាញយក និងដំឡើង CamTube លើគ្រប់ឧបករណ៍របស់អ្នក — Android APK, កម្មវិធីវេប (PWA), Windows និង Mac។'
                : 'Download and install CamTube on all your devices — Android APK, PWA, Windows, and Mac.'}
            </p>
          </div>

          <AppDownloadSuite lang={lang} />
        </section>
      </div>
    </div>
  );
};
