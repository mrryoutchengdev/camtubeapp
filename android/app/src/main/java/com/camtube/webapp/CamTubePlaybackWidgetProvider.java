package com.camtube.webapp;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.Rect;
import android.graphics.RectF;
import android.os.Build;
import android.os.Bundle;
import android.widget.RemoteViews;
import androidx.annotation.LayoutRes;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;

/**
 * Native Android Home Screen AppWidget ("Cam Tube Music") providing synchronized
 * playback controls across all 8 launcher size presets (2x2, 4x1, 5x1, 4x2, 5x2,
 * 3x3, 4x3, 5x3) with dynamic frosted-glass styling and responsive free-resizing.
 */
public class CamTubePlaybackWidgetProvider extends AppWidgetProvider {
    public static final String ACTION_WIDGET_PLAY_PAUSE = "com.camtube.webapp.widget.PLAY_PAUSE";
    public static final String ACTION_WIDGET_NEXT = "com.camtube.webapp.widget.NEXT";
    public static final String ACTION_WIDGET_PREVIOUS = "com.camtube.webapp.widget.PREVIOUS";

    private static final String PREFS_NAME = "camtube_playback_widget_prefs";
    private static final String KEY_TITLE = "title";
    private static final String KEY_ARTIST = "artist";
    private static final String KEY_IS_PLAYING = "is_playing";
    private static final int MAX_WIDGET_ARTWORK_PX = 256;

    private static volatile Bitmap lastWidgetArtwork = null;

    private static final Class<?>[] ALL_PROVIDERS =
        new Class<?>[] {
            CamTubeWidget2x2Provider.class,
            CamTubeWidget4x1Provider.class,
            CamTubeWidget5x1Provider.class,
            CamTubeWidget4x2Provider.class,
            CamTubeWidget5x2Provider.class,
            CamTubePlaybackWidgetProvider.class,
            CamTubeWidget4x3Provider.class,
            CamTubeWidget5x3Provider.class,
        };

    @LayoutRes
    protected int getDefaultLayoutResId() {
        return R.layout.widget_playback_controls;
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String title = prefs.getString(KEY_TITLE, context.getString(R.string.widget_playback_name));
        String artist = prefs.getString(KEY_ARTIST, context.getString(R.string.widget_playback_idle));
        boolean isPlaying = prefs.getBoolean(KEY_IS_PLAYING, false);
        Bitmap artwork = lastWidgetArtwork;

        for (int appWidgetId : appWidgetIds) {
            int layoutId = resolveLayoutForOptions(
                appWidgetManager.getAppWidgetOptions(appWidgetId),
                getDefaultLayoutResId()
            );
            RemoteViews views = buildRemoteViews(context, layoutId, title, artist, isPlaying, artwork);
            appWidgetManager.updateAppWidget(appWidgetId, views);
        }
    }

    @Override
    public void onAppWidgetOptionsChanged(
        Context context,
        AppWidgetManager appWidgetManager,
        int appWidgetId,
        Bundle newOptions
    ) {
        super.onAppWidgetOptionsChanged(context, appWidgetManager, appWidgetId, newOptions);
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String title = prefs.getString(KEY_TITLE, context.getString(R.string.widget_playback_name));
        String artist = prefs.getString(KEY_ARTIST, context.getString(R.string.widget_playback_idle));
        boolean isPlaying = prefs.getBoolean(KEY_IS_PLAYING, false);

        int layoutId = resolveLayoutForOptions(newOptions, getDefaultLayoutResId());
        RemoteViews views = buildRemoteViews(
            context,
            layoutId,
            title,
            artist,
            isPlaying,
            lastWidgetArtwork
        );
        appWidgetManager.updateAppWidget(appWidgetId, views);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (intent == null || intent.getAction() == null) {
            return;
        }

        String action = intent.getAction();
        if (ACTION_WIDGET_PLAY_PAUSE.equals(action)) {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            boolean currentlyPlaying = prefs.getBoolean(KEY_IS_PLAYING, false);
            dispatchControlOrLaunch(
                context,
                currentlyPlaying
                    ? MediaPlaybackService.ACTION_CTRL_PAUSE
                    : MediaPlaybackService.ACTION_CTRL_PLAY
            );
        } else if (ACTION_WIDGET_NEXT.equals(action)) {
            dispatchControlOrLaunch(context, MediaPlaybackService.ACTION_CTRL_NEXT);
        } else if (ACTION_WIDGET_PREVIOUS.equals(action)) {
            dispatchControlOrLaunch(context, MediaPlaybackService.ACTION_CTRL_PREVIOUS);
        }
    }

    private static void dispatchControlOrLaunch(Context context, String serviceAction) {
        if (!MediaPlaybackService.hasActiveListener()) {
            Intent launchIntent = new Intent(context, MainActivity.class);
            launchIntent.setFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK
                    | Intent.FLAG_ACTIVITY_SINGLE_TOP
                    | Intent.FLAG_ACTIVITY_CLEAR_TOP
            );
            try {
                context.startActivity(launchIntent);
            } catch (Exception ignored) {
                // Ignore if activity launch is restricted
            }
            return;
        }

        Intent serviceIntent = new Intent(context, MediaPlaybackService.class);
        serviceIntent.setAction(serviceAction);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ContextCompat.startForegroundService(context, serviceIntent);
            } else {
                context.startService(serviceIntent);
            }
        } catch (Exception ignored) {
            Intent launchIntent = new Intent(context, MainActivity.class);
            launchIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            try {
                context.startActivity(launchIntent);
            } catch (Exception ignoredAgain) {
                // Ignore
            }
        }
    }

    public static void updateAllWidgets(
        Context context,
        @Nullable String title,
        @Nullable String artist,
        boolean isPlaying,
        @Nullable Bitmap artwork
    ) {
        Context appContext = context.getApplicationContext();
        String safeTitle = (title != null && !title.trim().isEmpty())
            ? title.trim()
            : appContext.getString(R.string.widget_playback_name);
        String safeArtist = (artist != null && !artist.trim().isEmpty())
            ? artist.trim()
            : appContext.getString(R.string.widget_playback_idle);

        appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_TITLE, safeTitle)
            .putString(KEY_ARTIST, safeArtist)
            .putBoolean(KEY_IS_PLAYING, isPlaying)
            .apply();

        Bitmap widgetBitmap = scaleForWidget(artwork);
        if (widgetBitmap != null) {
            lastWidgetArtwork = widgetBitmap;
        } else if (artwork == null) {
            lastWidgetArtwork = null;
        }

        AppWidgetManager manager = AppWidgetManager.getInstance(appContext);
        if (manager == null) {
            return;
        }

        for (Class<?> providerClass : ALL_PROVIDERS) {
            ComponentName componentName = new ComponentName(appContext, providerClass);
            int[] appWidgetIds = manager.getAppWidgetIds(componentName);
            if (appWidgetIds == null || appWidgetIds.length == 0) {
                continue;
            }
            int defaultLayout = getDefaultLayoutForClass(providerClass);
            for (int appWidgetId : appWidgetIds) {
                int layoutId = resolveLayoutForOptions(
                    manager.getAppWidgetOptions(appWidgetId),
                    defaultLayout
                );
                RemoteViews views = buildRemoteViews(
                    appContext,
                    layoutId,
                    safeTitle,
                    safeArtist,
                    isPlaying,
                    lastWidgetArtwork
                );
                manager.updateAppWidget(appWidgetId, views);
            }
        }
    }

    @LayoutRes
    private static int getDefaultLayoutForClass(Class<?> cls) {
        if (cls == CamTubeWidget2x2Provider.class) {
            return R.layout.widget_playback_2x2;
        }
        if (cls == CamTubeWidget4x1Provider.class || cls == CamTubeWidget5x1Provider.class) {
            return R.layout.widget_playback_strip;
        }
        if (cls == CamTubeWidget4x2Provider.class || cls == CamTubeWidget5x2Provider.class) {
            return R.layout.widget_playback_card_wide;
        }
        if (cls == CamTubeWidget4x3Provider.class || cls == CamTubeWidget5x3Provider.class) {
            return R.layout.widget_playback_large;
        }
        return R.layout.widget_playback_controls;
    }

    @LayoutRes
    private static int resolveLayoutForOptions(@Nullable Bundle options, @LayoutRes int fallbackLayout) {
        if (options == null) {
            return fallbackLayout;
        }
        int minWidth = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0);
        int minHeight = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0);
        if (minWidth <= 0 || minHeight <= 0) {
            return fallbackLayout;
        }

        // Slim 1-row horizontal strip (4x1, 5x1)
        if (minHeight < 88) {
            return R.layout.widget_playback_strip;
        }
        // Compact square (2x2)
        if (minWidth < 170 && minHeight < 170) {
            return R.layout.widget_playback_2x2;
        }
        // Standard horizontal card (4x2, 5x2)
        if (minWidth >= 205 && minHeight < 165) {
            return R.layout.widget_playback_card_wide;
        }
        // Spacious large card (4x3, 5x3)
        if (minWidth >= 230 && minHeight >= 165) {
            return R.layout.widget_playback_large;
        }
        // Tall 3x3 card
        return R.layout.widget_playback_controls;
    }

    private static RemoteViews buildRemoteViews(
        Context context,
        @LayoutRes int layoutResId,
        String title,
        String artist,
        boolean isPlaying,
        @Nullable Bitmap artwork
    ) {
        RemoteViews views = new RemoteViews(context.getPackageName(), layoutResId);
        views.setTextViewText(R.id.widget_title, title);
        if (layoutResId != R.layout.widget_playback_2x2) {
            views.setTextViewText(R.id.widget_artist, artist);
        }
        views.setImageViewResource(
            R.id.widget_btn_play_pause,
            isPlaying ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play
        );

        if (artwork != null && !artwork.isRecycled()) {
            views.setImageViewBitmap(R.id.widget_artwork, artwork);
        } else {
            views.setImageViewResource(R.id.widget_artwork, R.mipmap.ic_launcher);
        }

        int immutableFlags = PendingIntent.FLAG_UPDATE_CURRENT
            | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);

        Intent launchIntent = new Intent(context, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openAppPending = PendingIntent.getActivity(context, 300, launchIntent, immutableFlags);
        views.setOnClickPendingIntent(R.id.widget_root, openAppPending);
        views.setOnClickPendingIntent(R.id.widget_artwork, openAppPending);
        views.setOnClickPendingIntent(R.id.widget_track_info, openAppPending);

        views.setOnClickPendingIntent(
            R.id.widget_btn_play_pause,
            buildBroadcastIntent(context, ACTION_WIDGET_PLAY_PAUSE, 302, immutableFlags)
        );

        if (layoutResId != R.layout.widget_playback_2x2) {
            views.setOnClickPendingIntent(
                R.id.widget_btn_prev,
                buildBroadcastIntent(context, ACTION_WIDGET_PREVIOUS, 301, immutableFlags)
            );
            views.setOnClickPendingIntent(
                R.id.widget_btn_next,
                buildBroadcastIntent(context, ACTION_WIDGET_NEXT, 303, immutableFlags)
            );
        }

        return views;
    }

    private static PendingIntent buildBroadcastIntent(
        Context context,
        String action,
        int requestCode,
        int flags
    ) {
        Intent intent = new Intent(context, CamTubePlaybackWidgetProvider.class);
        intent.setAction(action);
        return PendingIntent.getBroadcast(context, requestCode, intent, flags);
    }

    @Nullable
    private static Bitmap scaleForWidget(@Nullable Bitmap source) {
        if (source == null || source.isRecycled()) {
            return null;
        }
        int width = source.getWidth();
        int height = source.getHeight();
        if (width <= 0 || height <= 0) {
            return null;
        }
        try {
            int squareSide = Math.min(width, height);
            int cropLeft = (width - squareSide) / 2;
            int cropTop = (height - squareSide) / 2;
            int outputSize = Math.min(MAX_WIDGET_ARTWORK_PX, Math.max(128, squareSide));

            Bitmap output = Bitmap.createBitmap(outputSize, outputSize, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(output);
            Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);

            float cornerRadius = outputSize * 0.20f;
            RectF destRect = new RectF(0f, 0f, outputSize, outputSize);
            canvas.drawRoundRect(destRect, cornerRadius, cornerRadius, paint);

            paint.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.SRC_IN));
            Rect srcRect = new Rect(cropLeft, cropTop, cropLeft + squareSide, cropTop + squareSide);
            canvas.drawBitmap(source, srcRect, destRect, paint);
            return output;
        } catch (Exception ignored) {
            return null;
        }
    }
}
