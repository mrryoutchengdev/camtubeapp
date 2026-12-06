package com.camtube.webapp;

import android.content.Context;
import android.content.pm.ActivityInfo;
import android.media.AudioManager;
import android.os.Bundle;
import android.os.PowerManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private PowerManager.WakeLock backgroundAudioWakeLock;

    private boolean orientationBridgeAttached = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        configureWebViewForBackgroundPlayback();
    }

    @Override
    public void onStart() {
        super.onStart();
        configureWebViewForBackgroundPlayback();
    }

    @Override
    public void onResume() {
        super.onResume();
        releaseBackgroundWakeLock();
        configureWebViewForBackgroundPlayback();
        WebView webView = getActiveWebView();
        if (webView != null) {
            webView.onResume();
            webView.resumeTimers();
        }
    }

    @Override
    public void onPause() {
        super.onPause();
        // Keep WebView media playback & JS timers active 24/7 when minimized or screen-locked
        if (!isFinishing()) {
            acquireBackgroundWakeLock();
            WebView webView = getActiveWebView();
            if (webView != null) {
                webView.onResume();
                webView.resumeTimers();
            }
        }
    }

    @Override
    public void onStop() {
        super.onStop();
        // Ensure audio continues uninterrupted even after the activity enters stopped state
        if (!isFinishing()) {
            acquireBackgroundWakeLock();
            WebView webView = getActiveWebView();
            if (webView != null) {
                webView.onResume();
                webView.resumeTimers();
            }
        }
    }

    @Override
    public void onDestroy() {
        releaseBackgroundWakeLock();
        super.onDestroy();
    }

    private WebView getActiveWebView() {
        if (this.bridge != null) {
            return this.bridge.getWebView();
        }
        return null;
    }

    private void configureWebViewForBackgroundPlayback() {
        WebView webView = getActiveWebView();
        if (webView == null) return;
        WebSettings settings = webView.getSettings();
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setDomStorageEnabled(true);
        settings.setJavaScriptEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        if (!orientationBridgeAttached) {
            webView.addJavascriptInterface(new OrientationBridge(), "CamTubeOrientation");
            orientationBridgeAttached = true;
        }
    }

    private final class OrientationBridge {
        @JavascriptInterface
        public void lockPortrait() {
            runOnUiThread(() -> setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT));
        }

        @JavascriptInterface
        public void lockLandscape() {
            runOnUiThread(() -> setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE));
        }

        @JavascriptInterface
        public void allowLandscape() {
            runOnUiThread(() -> setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR));
        }
    }

    private void acquireBackgroundWakeLock() {
        try {
            if (backgroundAudioWakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    backgroundAudioWakeLock = pm.newWakeLock(
                        PowerManager.PARTIAL_WAKE_LOCK,
                        "CamTubeApp::BackgroundAudioWakeLock"
                    );
                    backgroundAudioWakeLock.setReferenceCounted(false);
                }
            }
            if (backgroundAudioWakeLock != null && !backgroundAudioWakeLock.isHeld()) {
                // Indefinite partial wake lock for 24/7 background playback (released on resume/destroy)
                backgroundAudioWakeLock.acquire();
            }
        } catch (Exception ignored) {
            // Safely ignore restricted power management environments
        }
    }

    private void releaseBackgroundWakeLock() {
        try {
            if (backgroundAudioWakeLock != null && backgroundAudioWakeLock.isHeld()) {
                backgroundAudioWakeLock.release();
            }
        } catch (Exception ignored) {
            // Safely ignore already-released wake lock
        }
    }
}
