import React, { useState } from 'react';
import { Play, Radio } from 'lucide-react';
import { useWatchProgress } from '../lib/watchProgress.ts';

interface VideoThumbnailProps {
  src: string;
  alt: string;
  videoId?: string;
  progress?: number;
  duration?: string;
  className?: string;
}

export const VideoThumbnail: React.FC<VideoThumbnailProps> = React.memo(
  ({ src, alt, videoId, progress, duration, className = '' }) => {
    const [failed, setFailed] = useState(false);
    const isLive = duration?.trim().toUpperCase() === 'LIVE';
    const storedProgress = useWatchProgress(videoId);
    const watchPercent =
      typeof progress === 'number' && Number.isFinite(progress)
        ? Math.max(0, Math.min(100, progress))
        : storedProgress;
    const showProgressBar = !isLive && watchPercent > 0;

    return (
      <div className={`relative overflow-hidden bg-[#212121] ${className}`}>
        {!failed && src ? (
          <img
            src={src}
            alt={alt}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
            className="w-full h-full object-cover transition-transform duration-200 will-change-transform group-hover:scale-[1.02]"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center bg-[#181818] p-4 text-center">
            <div className="w-11 h-11 rounded-full bg-[#FF0000] text-white flex items-center justify-center">
              <Play className="w-5 h-5 fill-current ml-0.5" />
            </div>
            <span className="mt-2 text-xs text-[#AAAAAA] line-clamp-2 max-w-[180px]">{alt}</span>
          </div>
        )}
        {duration && (
          <span
            className={`absolute ${
              showProgressBar ? 'bottom-2.5' : 'bottom-2'
            } right-2 px-1.5 py-0.5 rounded text-[11px] font-medium inline-flex items-center gap-1 ${
              isLive
                ? 'bg-[#FF0000] text-white font-semibold tracking-wide'
                : 'bg-black/85 text-white font-mono-tabular'
            }`}
          >
            {isLive && <Radio className="w-3 h-3 shrink-0" />}
            <span>{duration}</span>
          </span>
        )}
        {showProgressBar && (
          <div
            aria-label={`${Math.round(watchPercent)}% watched`}
            className="absolute inset-x-0 bottom-0 h-1 bg-black/50 z-[4] pointer-events-none"
          >
            <div
              className="h-full bg-[#FF0000] transition-[width] duration-300"
              style={{ width: `${Math.min(100, Math.max(2, watchPercent))}%` }}
            />
          </div>
        )}
      </div>
    );
  }
);
VideoThumbnail.displayName = 'VideoThumbnail';
