package com.camtube.webapp;

import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.media.AudioManager;
import android.os.Bundle;
import android.os.PowerManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import org.json.JSONException;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final int MAX_SHARED_FIELD_LEN = 2048;

    private PowerManager.WakeLock backgroundAudioWakeLock;

    private boolean orientationBridgeAttached = false;
    private boolean shareBridgeAttached = false;
    private volatile String pendingShareJson = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        configureWebViewForBackgroundPlayback();
        handleIncomingShareIntent(getIntent(), false);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingShareIntent(intent, true);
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
            if (pendingShareJson != null) {
                dispatchPendingShareToWebView(webView);
            }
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
        if (!shareBridgeAttached) {
            webView.addJavascriptInterface(new ShareTargetBridge(), "CamTubeShare");
            shareBridgeAttached = true;
        }
    }

    private static String boundShareField(String value) {
        if (value == null) return "";
        String trimmed = value.trim();
        if (trimmed.length() > MAX_SHARED_FIELD_LEN) {
            return trimmed.substring(0, MAX_SHARED_FIELD_LEN);
        }
        return trimmed;
    }

    private static String escapeJsonForJsEval(String json) {
        return json
            .replace("<", "\\u003c")
            .replace(">", "\\u003e")
            .replace("\u2028", "\\u2028")
            .replace("\u2029", "\\u2029");
    }

    private void handleIncomingShareIntent(Intent intent, boolean dispatchImmediately) {
        if (intent == null) return;
        String action = intent.getAction();
        String type = intent.getType();
        if (!Intent.ACTION_SEND.equals(action) || type == null || !type.startsWith("text/")) {
            return;
        }

        String sharedText = boundShareField(intent.getStringExtra(Intent.EXTRA_TEXT));
        String sharedSubject = boundShareField(intent.getStringExtra(Intent.EXTRA_SUBJECT));
        if (sharedText.isEmpty() && sharedSubject.isEmpty()) {
            return;
        }

        try {
            JSONObject payload = new JSONObject();
            payload.put("title", sharedSubject);
            payload.put("text", sharedText);
            payload.put("url", "");
            payload.put("source", "android");
            pendingShareJson = payload.toString();
        } catch (JSONException ignored) {
            return;
        }

        // Clear processed action so configuration changes do not replay the same share intent
        intent.setAction(Intent.ACTION_MAIN);
        intent.removeExtra(Intent.EXTRA_TEXT);
        intent.removeExtra(Intent.EXTRA_SUBJECT);

        if (dispatchImmediately) {
            WebView webView = getActiveWebView();
            if (webView != null) {
                dispatchPendingShareToWebView(webView);
            }
        }
    }

    private void dispatchPendingShareToWebView(WebView webView) {
        final String json = pendingShareJson;
        if (json == null || json.isEmpty()) return;
        final String safeLiteral = escapeJsonForJsEval(json);
        runOnUiThread(() -> {
            String script =
                "(function(p){if(typeof window.__camtubeOnNativeShare==='function'){" +
                "window.__camtubeOnNativeShare(p);return true;}return false;})(" +
                safeLiteral +
                ");";
            webView.evaluateJavascript(script, result -> {
                if ("true".equals(result)) {
                    pendingShareJson = null;
                }
            });
        });
    }

    private final class ShareTargetBridge {
        @JavascriptInterface
        public String consumePendingShare() {
            String json = pendingShareJson;
            pendingShareJson = null;
            return json != null ? json : "";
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
