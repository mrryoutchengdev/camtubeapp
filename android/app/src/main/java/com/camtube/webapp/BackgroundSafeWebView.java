package com.camtube.webapp;

import android.content.Context;
import android.util.AttributeSet;
import android.view.View;
import com.getcapacitor.CapacitorWebView;

/**
 * Custom CapacitorWebView subclass that prevents Android / OEM WebView builds
 * (Honor MagicOS, Huawei EMUI, Xiaomi HyperOS/MIUI, Oppo ColorOS, Vivo FuntouchOS,
 * Samsung OneUI) from pausing HTML5 audio or suspending JS timers when the activity
 * enters onPause/onStop or the screen locks while background audio is playing.
 */
public class BackgroundSafeWebView extends CapacitorWebView {

    public BackgroundSafeWebView(Context context, AttributeSet attrs) {
        super(context, attrs);
    }

    @Override
    protected void onWindowVisibilityChanged(int visibility) {
        if (visibility != View.GONE && visibility != View.INVISIBLE) {
            super.onWindowVisibilityChanged(visibility);
            return;
        }
        if (MediaPlaybackService.isBackgroundKeepAliveActive()) {
            // Keep WebView media pipeline active while screen is off or app is minimized
            super.onWindowVisibilityChanged(View.VISIBLE);
        } else {
            super.onWindowVisibilityChanged(visibility);
        }
    }

    @Override
    public void onPause() {
        if (!MediaPlaybackService.isBackgroundKeepAliveActive()) {
            super.onPause();
        }
    }

    @Override
    public void pauseTimers() {
        if (!MediaPlaybackService.isBackgroundKeepAliveActive()) {
            super.pauseTimers();
        }
    }
}
