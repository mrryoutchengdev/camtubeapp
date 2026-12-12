import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  FolderPlus,
  HardDrive,
  Headphones,
  History,
  Image as ImageIcon,
  ListVideo,
  Loader2,
  Play,
  ThumbsUp,
  Trash2,
  Upload,
  Video,
  X,
} from 'lucide-react';
import {
  createLocalPlaylist,
  deleteLocalPlaylist,
  fetchLocalPlaylistItems,
  removeLocalPlaylistItem,
  updateLocalPlaylist,
  updateLocalPlaylistItemNotes,
  uploadCoverImage,
} from '../lib/api.ts';
import { CATEGORY_LABELS, HOME_CATEGORY_CHIPS, t } from '../lib/i18n.ts';
import {
  cancelVideoDownload,
  clearAllDownloadedVideos,
  deleteDownloadedVideo,
  formatBytes,
  useActiveOfflineDownloads,
  useOfflineDownloads,
} from '../lib/offlineDownloads.ts';
import type {
  Language,
  PlaylistItemRecord,
  PlaylistRecord,
  VideoCategory,
  VideoInteractionRecord,
  WatchHistoryRecord,
  WatchLaterRecord,
  YouTubeVideo,
} from '../types.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { VideoThumbnail } from './VideoThumbnail.tsx';

interface PlaylistsViewProps {
  lang: Language;
  userKey: string;
  playlists: PlaylistRecord[];
  watchHistory: WatchHistoryRecord[];
  watchLater: WatchLaterRecord[];
  interactions: Record<string, VideoInteractionRecord>;
  knownVideos: YouTubeVideo[];
  onRefreshLocalState: () => Promise<void>;
  onWatchVideo: (video: YouTubeVideo) => void;
  onRemoveHistoryItem: (videoId: string) => void;
  onClearHistory: () => void;
  onRemoveWatchLater: (videoId: string) => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
  initialSection?: 'playlists' | 'offline';
  sectionSwitchTick?: number;
}

export const PlaylistsView: React.FC<PlaylistsViewProps> = ({
  lang,
  userKey,
  playlists,
  watchHistory,
  watchLater,
  interactions,
  knownVideos,
  onRefreshLocalState,
  onWatchVideo,
  onRemoveHistoryItem,
  onClearHistory,
  onRemoveWatchLater,
  onNotify,
  initialSection = 'playlists',
  sectionSwitchTick = 0,
}) => {
  const copy = t(lang);
  const offlineDownloads = useOfflineDownloads();
  const activeOfflineDownloads = useActiveOfflineDownloads();
  const [activeSection, setActiveSection] = useState<'playlists' | 'offline'>(initialSection);
  const [confirmClearOffline, setConfirmClearOffline] = useState(false);
  const [clearingOffline, setClearingOffline] = useState(false);

  useEffect(() => {
    setActiveSection(initialSection);
  }, [initialSection, sectionSwitchTick]);

  const totalOfflineBytes = offlineDownloads.reduce((sum, rec) => sum + (rec.sizeBytes || 0), 0);

  const handleDeleteOfflineItem = async (videoId: string) => {
    await deleteDownloadedVideo(videoId);
    onNotify(copy.offlineDeletedToast, 'success');
  };

  const handleConfirmClearAllOffline = async () => {
    setClearingOffline(true);
    try {
      await clearAllDownloadedVideos();
      setConfirmClearOffline(false);
      onNotify(copy.offlineDeletedToast, 'success');
    } finally {
      setClearingOffline(false);
    }
  };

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
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [items, setItems] = useState<PlaylistItemRecord[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingPlaylist, setEditingPlaylist] = useState<PlaylistRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PlaylistRecord | null>(null);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<VideoCategory>('khmer_songs');
  const [coverImageUrl, setCoverImageUrl] = useState('');
  const [isPublic, setIsPublic] = useState(false);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const selectedPlaylist = playlists.find((p) => p.id === selectedId) || playlists[0] || null;

  useEffect(() => {
    if (!selectedPlaylist) {
      setItems([]);
      return;
    }
    let active = true;
    fetchLocalPlaylistItems(userKey, selectedPlaylist.id)
      .then((list) => {
        if (active) setItems(list);
      })
      .catch((err) => {
        console.error('Failed loading local playlist items:', err);
      });
    return () => {
      active = false;
    };
  }, [userKey, selectedPlaylist?.id, selectedPlaylist?.videoCount]);

  const openCreateModal = () => {
    setEditingPlaylist(null);
    setTitle('');
    setDescription('');
    setCategory('khmer_songs');
    setCoverImageUrl('');
    setIsPublic(false);
    setFormError('');
    setModalOpen(true);
  };

  const openEditModal = (pl: PlaylistRecord) => {
    setEditingPlaylist(pl);
    setTitle(pl.title);
    setDescription(pl.description);
    setCategory(pl.category);
    setCoverImageUrl(pl.coverImageUrl);
    setIsPublic(pl.isPublic);
    setFormError('');
    setModalOpen(true);
  };

  const handleCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFormError('');
    setUploadingCover(true);
    try {
      const uploaded = await uploadCoverImage(file);
      setCoverImageUrl(uploaded.url);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploadingCover(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (cleanTitle.length < 1 || cleanTitle.length > 120) {
      setFormError(copy.validationTitleReq);
      return;
    }

    setSaving(true);
    setFormError('');
    try {
      if (editingPlaylist) {
        await updateLocalPlaylist(userKey, editingPlaylist.id, {
          title: cleanTitle,
          description,
          category,
          coverImageUrl,
          isPublic,
        });
      } else {
        const created = await createLocalPlaylist(userKey, {
          title: cleanTitle,
          description,
          category,
          coverImageUrl,
          isPublic,
        });
        setSelectedId(created.id);
      }
      await onRefreshLocalState();
      setModalOpen(false);
      onNotify(copy.toastSaved, 'success');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save playlist.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await deleteLocalPlaylist(userKey, deleteTarget.id);
      await onRefreshLocalState();
      if (selectedId === deleteTarget.id) setSelectedId(null);
      setDeleteTarget(null);
      onNotify(copy.toastDeleted, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delete failed', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveNotes = async (item: PlaylistItemRecord) => {
    if (!selectedPlaylist) return;
    try {
      await updateLocalPlaylistItemNotes(userKey, selectedPlaylist.id, item.id, noteDraft);
      setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, notes: noteDraft } : it)));
      setEditingNoteId(null);
      onNotify(copy.toastSaved, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Update failed', 'error');
    }
  };

  const handleRemoveItem = async (item: PlaylistItemRecord) => {
    if (!selectedPlaylist) return;
    try {
      await removeLocalPlaylistItem(userKey, selectedPlaylist.id, item.id);
      setItems((prev) => prev.filter((it) => it.id !== item.id));
      await onRefreshLocalState();
      onNotify(copy.toastDeleted, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Remove failed', 'error');
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 pb-10 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#0F0F0F] dark:text-[#F1F1F1]">
            {activeSection === 'offline' ? copy.offlineDownloadsTitle : copy.navPlaylists}
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-[#606060] dark:text-[#AAAAAA]">
            {activeSection === 'offline'
              ? copy.offlineDownloadsSubtitle
              : lang === 'km'
                ? 'គ្រប់គ្រងបញ្ជីចាក់ផ្ទាល់ខ្លួន បង្ហោះរូបគម្រប និងកត់ចំណាំវីដេអូ'
                : 'Organize saved videos into playlists with custom covers and notes'}
          </p>
        </div>
        {activeSection === 'playlists' ? (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-full bg-[#FF0000] text-white text-sm font-semibold hover:bg-[#CC0000] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FolderPlus className="w-4 h-4" />
            <span>{copy.createPlaylist}</span>
          </button>
        ) : offlineDownloads.length > 0 ? (
          <button
            type="button"
            onClick={() => setConfirmClearOffline(true)}
            className="inline-flex items-center justify-center gap-2 min-h-[40px] px-4 rounded-full bg-[#F2F2F2] dark:bg-[#272727] hover:bg-red-50 dark:hover:bg-red-950/50 text-[#0F0F0F] dark:text-[#F1F1F1] hover:text-[#FF0000] text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
            <span>{copy.clearAllOffline}</span>
          </button>
        ) : null}
      </div>

      {/* Section Switcher: Playlists vs Offline Saved Videos */}
      <div className="flex items-center gap-2 border-b border-[#E5E5E5] dark:border-[#272727] pb-3 overflow-x-auto no-scrollbar">
        <button
          type="button"
          onClick={() => setActiveSection('playlists')}
          className={`inline-flex items-center gap-2 min-h-[40px] px-4 rounded-full text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeSection === 'playlists'
              ? 'bg-[#0F0F0F] dark:bg-[#F1F1F1] text-white dark:text-[#0F0F0F]'
              : 'bg-[#F2F2F2] dark:bg-[#272727] text-[#0F0F0F] dark:text-[#F1F1F1] hover:bg-[#E5E5E5] dark:hover:bg-[#3F3F3F]'
          }`}
        >
          <ListVideo className="w-4 h-4" />
          <span>{copy.navPlaylists}</span>
          <span className="text-[11px] opacity-75 tabular-nums">{playlists.length}</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSection('offline')}
          className={`inline-flex items-center gap-2 min-h-[40px] px-4 rounded-full text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeSection === 'offline'
              ? 'bg-[#0F0F0F] dark:bg-[#F1F1F1] text-white dark:text-[#0F0F0F]'
              : 'bg-[#F2F2F2] dark:bg-[#272727] text-[#0F0F0F] dark:text-[#F1F1F1] hover:bg-[#E5E5E5] dark:hover:bg-[#3F3F3F]'
          }`}
        >
          <Download className="w-4 h-4" />
          <span>{copy.offlineDownloadsTab}</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[11px] font-bold tabular-nums ${
              activeSection === 'offline'
                ? 'bg-emerald-500 text-white'
                : 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-400'
            }`}
          >
            {offlineDownloads.length}
          </span>
          {activeOfflineDownloads.length > 0 && (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF0000]" />
          )}
        </button>
      </div>

      {activeSection === 'offline' ? (
        <div className="space-y-5">
          {/* Storage Usage Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E5E5E5] dark:border-[#272727] bg-[#F8F8F8] dark:bg-[#181818] px-4 py-3.5">
            <div className="flex items-center gap-3">
              <span className="w-10 h-10 rounded-xl bg-emerald-600/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <HardDrive className="w-5 h-5" />
              </span>
              <div>
                <p className="text-xs text-[#606060] dark:text-[#AAAAAA]">
                  {copy.offlineStorageUsed}
                </p>
                <p className="text-sm sm:text-base font-bold text-[#0F0F0F] dark:text-[#F1F1F1] tabular-nums">
                  {formatBytes(totalOfflineBytes)}{' '}
                  <span className="text-xs font-medium text-[#606060] dark:text-[#AAAAAA]">
                    • {offlineDownloads.length} {copy.videosCount}
                  </span>
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400 font-medium">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                {lang === 'km'
                  ? 'អាចចាក់មើល និងស្តាប់ផ្ទៃខាងក្រោយបានដោយគ្មានអ៊ីនធឺណិត'
                  : 'Ready for offline playback & background audio'}
              </span>
            </div>
          </div>

          {/* Active Downloads in Progress */}
          {activeOfflineDownloads.length > 0 && (
            <div className="space-y-2.5">
              {activeOfflineDownloads.map(({ video, progress }) => {
                const displayTitle = lang === 'km' && video.titleKm ? video.titleKm : video.title;
                return (
                  <div
                    key={video.id}
                    className="flex items-center gap-3 rounded-xl border border-[#E5E5E5] dark:border-[#272727] bg-white dark:bg-[#181818] p-3"
                  >
                    <div className="w-24 aspect-video rounded-lg overflow-hidden bg-[#212121] shrink-0">
                      <VideoThumbnail
                        src={video.thumbnailUrl}
                        alt={displayTitle}
                        videoId={video.id}
                        duration={video.duration}
                        className="w-full h-full"
                      />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <p className="text-xs sm:text-sm font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] truncate">
                        {displayTitle}
                      </p>
                      <div className="flex items-center gap-2 text-[11px] text-[#606060] dark:text-[#AAAAAA]">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF0000]" />
                        <span>
                          {copy.downloadingOffline} {progress}%
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-[#E5E5E5] dark:bg-[#2E2E2E] overflow-hidden">
                        <div
                          className="h-full bg-[#FF0000] transition-all duration-150"
                          style={{ width: `${Math.max(5, progress)}%` }}
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => cancelVideoDownload(video.id)}
                      aria-label={copy.cancelDownload}
                      className="min-h-[36px] px-3 rounded-full bg-[#F2F2F2] dark:bg-[#272727] hover:bg-[#E5E5E5] dark:hover:bg-[#3F3F3F] text-xs font-medium text-[#0F0F0F] dark:text-[#F1F1F1] shrink-0 cursor-pointer"
                    >
                      {copy.cancel}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Saved Offline Videos & Audio List */}
          {offlineDownloads.length === 0 && activeOfflineDownloads.length === 0 ? (
            <div className="rounded-2xl border border-[#E5E5E5] dark:border-[#272727] bg-[#F2F2F2] dark:bg-[#181818] px-5 py-10 text-center space-y-2.5">
              <Download className="w-9 h-9 text-[#606060] dark:text-[#AAAAAA] mx-auto" />
              <p className="text-sm sm:text-base font-bold text-[#0F0F0F] dark:text-[#F1F1F1]">
                {copy.offlineEmptyTitle}
              </p>
              <p className="text-xs sm:text-sm text-[#606060] dark:text-[#AAAAAA] max-w-md mx-auto">
                {copy.offlineEmptyHint}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {offlineDownloads.map((rec) => {
                const displayTitle =
                  lang === 'km' && rec.video.titleKm ? rec.video.titleKm : rec.video.title;
                const thumbSrc = rec.thumbnailDataUrl || rec.video.thumbnailUrl;
                return (
                  <div
                    key={rec.videoId}
                    className="group flex gap-3.5 p-3 rounded-2xl border border-[#E5E5E5] dark:border-[#272727] bg-white dark:bg-[#181818] hover:border-[#D0D0D0] dark:hover:border-[#3F3F3F] transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => onWatchVideo(rec.video)}
                      className="relative w-36 sm:w-44 aspect-video rounded-xl overflow-hidden bg-[#212121] shrink-0 cursor-pointer"
                    >
                      <VideoThumbnail
                        src={thumbSrc}
                        alt={displayTitle}
                        videoId={rec.videoId}
                        duration={rec.video.duration}
                        className="w-full h-full"
                      />
                      <span className="absolute inset-0 bg-black/20 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                        <span className="w-9 h-9 rounded-full bg-black/75 text-white flex items-center justify-center">
                          <Play className="w-4 h-4 fill-current ml-0.5" />
                        </span>
                      </span>
                      <span className="absolute top-1.5 left-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-600/90 text-white text-[10px] font-semibold">
                        {rec.mediaKind === 'audio' ? (
                          <Headphones className="w-2.5 h-2.5" />
                        ) : rec.mediaKind === 'bookmark' ? (
                          <CheckCircle2 className="w-2.5 h-2.5" />
                        ) : (
                          <Video className="w-2.5 h-2.5" />
                        )}
                        <span>
                          {rec.mediaKind === 'audio'
                            ? copy.offlineAudioOnlyLabel
                            : rec.mediaKind === 'bookmark'
                              ? copy.savedOfflineBadge
                              : copy.offlineVideoLabel}
                        </span>
                      </span>
                    </button>

                    <div className="min-w-0 flex-1 flex flex-col justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onWatchVideo(rec.video)}
                        className="text-left block w-full cursor-pointer"
                      >
                        <h3 className="text-xs sm:text-sm font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] line-clamp-2 leading-snug group-hover:text-[#FF0000] transition-colors">
                          {displayTitle}
                        </h3>
                        <p className="mt-1 text-xs text-[#606060] dark:text-[#AAAAAA] truncate">
                          {rec.video.channelTitle}
                        </p>
                      </button>

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-[#606060] dark:text-[#AAAAAA] tabular-nums">
                          {formatBytes(rec.sizeBytes)}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleDeleteOfflineItem(rec.videoId)}
                          aria-label={copy.deleteOfflineItem}
                          title={copy.deleteOfflineItem}
                          className="inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-full bg-[#F2F2F2] dark:bg-[#272727] hover:bg-red-50 dark:hover:bg-red-950/60 text-[11px] font-semibold text-[#606060] dark:text-[#CCCCCC] hover:text-[#FF0000] transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{lang === 'km' ? 'លុប' : 'Delete'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <>

      {playlists.length === 0 ? (
        <div className="rounded-2xl border border-[#E5E5E5] dark:border-[#272727] bg-[#F2F2F2] dark:bg-[#181818] px-5 py-7 text-center space-y-3">
          <ListVideo className="w-8 h-8 text-[#606060] dark:text-[#AAAAAA] mx-auto" />
          <p className="text-xs sm:text-sm text-[#606060] dark:text-[#AAAAAA] max-w-md mx-auto">
            {copy.emptyPlaylists}
          </p>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-2 min-h-[40px] px-4 rounded-full bg-[#0F0F0F] dark:bg-[#F1F1F1] text-white dark:text-[#0F0F0F] text-xs sm:text-sm font-semibold cursor-pointer"
          >
            <FolderPlus className="w-4 h-4" />
            <span>{copy.createPlaylist}</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Playlists List */}
          <div className="lg:col-span-5 space-y-3">
            {playlists.map((pl) => {
              const active = selectedPlaylist?.id === pl.id;
              return (
                <div
                  key={pl.id}
                  onClick={() => setSelectedId(pl.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') setSelectedId(pl.id);
                  }}
                  className={`flex gap-3.5 p-3 rounded-xl border transition-colors cursor-pointer ${
                    active
                      ? 'border-[#FF0000] bg-[#F2F2F2] dark:bg-[#272727]'
                      : 'border-[#E5E5E5] dark:border-[#272727] bg-white dark:bg-[#181818] hover:bg-[#F2F2F2] dark:hover:bg-[#212121]'
                  }`}
                >
                  <div className="w-24 aspect-video rounded-lg overflow-hidden bg-[#E5E5E5] dark:bg-[#272727] shrink-0 flex items-center justify-center">
                    {pl.coverImageUrl ? (
                      <img
                        src={pl.coverImageUrl}
                        alt={pl.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <ImageIcon className="w-5 h-5 text-[#606060] dark:text-[#AAAAAA]" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] truncate">
                      {pl.title}
                    </h3>
                    <p className="mt-0.5 text-xs text-[#606060] dark:text-[#AAAAAA] line-clamp-1">
                      {pl.description || CATEGORY_LABELS[pl.category][lang]}
                    </p>
                    <p className="mt-1.5 text-xs text-[#606060] dark:text-[#AAAAAA] tabular-nums">
                      {pl.videoCount} {copy.videosCount} • {CATEGORY_LABELS[pl.category][lang]} •{' '}
                      {pl.isPublic
                        ? lang === 'km'
                          ? 'សាធារណៈ'
                          : 'Public'
                        : lang === 'km'
                          ? 'ឯកជន'
                          : 'Private'}
                    </p>
                  </div>
                  <div
                    className="flex flex-col gap-1 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        openEditModal(pl);
                      }}
                      aria-label={copy.editPlaylist}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full text-[#606060] dark:text-[#AAAAAA] hover:bg-black/10 dark:hover:bg-white/10 hover:text-[#0F0F0F] dark:hover:text-white cursor-pointer"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setDeleteTarget(pl);
                      }}
                      aria-label={copy.deletePlaylist}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full text-[#606060] dark:text-[#AAAAAA] hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-[#FF0000] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Selected Playlist Items */}
          <div className="lg:col-span-7 rounded-2xl border border-[#E5E5E5] dark:border-[#272727] bg-white dark:bg-[#181818] p-5 space-y-4">
            {selectedPlaylist && (
              <>
                <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#E5E5E5] dark:border-[#272727]">
                  <div>
                    <h2 className="text-lg font-bold text-[#0F0F0F] dark:text-[#F1F1F1]">
                      {selectedPlaylist.title}
                    </h2>
                    {selectedPlaylist.description && (
                      <p className="mt-1 text-sm text-[#606060] dark:text-[#AAAAAA]">
                        {selectedPlaylist.description}
                      </p>
                    )}
                  </div>
                  <span className="text-xs font-mono-tabular text-[#606060] dark:text-[#AAAAAA] shrink-0">
                    {items.length} {copy.videosCount}
                  </span>
                </div>

                {items.length === 0 ? (
                  <p className="py-8 text-center text-sm text-[#606060] dark:text-[#AAAAAA]">
                    {lang === 'km'
                      ? 'មិនទាន់មានវីដេអូក្នុងបញ្ជីចាក់នេះទេ។ ចុចប៊ូតុង ⋮ លើវីដេអូណាមួយ ដើម្បីរក្សាទុក។'
                      : 'No videos in this playlist yet. Tap ⋮ on any video card to save it here.'}
                  </p>
                ) : (
                  <div className="divide-y divide-[#E5E5E5] dark:divide-[#272727]">
                    {items.map((item) => {
                      const playablePlaylistVideo: YouTubeVideo = {
                        id: item.videoId,
                        title: item.title,
                        titleKm: item.title,
                        description: item.notes,
                        descriptionKm: item.notes,
                        channelId: item.channelId,
                        channelTitle: item.channelTitle,
                        channelAvatarUrl: item.thumbnailUrl,
                        uploadsPlaylistId: item.channelId.startsWith('UC')
                          ? `UU${item.channelId.slice(2)}`
                          : item.channelId,
                        subscriberCount: '',
                        thumbnailUrl: item.thumbnailUrl,
                        publishedAt: new Date().toISOString(),
                        duration: item.duration,
                        viewCount: 0,
                        likeCount: 0,
                        category: selectedPlaylist.category === 'all' ? 'music' : selectedPlaylist.category,
                        madeForKids: false,
                        tags: [],
                      };
                      return (
                      <div key={`${item.id}-${item.videoId}`} className="py-4 first:pt-0 last:pb-0 flex flex-col sm:flex-row gap-4">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            onWatchVideo(playablePlaylistVideo);
                          }}
                          className="group w-full sm:w-40 aspect-video rounded-xl overflow-hidden shrink-0 cursor-pointer"
                        >
                          <VideoThumbnail
                            src={item.thumbnailUrl}
                            alt={item.title}
                            videoId={item.videoId}
                            duration={item.duration}
                            className="w-full h-full"
                          />
                        </button>

                        <div className="min-w-0 flex-1 space-y-2">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              onWatchVideo(playablePlaylistVideo);
                            }}
                            className="text-left block w-full cursor-pointer"
                          >
                            <h3 className="text-sm font-semibold text-[#0F0F0F] dark:text-[#F1F1F1] line-clamp-2 hover:text-[#FF0000] transition-colors">
                              {item.title}
                            </h3>
                          </button>
                          <p className="text-xs text-[#606060] dark:text-[#AAAAAA]">
                            {item.channelTitle}
                          </p>

                          {editingNoteId === item.id ? (
                            <div className="flex flex-col sm:flex-row gap-2 pt-1" onClick={(e) => e.stopPropagation()}>
                              <input
                                type="text"
                                maxLength={500}
                                value={noteDraft}
                                onChange={(e) => setNoteDraft(e.target.value)}
                                placeholder={copy.addNotesPlaceholder}
                                className="flex-1 min-h-[38px] px-3 rounded-lg border border-[#D9D9D9] dark:border-[#3F3F3F] bg-white dark:bg-[#0F0F0F] text-xs text-[#0F0F0F] dark:text-[#F1F1F1]"
                              />
                              <div className="flex gap-2">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    void handleSaveNotes(item);
                                  }}
                                  className="min-h-[38px] px-3.5 rounded-full bg-[#FF0000] text-white text-xs font-semibold cursor-pointer"
                                >
                                  {copy.save}
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setEditingNoteId(null);
                                  }}
                                  className="min-h-[38px] px-3.5 rounded-full bg-[#F2F2F2] dark:bg-[#272727] text-xs text-[#0F0F0F] dark:text-[#F1F1F1] cursor-pointer"
                                >
                                  {copy.cancel}
                                </button>
                              </div>
                            </div>
                          ) : (
                            <p className="text-xs text-[#606060] dark:text-[#AAAAAA]">
                              {item.notes || (lang === 'km' ? 'គ្មានកំណត់ចំណាំ' : 'No notes added')}
                            </p>
                          )}

                          <div className="flex flex-wrap items-center gap-4 pt-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                setEditingNoteId(item.id);
                                setNoteDraft(item.notes || '');
                              }}
                              className="inline-flex items-center gap-1 text-xs font-medium text-[#606060] dark:text-[#AAAAAA] hover:text-[#0F0F0F] dark:hover:text-white cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>{copy.videoNotes}</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                void handleRemoveItem(item);
                              }}
                              className="inline-flex items-center gap-1 text-xs font-medium text-[#FF0000] hover:underline cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>{copy.removeFromPlaylist}</span>
                            </button>
                          </div>
                        </div>
                      </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Watch History, Watch Later & Liked Videos */}
      <div className="space-y-7 pt-4 border-t border-[#E5E5E5] dark:border-[#272727]">
        {/* ប្រវត្តិទស្សនា (Watch History) */}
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
                <div key={item.videoId} className="relative w-44 sm:w-52 shrink-0 group">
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
                      videoId={item.videoId}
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
                    onPointerDown={(e) => e.stopPropagation()}
                    onTouchStart={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onRemoveHistoryItem(item.videoId);
                    }}
                    className="absolute top-1.5 right-1.5 z-10 w-7 h-7 rounded-full bg-black/75 text-white flex items-center justify-center opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* មើលពេលក្រោយ (Watch Later) */}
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
                <div key={item.videoId} className="relative w-44 sm:w-52 shrink-0 group">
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
                      videoId={item.videoId}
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
                    onPointerDown={(e) => e.stopPropagation()}
                    onTouchStart={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onRemoveWatchLater(item.videoId);
                    }}
                    className="absolute top-1.5 right-1.5 z-10 w-7 h-7 rounded-full bg-black/75 text-white flex items-center justify-center opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* វីដេអូដែលបានចូលចិត្ត (Liked Videos) */}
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
                    videoId={video.id}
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
      </div>
        </>
      )}

      {/* Create / Edit Playlist Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
        >
          <div className="w-full max-w-lg rounded-2xl border border-[#E5E5E5] dark:border-[#3F3F3F] bg-white dark:bg-[#212121] p-6 max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="flex items-center justify-between gap-4 pb-4 border-b border-[#E5E5E5] dark:border-[#3F3F3F]">
              <h2 className="text-lg font-bold text-[#0F0F0F] dark:text-[#F1F1F1]">
                {editingPlaylist ? copy.editPlaylist : copy.createPlaylist}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-[#606060] dark:text-[#AAAAAA] hover:bg-[#F2F2F2] dark:hover:bg-[#3F3F3F] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
              {formError && (
                <div className="rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:text-red-300">
                  {formError}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#606060] dark:text-[#AAAAAA] mb-1.5">
                  {copy.playlistTitle} *
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D9D9D9] dark:border-[#3F3F3F] bg-white dark:bg-[#0F0F0F] text-sm text-[#0F0F0F] dark:text-[#F1F1F1]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#606060] dark:text-[#AAAAAA] mb-1.5">
                  {copy.playlistDesc}
                </label>
                <textarea
                  rows={3}
                  maxLength={500}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#D9D9D9] dark:border-[#3F3F3F] bg-white dark:bg-[#0F0F0F] text-sm text-[#0F0F0F] dark:text-[#F1F1F1]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#606060] dark:text-[#AAAAAA] mb-1.5">
                    {copy.playlistCategory}
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as VideoCategory)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-[#D9D9D9] dark:border-[#3F3F3F] bg-white dark:bg-[#0F0F0F] text-sm text-[#0F0F0F] dark:text-[#F1F1F1]"
                  >
                    {HOME_CATEGORY_CHIPS.map((cat) => (
                      <option key={cat} value={cat}>
                        {CATEGORY_LABELS[cat][lang]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-end pb-2">
                  <label className="inline-flex items-center gap-2.5 text-sm text-[#0F0F0F] dark:text-[#F1F1F1] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isPublic}
                      onChange={(e) => setIsPublic(e.target.checked)}
                      className="w-4 h-4 accent-[#FF0000] rounded"
                    />
                    <span>{copy.publicPlaylist}</span>
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#606060] dark:text-[#AAAAAA] mb-1.5">
                  {copy.playlistCover}
                </label>
                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => void handleCoverUpload(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={uploadingCover}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-full bg-[#F2F2F2] dark:bg-[#272727] hover:bg-[#E5E5E5] dark:hover:bg-[#3F3F3F] text-sm font-medium text-[#0F0F0F] dark:text-[#F1F1F1] transition-colors cursor-pointer"
                  >
                    <Upload className="w-4 h-4" />
                    <span>{uploadingCover ? copy.uploading : copy.uploadCover}</span>
                  </button>
                  {coverImageUrl && (
                    <div className="flex items-center gap-2">
                      <img
                        src={coverImageUrl}
                        alt="Cover preview"
                        referrerPolicy="no-referrer"
                        className="w-16 h-10 object-cover rounded-lg border border-[#D9D9D9] dark:border-[#3F3F3F]"
                      />
                      <button
                        type="button"
                        onClick={() => setCoverImageUrl('')}
                        className="text-xs text-[#FF0000] hover:underline cursor-pointer"
                      >
                        {lang === 'km' ? 'លុបរូប' : 'Remove'}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="pt-4 flex items-center justify-end gap-3 border-t border-[#E5E5E5] dark:border-[#3F3F3F]">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="min-h-[42px] px-4 rounded-full bg-[#F2F2F2] dark:bg-[#272727] text-sm font-medium text-[#0F0F0F] dark:text-[#F1F1F1] cursor-pointer"
                >
                  {copy.cancel}
                </button>
                <button
                  type="submit"
                  disabled={saving || uploadingCover}
                  className="min-h-[42px] px-5 rounded-full bg-[#FF0000] text-white text-sm font-semibold hover:bg-[#CC0000] disabled:opacity-60 transition-colors cursor-pointer"
                >
                  {saving ? '...' : copy.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={copy.confirmDeleteTitle}
        message={copy.confirmDeletePlaylistMsg}
        confirmLabel={copy.confirm}
        cancelLabel={copy.cancel}
        loading={saving}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />

      <ConfirmDialog
        open={confirmClearOffline}
        title={copy.clearAllOffline}
        message={
          lang === 'km'
            ? 'តើអ្នកប្រាកដជាចង់លុបវីដេអូក្រៅបណ្តាញទាំងអស់ដើម្បីសម្អាតទំហំផ្ទុកមែនទេ?'
            : 'Remove all downloaded offline videos to free up storage space?'
        }
        confirmLabel={copy.confirm}
        cancelLabel={copy.cancel}
        loading={clearingOffline}
        onConfirm={() => void handleConfirmClearAllOffline()}
        onCancel={() => setConfirmClearOffline(false)}
      />
    </div>
  );
};
