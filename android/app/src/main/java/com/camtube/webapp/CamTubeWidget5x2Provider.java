package com.camtube.webapp;

/** 5x2 Standard Horizontal Card "Cam Tube Music" widget preset. */
public class CamTubeWidget5x2Provider extends CamTubePlaybackWidgetProvider {
    @Override
    protected int getDefaultLayoutResId() {
        return R.layout.widget_playback_card_wide;
    }
}
