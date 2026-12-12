package com.camtube.webapp;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;
import android.view.KeyEvent;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.media.app.NotificationCompat.MediaStyle;
import androidx.media.session.MediaButtonReceiver;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Universal Android Foreground Service for CamTubeApp background playback.
 *
 * Exposes a real Android MediaSessionCompat + MediaStyle lock-screen notification,
 * acquires AudioManager AUDIOFOCUS_GAIN, holds a PARTIAL_WAKE_LOCK while playing,
 * listens for ACTION_AUDIO_BECOMING_NOISY (headset disconnect), and handles hardware /
 * Bluetooth / lock-screen transport controls across Honor MagicOS, Huawei EMUI,
 * Xiaomi HyperOS/MIUI, Oppo ColorOS, Vivo FuntouchOS, Samsung OneUI, and stock Android.
 */
public class MediaPlaybackService extends Service {
    public static final String CHANNEL_ID = "camtube_media_playback";
    public static final int NOTIFICATION_ID = 4401;

    public static final String ACTION_UPDATE_METADATA = "com.camtube.webapp.action.UPDATE_METADATA";
    public static final String ACTION_UPDATE_STATE = "com.camtube.webapp.action.UPDATE_STATE";
    public static final String ACTION_STOP_SESSION = "com.camtube.webapp.action.STOP_SESSION";

    public static final String ACTION_CTRL_PLAY = "com.camtube.webapp.ctrl.PLAY";
    public static final String ACTION_CTRL_PAUSE = "com.camtube.webapp.ctrl.PAUSE";
    public static final String ACTION_CTRL_NEXT = "com.camtube.webapp.ctrl.NEXT";
    public static final String ACTION_CTRL_PREVIOUS = "com.camtube.webapp.ctrl.PREVIOUS";
    public static final String ACTION_CTRL_STOP = "com.camtube.webapp.ctrl.STOP";

    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_ARTIST = "artist";
    public static final String EXTRA_ALBUM = "album";
    public static final String EXTRA_ARTWORK_URL = "artworkUrl";
    public static final String EXTRA_DURATION_MS = "durationMs";
    public static final String EXTRA_POSITION_MS = "positionMs";
    public static final String EXTRA_IS_PLAYING = "isPlaying";
    public static final String EXTRA_IS_BUFFERING = "isBuffering";
    public static final String EXTRA_PLAYBACK_RATE = "playbackRate";
    public static final String EXTRA_CAN_PLAY_PREVIOUS = "canPlayPrevious";

    private static final int MAX_ARTWORK_DIM = 512;

    public interface MediaActionListener {
        void onMediaAction(String action, @Nullable Double seekTimeSeconds, @Nullable Double seekOffsetSeconds);
    }

    private static volatile MediaActionListener actionListener;
    private static volatile boolean backgroundPlaybackEnabled = true;
    private static volatile boolean playbackActive = false;

    public static void setActionListener(@Nullable MediaActionListener listener) {
        actionListener = listener;
    }

    public static void setBackgroundPlaybackEnabled(boolean enabled) {
        backgroundPlaybackEnabled = enabled;
    }

    public static boolean isBackgroundKeepAliveActive() {
        return backgroundPlaybackEnabled && playbackActive;
    }

    public static boolean hasActiveListener() {
        return actionListener != null;
    }

    private MediaSessionCompat mediaSession;
    private NotificationManager notificationManager;
    private AudioManager audioManager;
    private AudioFocusRequest audioFocusRequest;
    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;
    private ExecutorService artworkExecutor;
    private Handler mainHandler;

    private boolean noisyReceiverRegistered = false;
    private boolean hasAudioFocus = false;
    private boolean resumeOnFocusGain = false;
    private boolean isForegroundStarted = false;
    private long lastPlaybackStartAtMs = 0L;

    // Current session state
    private String currentTitle = "CamTubeApp";
    private String currentArtist = "";
    private String currentAlbum = "CamTubeApp";
    private String currentArtworkUrl = "";
    private Bitmap currentArtworkBitmap = null;
    private Bitmap fallbackArtworkBitmap = null;
    private long currentDurationMs = 0L;
    private long currentPositionMs = 0L;
    private float currentPlaybackRate = 1.0f;
    private boolean currentIsPlaying = false;
    private boolean currentIsBuffering = false;
    private boolean currentCanPlayPrevious = false;

    private final AudioManager.OnAudioFocusChangeListener audioFocusChangeListener =
        focusChange -> {
            switch (focusChange) {
                case AudioManager.AUDIOFOCUS_LOSS:
                    hasAudioFocus = false;
                    // Ignore self-triggered focus handoff when our own WebView media element starts playing
                    if (SystemClock.elapsedRealtime() - lastPlaybackStartAtMs < 3000L) {
                        break;
                    }
                    resumeOnFocusGain = false;
                    if (currentIsPlaying) {
                        dispatchActionToWeb("pause", null, null);
                    }
                    break;
                case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT:
                    hasAudioFocus = false;
                    if (SystemClock.elapsedRealtime() - lastPlaybackStartAtMs < 1500L) {
                        break;
                    }
                    if (currentIsPlaying) {
                        resumeOnFocusGain = true;
                        dispatchActionToWeb("pause", null, null);
                    }
                    break;
                case AudioManager.AUDIOFOCUS_GAIN:
                    hasAudioFocus = true;
                    if (resumeOnFocusGain) {
                        resumeOnFocusGain = false;
                        dispatchActionToWeb("play", null, null);
                    }
                    break;
                default:
                    // AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK — keep playing smoothly
                    break;
            }
        };

    private final BroadcastReceiver becomingNoisyReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction()) && currentIsPlaying) {
                dispatchActionToWeb("pause", null, null);
            }
        }
    };

    private final MediaSessionCompat.Callback mediaSessionCallback = new MediaSessionCompat.Callback() {
        @Override
        public boolean onMediaButtonEvent(Intent mediaButtonEvent) {
            if (mediaButtonEvent != null) {
                KeyEvent keyEvent = mediaButtonEvent.getParcelableExtra(Intent.EXTRA_KEY_EVENT);
                if (keyEvent != null && keyEvent.getAction() == KeyEvent.ACTION_DOWN) {
                    int code = keyEvent.getKeyCode();
                    switch (code) {
                        case KeyEvent.KEYCODE_MEDIA_PLAY:
                            dispatchActionToWeb("play", null, null);
                            return true;
                        case KeyEvent.KEYCODE_MEDIA_PAUSE:
                            dispatchActionToWeb("pause", null, null);
                            return true;
                        case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
                        case KeyEvent.KEYCODE_HEADSETHOOK:
                            dispatchActionToWeb(currentIsPlaying ? "pause" : "play", null, null);
                            return true;
                        case KeyEvent.KEYCODE_MEDIA_NEXT:
                            dispatchActionToWeb("nexttrack", null, null);
                            return true;
                        case KeyEvent.KEYCODE_MEDIA_PREVIOUS:
                            dispatchActionToWeb("previoustrack", null, null);
                            return true;
                        case KeyEvent.KEYCODE_MEDIA_STOP:
                            dispatchActionToWeb("stop", null, null);
                            return true;
                        case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD:
                            dispatchActionToWeb("seekforward", null, 10.0);
                            return true;
                        case KeyEvent.KEYCODE_MEDIA_REWIND:
                            dispatchActionToWeb("seekbackward", null, 10.0);
                            return true;
                        default:
                            break;
                    }
                }
            }
            return super.onMediaButtonEvent(mediaButtonEvent);
        }

        @Override
        public void onPlay() {
            dispatchActionToWeb("play", null, null);
        }

        @Override
        public void onPause() {
            dispatchActionToWeb("pause", null, null);
        }

        @Override
        public void onStop() {
            dispatchActionToWeb("stop", null, null);
        }

        @Override
        public void onSkipToNext() {
            dispatchActionToWeb("nexttrack", null, null);
        }

        @Override
        public void onSkipToPrevious() {
            dispatchActionToWeb("previoustrack", null, null);
        }

        @Override
        public void onSeekTo(long posMs) {
            double targetSeconds = Math.max(0.0, posMs / 1000.0);
            currentPositionMs = Math.max(0L, posMs);
            updatePlaybackStateCompat();
            dispatchActionToWeb("seekto", targetSeconds, null);
        }

        @Override
        public void onFastForward() {
            dispatchActionToWeb("seekforward", null, 10.0);
        }

        @Override
        public void onRewind() {
            dispatchActionToWeb("seekbackward", null, 10.0);
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        mainHandler = new Handler(Looper.getMainLooper());
        artworkExecutor = Executors.newSingleThreadExecutor();
        notificationManager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);

        createNotificationChannel();
        fallbackArtworkBitmap = loadFallbackAppIcon();

        ComponentName mediaButtonReceiver = new ComponentName(this, MediaButtonReceiver.class);
        Intent mediaButtonIntent = new Intent(Intent.ACTION_MEDIA_BUTTON);
        mediaButtonIntent.setComponent(mediaButtonReceiver);
        int pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT
            | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
        PendingIntent mediaButtonPendingIntent = PendingIntent.getBroadcast(
            this,
            0,
            mediaButtonIntent,
            pendingFlags
        );

        mediaSession = new MediaSessionCompat(
            this,
            "CamTubeAppMediaSession",
            mediaButtonReceiver,
            mediaButtonPendingIntent
        );
        mediaSession.setFlags(
            MediaSessionCompat.FLAG_HANDLES_MEDIA_BUTTONS
                | MediaSessionCompat.FLAG_HANDLES_TRANSPORT_CONTROLS
        );
        mediaSession.setCallback(mediaSessionCallback);
        mediaSession.setActive(true);

        registerNoisyReceiver();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        // Ensure foreground notification is posted promptly on Android 12–16 to prevent ForegroundServiceDidNotStartInTimeException
        if (!isForegroundStarted) {
            promoteToForeground(buildNotification());
        }

        if (intent == null) {
            return START_STICKY;
        }

        String action = intent.getAction();
        if (Intent.ACTION_MEDIA_BUTTON.equals(action)) {
            MediaButtonReceiver.handleIntent(mediaSession, intent);
            return START_STICKY;
        }

        if (ACTION_CTRL_PLAY.equals(action)) {
            dispatchActionToWeb("play", null, null);
            return START_STICKY;
        }
        if (ACTION_CTRL_PAUSE.equals(action)) {
            dispatchActionToWeb("pause", null, null);
            return START_STICKY;
        }
        if (ACTION_CTRL_NEXT.equals(action)) {
            dispatchActionToWeb("nexttrack", null, null);
            return START_STICKY;
        }
        if (ACTION_CTRL_PREVIOUS.equals(action)) {
            dispatchActionToWeb("previoustrack", null, null);
            return START_STICKY;
        }
        if (ACTION_CTRL_STOP.equals(action)) {
            dispatchActionToWeb("stop", null, null);
            shutdownService();
            return START_NOT_STICKY;
        }
        if (ACTION_STOP_SESSION.equals(action)) {
            shutdownService();
            return START_NOT_STICKY;
        }

        if (ACTION_UPDATE_METADATA.equals(action)) {
            String nextTitle = intent.getStringExtra(EXTRA_TITLE);
            String nextArtist = intent.getStringExtra(EXTRA_ARTIST);
            String nextAlbum = intent.getStringExtra(EXTRA_ALBUM);
            String nextArtworkUrl = intent.getStringExtra(EXTRA_ARTWORK_URL);
            long nextDurationMs = intent.getLongExtra(EXTRA_DURATION_MS, currentDurationMs);

            if (nextTitle != null && !nextTitle.trim().isEmpty()) {
                currentTitle = nextTitle.trim();
            }
            if (nextArtist != null) {
                currentArtist = nextArtist.trim();
            }
            if (nextAlbum != null && !nextAlbum.trim().isEmpty()) {
                currentAlbum = nextAlbum.trim();
            }
            if (nextDurationMs >= 0L) {
                currentDurationMs = nextDurationMs;
            }

            boolean artworkChanged = nextArtworkUrl != null
                && !nextArtworkUrl.trim().isEmpty()
                && !nextArtworkUrl.trim().equals(currentArtworkUrl);

            if (artworkChanged) {
                currentArtworkUrl = nextArtworkUrl.trim();
                fetchArtworkAsync(currentArtworkUrl);
            }

            if (mediaSession != null && !mediaSession.isActive()) {
                mediaSession.setActive(true);
            }
            updateMetadataCompat();
            refreshNotification();
            return START_STICKY;
        }

        if (ACTION_UPDATE_STATE.equals(action)) {
            boolean nextPlaying = intent.getBooleanExtra(EXTRA_IS_PLAYING, currentIsPlaying);
            boolean nextBuffering = intent.getBooleanExtra(EXTRA_IS_BUFFERING, false);
            long nextPosMs = intent.getLongExtra(EXTRA_POSITION_MS, currentPositionMs);
            long nextDurMs = intent.getLongExtra(EXTRA_DURATION_MS, currentDurationMs);
            float nextRate = intent.getFloatExtra(EXTRA_PLAYBACK_RATE, currentPlaybackRate);
            boolean nextCanPrev = intent.getBooleanExtra(EXTRA_CAN_PLAY_PREVIOUS, currentCanPlayPrevious);

            boolean playStateChanged =
                nextPlaying != currentIsPlaying || nextBuffering != currentIsBuffering;
            boolean canPrevChanged = nextCanPrev != currentCanPlayPrevious;
            boolean durationChanged = nextDurMs > 0L && Math.abs(nextDurMs - currentDurationMs) >= 1000L;

            boolean wasActive = currentIsPlaying || currentIsBuffering;
            boolean nowActive = nextPlaying || nextBuffering;

            currentIsPlaying = nextPlaying;
            currentIsBuffering = nextBuffering;
            playbackActive = nowActive;

            if (nextPosMs >= 0L) {
                currentPositionMs = nextPosMs;
            }
            if (nextDurMs >= 0L) {
                currentDurationMs = nextDurMs;
            }
            if (nextRate > 0f && Float.isFinite(nextRate)) {
                currentPlaybackRate = nextRate;
            }
            currentCanPlayPrevious = nextCanPrev;

            if (nowActive) {
                if (!wasActive || nextPlaying) {
                    lastPlaybackStartAtMs = SystemClock.elapsedRealtime();
                }
                if (mediaSession != null && !mediaSession.isActive()) {
                    mediaSession.setActive(true);
                }
                // Only request AudioFocus if WebView is not already outputting active audio (avoids self-stealing focus)
                if (audioManager != null && !audioManager.isMusicActive()) {
                    requestAudioFocus();
                }
                acquireWakeLock();
                acquireWifiLock();
            } else {
                releaseWakeLock();
                releaseWifiLock();
            }

            if (durationChanged) {
                updateMetadataCompat();
            }
            updatePlaybackStateCompat();

            if (playStateChanged || canPrevChanged || !isForegroundStarted) {
                refreshNotification();
            }
            return START_STICKY;
        }

        return START_STICKY;
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        if (!currentIsPlaying && !currentIsBuffering) {
            shutdownService();
        }
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        playbackActive = false;
        isForegroundStarted = false;
        abandonAudioFocus();
        releaseWakeLock();
        releaseWifiLock();
        unregisterNoisyReceiver();
        if (mediaSession != null) {
            mediaSession.setActive(false);
            mediaSession.release();
            mediaSession = null;
        }
        if (artworkExecutor != null) {
            artworkExecutor.shutdownNow();
            artworkExecutor = null;
        }
        super.onDestroy();
    }

    private void shutdownService() {
        playbackActive = false;
        currentIsPlaying = false;
        currentIsBuffering = false;
        abandonAudioFocus();
        releaseWakeLock();
        releaseWifiLock();
        if (mediaSession != null) {
            mediaSession.setPlaybackState(
                new PlaybackStateCompat.Builder()
                    .setState(PlaybackStateCompat.STATE_STOPPED, 0L, 0f, SystemClock.elapsedRealtime())
                    .build()
            );
            mediaSession.setActive(false);
        }
        if (isForegroundStarted) {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
            isForegroundStarted = false;
        }
        if (notificationManager != null) {
            notificationManager.cancel(NOTIFICATION_ID);
        }
        CamTubePlaybackWidgetProvider.updateAllWidgets(
            this,
            currentTitle,
            currentArtist.isEmpty() ? currentAlbum : currentArtist,
            false,
            currentArtworkBitmap != null ? currentArtworkBitmap : fallbackArtworkBitmap
        );
        stopSelf();
    }

    private void dispatchActionToWeb(
        String action,
        @Nullable Double seekTimeSeconds,
        @Nullable Double seekOffsetSeconds
    ) {
        MediaActionListener listener = actionListener;
        if (listener != null) {
            mainHandler.post(() -> {
                MediaActionListener active = actionListener;
                if (active != null) {
                    active.onMediaAction(action, seekTimeSeconds, seekOffsetSeconds);
                }
            });
        }
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && notificationManager != null) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "CamTubeApp Media Playback",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Background audio playback and lock-screen media controls");
            channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            channel.setShowBadge(false);
            channel.setSound(null, null);
            channel.enableVibration(false);
            notificationManager.createNotificationChannel(channel);
        }
    }

    private void updateMetadataCompat() {
        if (mediaSession == null) return;
        Bitmap art = currentArtworkBitmap != null ? currentArtworkBitmap : fallbackArtworkBitmap;
        MediaMetadataCompat.Builder builder = new MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, currentTitle)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, currentArtist)
            .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, currentAlbum)
            .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, Math.max(0L, currentDurationMs));

        if (art != null) {
            builder.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, art);
            builder.putBitmap(MediaMetadataCompat.METADATA_KEY_DISPLAY_ICON, art);
            builder.putBitmap(MediaMetadataCompat.METADATA_KEY_ART, art);
        }
        mediaSession.setMetadata(builder.build());
    }

    private void updatePlaybackStateCompat() {
        if (mediaSession == null) return;
        long actions = PlaybackStateCompat.ACTION_PLAY
            | PlaybackStateCompat.ACTION_PAUSE
            | PlaybackStateCompat.ACTION_PLAY_PAUSE
            | PlaybackStateCompat.ACTION_STOP
            | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS
            | PlaybackStateCompat.ACTION_SKIP_TO_NEXT
            | PlaybackStateCompat.ACTION_SEEK_TO
            | PlaybackStateCompat.ACTION_FAST_FORWARD
            | PlaybackStateCompat.ACTION_REWIND;

        int state = currentIsBuffering && !currentIsPlaying
            ? PlaybackStateCompat.STATE_BUFFERING
            : currentIsPlaying
                ? PlaybackStateCompat.STATE_PLAYING
                : PlaybackStateCompat.STATE_PAUSED;

        float speed = currentIsPlaying ? currentPlaybackRate : 0f;

        PlaybackStateCompat playbackState = new PlaybackStateCompat.Builder()
            .setActions(actions)
            .setState(state, Math.max(0L, currentPositionMs), speed, SystemClock.elapsedRealtime())
            .build();

        mediaSession.setPlaybackState(playbackState);
    }

    private Notification buildNotification() {
        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int immutableFlags = PendingIntent.FLAG_UPDATE_CURRENT
            | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);

        PendingIntent contentIntent = PendingIntent.getActivity(this, 100, launchIntent, immutableFlags);
        PendingIntent prevIntent = buildServiceActionIntent(ACTION_CTRL_PREVIOUS, 101);
        PendingIntent playPauseIntent = buildServiceActionIntent(
            currentIsPlaying ? ACTION_CTRL_PAUSE : ACTION_CTRL_PLAY,
            102
        );
        PendingIntent nextIntent = buildServiceActionIntent(ACTION_CTRL_NEXT, 103);
        PendingIntent stopIntent = buildServiceActionIntent(ACTION_CTRL_STOP, 104);

        Bitmap largeIcon = currentArtworkBitmap != null ? currentArtworkBitmap : fallbackArtworkBitmap;

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(currentTitle)
            .setContentText(currentArtist.isEmpty() ? currentAlbum : currentArtist)
            .setSubText(currentAlbum)
            .setLargeIcon(largeIcon)
            .setContentIntent(contentIntent)
            .setDeleteIntent(stopIntent)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setCategory(NotificationCompat.CATEGORY_TRANSPORT)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setOngoing(currentIsPlaying)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .addAction(
                new NotificationCompat.Action(
                    android.R.drawable.ic_media_previous,
                    "Previous",
                    prevIntent
                )
            )
            .addAction(
                new NotificationCompat.Action(
                    currentIsPlaying
                        ? android.R.drawable.ic_media_pause
                        : android.R.drawable.ic_media_play,
                    currentIsPlaying ? "Pause" : "Play",
                    playPauseIntent
                )
            )
            .addAction(
                new NotificationCompat.Action(
                    android.R.drawable.ic_media_next,
                    "Next",
                    nextIntent
                )
            );

        MediaStyle style = new MediaStyle()
            .setShowActionsInCompactView(0, 1, 2)
            .setShowCancelButton(true)
            .setCancelButtonIntent(stopIntent);
        if (mediaSession != null) {
            style.setMediaSession(mediaSession.getSessionToken());
        }
        builder.setStyle(style);

        return builder.build();
    }

    private PendingIntent buildServiceActionIntent(String action, int requestCode) {
        Intent intent = new Intent(this, MediaPlaybackService.class);
        intent.setAction(action);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT
            | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        return PendingIntent.getService(this, requestCode, intent, flags);
    }

    private void promoteToForeground(Notification notification) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ServiceCompat.startForeground(
                    this,
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                );
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
            isForegroundStarted = true;
        } catch (Exception ignored) {
            if (notificationManager != null) {
                notificationManager.notify(NOTIFICATION_ID, notification);
            }
        }
    }

    private void refreshNotification() {
        Notification notification = buildNotification();
        if (currentIsPlaying || currentIsBuffering || !isForegroundStarted) {
            promoteToForeground(notification);
        } else if (notificationManager != null) {
            notificationManager.notify(NOTIFICATION_ID, notification);
        }
        CamTubePlaybackWidgetProvider.updateAllWidgets(
            this,
            currentTitle,
            currentArtist.isEmpty() ? currentAlbum : currentArtist,
            currentIsPlaying,
            currentArtworkBitmap != null ? currentArtworkBitmap : fallbackArtworkBitmap
        );
    }

    private void requestAudioFocus() {
        if (audioManager == null || hasAudioFocus) return;
        try {
            int result;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (audioFocusRequest == null) {
                    AudioAttributes attrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                        .build();
                    audioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                        .setAudioAttributes(attrs)
                        .setAcceptsDelayedFocusGain(true)
                        .setWillPauseWhenDucked(false)
                        .setOnAudioFocusChangeListener(audioFocusChangeListener)
                        .build();
                }
                result = audioManager.requestAudioFocus(audioFocusRequest);
            } else {
                result = audioManager.requestAudioFocus(
                    audioFocusChangeListener,
                    AudioManager.STREAM_MUSIC,
                    AudioManager.AUDIOFOCUS_GAIN
                );
            }
            hasAudioFocus = (result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED);
        } catch (Exception ignored) {
            // Safely ignore restricted audio focus environments
        }
    }

    private void abandonAudioFocus() {
        if (audioManager == null) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && audioFocusRequest != null) {
                audioManager.abandonAudioFocusRequest(audioFocusRequest);
            } else {
                audioManager.abandonAudioFocus(audioFocusChangeListener);
            }
        } catch (Exception ignored) {
            // Ignore
        } finally {
            hasAudioFocus = false;
            resumeOnFocusGain = false;
        }
    }

    private void acquireWakeLock() {
        try {
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(
                        PowerManager.PARTIAL_WAKE_LOCK,
                        "CamTubeApp::MediaPlaybackServiceWakeLock"
                    );
                    wakeLock.setReferenceCounted(false);
                }
            }
            if (wakeLock != null && !wakeLock.isHeld()) {
                wakeLock.acquire();
            }
        } catch (Exception ignored) {
            // Safely ignore power manager restrictions
        }
    }

    private void releaseWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (Exception ignored) {
            // Ignore already-released wake lock
        }
    }

    private void acquireWifiLock() {
        try {
            if (wifiLock == null) {
                WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    int mode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                        ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                        : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
                    wifiLock = wm.createWifiLock(mode, "CamTubeApp::MediaPlaybackWifiLock");
                    wifiLock.setReferenceCounted(false);
                }
            }
            if (wifiLock != null && !wifiLock.isHeld()) {
                wifiLock.acquire();
            }
        } catch (Exception ignored) {
            // Safely ignore WifiLock restrictions
        }
    }

    private void releaseWifiLock() {
        try {
            if (wifiLock != null && wifiLock.isHeld()) {
                wifiLock.release();
            }
        } catch (Exception ignored) {
            // Ignore already-released WifiLock
        }
    }

    private void registerNoisyReceiver() {
        if (noisyReceiverRegistered) return;
        try {
            IntentFilter filter = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(becomingNoisyReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                registerReceiver(becomingNoisyReceiver, filter);
            }
            noisyReceiverRegistered = true;
        } catch (Exception ignored) {
            // Ignore
        }
    }

    private void unregisterNoisyReceiver() {
        if (!noisyReceiverRegistered) return;
        try {
            unregisterReceiver(becomingNoisyReceiver);
        } catch (Exception ignored) {
            // Ignore
        } finally {
            noisyReceiverRegistered = false;
        }
    }

    @Nullable
    private Bitmap loadFallbackAppIcon() {
        try {
            return BitmapFactory.decodeResource(getResources(), R.mipmap.ic_launcher);
        } catch (Exception ignored) {
            return null;
        }
    }

    private void fetchArtworkAsync(final String urlString) {
        if (artworkExecutor == null || urlString == null || urlString.isEmpty()) return;
        Uri parsed = Uri.parse(urlString);
        String scheme = parsed.getScheme();
        if (!"https".equalsIgnoreCase(scheme) && !"http".equalsIgnoreCase(scheme)) {
            return;
        }

        artworkExecutor.execute(() -> {
            Bitmap downloaded = downloadScaledBitmap(urlString);
            if (downloaded == null) return;
            mainHandler.post(() -> {
                if (!urlString.equals(currentArtworkUrl) || mediaSession == null) {
                    return;
                }
                currentArtworkBitmap = downloaded;
                updateMetadataCompat();
                refreshNotification();
            });
        });
    }

    @Nullable
    private static Bitmap downloadScaledBitmap(String urlString) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlString);
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(5000);
            conn.setReadTimeout(5000);
            conn.setInstanceFollowRedirects(true);
            conn.connect();
            if (conn.getResponseCode() != HttpURLConnection.HTTP_OK) {
                return null;
            }
            try (InputStream is = conn.getInputStream()) {
                Bitmap raw = BitmapFactory.decodeStream(is);
                if (raw == null) return null;
                int w = raw.getWidth();
                int h = raw.getHeight();
                if (w <= MAX_ARTWORK_DIM && h <= MAX_ARTWORK_DIM) {
                    return raw;
                }
                float scale = Math.min((float) MAX_ARTWORK_DIM / w, (float) MAX_ARTWORK_DIM / h);
                int targetW = Math.max(1, Math.round(w * scale));
                int targetH = Math.max(1, Math.round(h * scale));
                Bitmap scaled = Bitmap.createScaledBitmap(raw, targetW, targetH, true);
                if (scaled != raw) {
                    raw.recycle();
                }
                return scaled;
            }
        } catch (Exception ignored) {
            return null;
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }
}
